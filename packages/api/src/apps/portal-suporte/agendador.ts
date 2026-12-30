// =============================================================================
// Relógio do portal de suporte — dentro do processo da API.
//
// Por que existe: a fila de plantão precisa ser varrida quando a janela abre,
// e não quando alguém escreve. Até aqui a varredura só acontecia no primeiro
// inbound do turno — se ninguém escrevesse entre 18h e 19h, o plantonista só
// era avisado às 19h.
//
// Por que DENTRO do processo, e não cron na VPS (sugestão do Hefler): sem
// agendador externo, sem porta nova, sem segredo em arquivo e sem uma segunda
// coisa para alguém lembrar de manter no ar. O preço está dito no fim deste
// comentário.
//
// Como chama o handler: o mesmo caminho que a rota HTTP monta — resolve o app,
// monta os models, pega a rota no registry — mas chama `route.handler(ctx)`
// direto. Não passa pela rede, então não há porta, não há autenticação de
// borda para contornar, e nada disso aparece de fora.
//
// ⚠️ UM CONTAINER SÓ. Hoje a API roda num container único (deploy/api.compose.yml),
// e por isso uma trava em memória basta. Se um dia houver mais de uma réplica,
// cada uma vai disparar o seu tick e o plantonista pode receber avisos
// repetidos: aí isto precisa de trava compartilhada (uma linha no banco com
// "quem está rodando e desde quando"). O anti-spam de 30 min por conversa
// reduz o estrago, mas não substitui a trava.
// =============================================================================

import crypto from 'node:crypto'
import { CronJob } from 'cron'
import type { FastifyInstance } from 'fastify'
import { buildHandlerCtx } from '../../lib/build-handler-ctx.js'
import { buildModelsApi } from '../../lib/models.js'
import { getAppRoutes } from '../../lib/static-registry.js'
import { resolveStorageSlug } from '../../lib/app-slugs.js'
import { enviarPushPendente } from './push.js'

const SLUG = 'portal-suporte'
const ROTA_VARRER = '/whatsapp/plantao/varrer'
/**
 * O fluxo "sem resposta" entra pelo WEBHOOK, com corpo `{ __tarefa }`.
 *
 * Não é descuido: o motor do fluxo vive nesse handler, e copiá-lo para uma
 * rota nova seriam 100 mil caracteres duplicados — tudo que fala com CLIENTE.
 * O desvio é a primeira coisa do handler, atrás da mesma prova de origem da
 * varredura, e sem ela um corpo com `__tarefa` é tratado como webhook comum.
 */
const ROTA_INBOUND = '/whatsapp/inbound'

/**
 * Arquivamento das conversas encerradas há mais de 7 dias (28/11/2026). Uma
 * vez por hora basta: a rota arquiva até 100 por chamada, e a lista da inbox
 * deixa de ler a conversa assim que ela é arquivada.
 *
 * A conta é a partir do boot, não do relógio de parede: a primeira rodada sai
 * 5 minutos depois de a API subir, e as seguintes de hora em hora. A primeira
 * vem cedo para que deploys seguidos não deixem a tarefa sem rodar; o teto por
 * chamada limita o que cada deploy dispara.
 */
const ROTA_ARQUIVAR = '/whatsapp/manutencao/arquivar'

/**
 * Fechamento dos chamados resolvidos há mais de 7 dias (02/12/2026). Roda na
 * mesma hora do arquivamento, no seu próprio try. A rota fecha até 100 por
 * chamada, os mais antigos primeiro; o que sobrar fica para a hora seguinte.
 */
const ROTA_FECHAR = '/jobs/auto-close-tickets'
const FECHAR_APOS_HORAS = 7 * 24
const FECHAR_POR_VEZ = 100
const INTERVALO_ARQUIVAR_MS = 60 * 60 * 1000
const PRIMEIRO_ARQUIVAR_MS = 5 * 60 * 1000
let ultimoArquivamento = Date.now() - INTERVALO_ARQUIVAR_MS + PRIMEIRO_ARQUIVAR_MS

/**
 * Arquivo semanal dos cards Dev em "Aplicado no Cliente" (03/12/2026).
 * Toda segunda (America/Sao_Paulo) carimba `dev_arquivado_em`. Idempotente:
 * card já carimbado é ignorado. Se a API estiver fora à meia-noite, o primeiro
 * tick de segunda depois do boot ainda arquiva.
 */
const ROTA_ARQUIVAR_DEV = '/dev/manutencao/arquivar-aplicados'
/** Chave `YYYY-MM-DD` da segunda da semana (SP) já arquivada neste processo. */
let semanaDevArquivada = ''

function segundaDaSemanaSp(agora = new Date()): string {
  // Brasil sem horário de verão: SP = UTC-3 o ano inteiro.
  const sp = new Date(agora.getTime() - 3 * 60 * 60 * 1000)
  const y = sp.getUTCFullYear()
  const m = sp.getUTCMonth()
  const d = sp.getUTCDate()
  const dow = sp.getUTCDay() // 0=dom … 1=seg
  const diasDesdeSegunda = (dow + 6) % 7
  const segunda = new Date(Date.UTC(y, m, d - diasDesdeSegunda))
  const pad = (n: number) => (n < 10 ? '0' : '') + n
  return (
    segunda.getUTCFullYear() +
    '-' +
    pad(segunda.getUTCMonth() + 1) +
    '-' +
    pad(segunda.getUTCDate())
  )
}

function ehSegundaSp(agora = new Date()): boolean {
  const sp = new Date(agora.getTime() - 3 * 60 * 60 * 1000)
  return sp.getUTCDay() === 1
}

/**
 * Token que prova que a chamada veio daqui de dentro.
 *
 * Fica em `globalThis` como propriedade não enumerável e não gravável: os
 * handlers são compilados com `new Function` e rodam nos globais do Node, então
 * enxergam este valor — e nada mais precisa carregá-lo.
 *
 * Não vai para variável de ambiente (que vaza para processo filho e aparece em
 * dump) nem para arquivo. Vive e morre com o processo.
 */
function tokenDoProcesso(): string {
  const g = globalThis as Record<string, unknown>
  if (typeof g.__araraAgendadorToken === 'string') return g.__araraAgendadorToken
  const token = crypto.randomBytes(32).toString('hex')
  Object.defineProperty(globalThis, '__araraAgendadorToken', {
    value: token,
    enumerable: false,
    writable: false,
    configurable: false,
  })
  return token
}

/** Um tick de cada vez. Ver a nota sobre réplicas no topo. */
let rodando = false

/** O relógio ligado, para o gancho de encerramento poder pará-lo. */
let jobLigado: CronJob | null = null

/**
 * Registra o gancho que para o relógio quando a API fecha.
 *
 * Tem de ser chamado ANTES de `app.listen`: depois disso o Fastify recusa
 * gancho novo. O relógio em si só liga depois, em
 * `iniciarAgendadorPortalSuporte`.
 */
export function prepararAgendadorPortalSuporte(app: FastifyInstance): void {
  app.addHook('onClose', async () => { jobLigado?.stop() })
}

export function iniciarAgendadorPortalSuporte(app: FastifyInstance): void {
  const token = tokenDoProcesso()

  const job = new CronJob(
    '* * * * *',
    async () => {
      // Tick anterior ainda rodando: pula. Varredura lenta não pode empilhar —
      // duas varreduras ao mesmo tempo avisariam o plantonista duas vezes.
      if (rodando) {
        app.log.warn('[agendador] tick anterior ainda rodando; pulando')
        return
      }
      rodando = true
      try {
        const storageSlug = resolveStorageSlug(SLUG)
        const found = await app.prisma.app.findUnique({ where: { slug: storageSlug } })
        if (!found || found.status !== 'active') return

        const models = await buildModelsApi(app.prisma, found.id, storageSlug)

        // Com o WhatsApp Service ligado, varredura do plantão, "sem resposta" e
        // arquivamento das conversas rodam no agendador DELE (dados no banco
        // próprio); aqui ficam push e chamados.
        const waNoServico = (process.env.WA_SERVICO ?? '').trim() === '1'

        /** Chama um handler pelo registry, com a prova de origem no ctx. */
        const chamar = async (caminho: string, body: Record<string, unknown>) => {
          const rota = getAppRoutes(SLUG).find(
            (r) => r.method.toUpperCase() === 'POST' && r.path === caminho,
          )
          if (!rota) {
            app.log.error({ caminho }, '[agendador] rota não encontrada no registry')
            return null
          }
          const ctx = await buildHandlerCtx({
            method: 'POST',
            params: {},
            query: {},
            body,
            rawBody: null,
            headers: {},
            user: { type: 'agendador', appSlug: SLUG },
            app: { id: found.id, slug: SLUG, name: found.name },
            models,
            prisma: app.prisma,
          })
          // O campo que prova a origem. O caminho HTTP NUNCA o monta:
          // `buildHandlerCtx` preenche headers, params, query e body, e nada
          // mais. Um atacante pode mandar o header que quiser; não há como
          // preencher isto de fora.
          ;(ctx as Record<string, unknown>).agendadorInterno = token
          return await rota.handler(ctx)
        }

        // As duas tarefas, cada uma no seu try: a do plantão falhar não pode
        // cancelar a do fluxo, nem o contrário. A trava de reentrada é uma só
        // e cobre o tick inteiro.
        if (!waNoServico) try {
          const r = await chamar(ROTA_VARRER, {})
          const d = (r as { body?: { data?: { avisou?: boolean; conversas?: number } } })?.body?.data
          // Silêncio no tick vazio: um log por minuto, 1440 por dia,
          // esconderia justamente a linha que importa.
          if (d?.avisou) {
            app.log.info(
              { conversas: d.conversas ?? 0 },
              '[agendador] plantonista avisado pela varredura da fila',
            )
          }
        } catch (err) {
          app.log.error({ err }, '[agendador] varredura do plantão falhou')
        }

        // ── Web Push (Fase 4) ─────────────────────────────────────────────
        // O envio mora aqui, e não num handler, porque assinar VAPID e cifrar
        // o payload vive na biblioteca `web-push` (import), e handler é string
        // compilada sem require. O handler enfileira; este tick esvazia.
        try {
          // O cofre não existe no `app`: ele é montado DENTRO de
          // `buildHandlerCtx`, a partir do prisma e da chave de cifra. Então o
          // caminho honesto é montar um ctx e usar o `secrets` dele — o mesmo
          // que os handlers usam, sem uma segunda via de leitura de segredo.
          const segredos = {
            publica: null as string | null,
            privada: null as string | null,
          }
          const ctxPush = await buildHandlerCtx({
            method: 'POST',
            params: {},
            query: {},
            body: {},
            rawBody: null,
            headers: {},
            user: { type: 'agendador', appSlug: SLUG },
            app: { id: found.id, slug: SLUG, name: found.name },
            models,
            prisma: app.prisma,
          })
          const cofre = (ctxPush as unknown as {
            secrets?: { get: (nome: string) => Promise<string | null> }
          }).secrets
          // Sem chaves o push está desligado e o portal segue com o sino.
          if (cofre) {
            try { segredos.publica = await cofre.get('push_vapid_public') } catch { /* desligado */ }
            try { segredos.privada = await cofre.get('push_vapid_private') } catch { /* desligado */ }
          }

          const r = await enviarPushPendente(app, models as never, segredos)
          // Aviso que vai para o CELULAR de alguém deixa rastro, como o
          // WhatsApp por tempo.
          // `retidas` entra na condição de propósito: tick em que NADA saiu
          // porque o push service recusou tudo é exatamente o que precisa
          // aparecer no log. Sem isto, a retentativa seria invisível e o
          // silêncio continuaria significando duas coisas diferentes.
          if (r.enviadas || r.inscricoesApagadas || r.retidas) {
            app.log.info(r, '[agendador] push enviado')
          }
        } catch (err) {
          app.log.error({ err }, '[agendador] envio de push falhou')
        }

        if (!waNoServico) try {
          const r = await chamar(ROTA_INBOUND, { __tarefa: 'sem-resposta' })
          const d = (r as { body?: { data?: { seguidas?: number; erros?: number } } })?.body?.data
          // Aqui o log sai sempre que ALGO aconteceu: estas mensagens vão para
          // CLIENTE, por iniciativa do relógio. Tem de haver rastro.
          if (d?.seguidas) {
            app.log.info({ seguidas: d.seguidas }, '[agendador] fluxo seguiu pela saída "sem resposta"')
          }
          if (d?.erros) {
            app.log.warn({ erros: d.erros }, '[agendador] conversas que falharam ao seguir "sem resposta"')
          }
        } catch (err) {
          app.log.error({ err }, '[agendador] tarefa "sem-resposta" falhou')
        }

        // Por último e no seu próprio try, como as outras: falhar aqui não
        // atrasa aviso nem fluxo. O carimbo vai ANTES da chamada, para que uma
        // falha espere a hora seguinte em vez de repetir a cada minuto.
        if (Date.now() - ultimoArquivamento >= INTERVALO_ARQUIVAR_MS) {
          ultimoArquivamento = Date.now()
          if (!waNoServico) try {
            const r = await chamar(ROTA_ARQUIVAR, {})
            const d = (r as {
              body?: { data?: { arquivadas?: number; falhas?: number; restantes?: number; falhas_de_leitura?: number } }
            })?.body?.data
            if (d?.arquivadas || d?.falhas || d?.falhas_de_leitura) {
              app.log.info(d, '[agendador] conversas encerradas arquivadas')
            }
          } catch (err) {
            app.log.error({ err }, '[agendador] arquivamento das conversas falhou')
          }
          try {
            const r = await chamar(ROTA_FECHAR, { hours: FECHAR_APOS_HORAS, limite: FECHAR_POR_VEZ })
            const d = (r as { body?: { closed?: number; restantes?: number } })?.body
            if (d?.closed || d?.restantes) {
              app.log.info(
                { fechados: d.closed ?? 0, restantes: d.restantes ?? 0 },
                '[agendador] chamados resolvidos fechados',
              )
            }
          } catch (err) {
            app.log.error({ err }, '[agendador] fechamento dos resolvidos falhou')
          }
        }

        // Arquivo semanal do Kanban Dev — só segunda, uma vez por semana-chave.
        try {
          const semana = segundaDaSemanaSp()
          if (ehSegundaSp() && semana !== semanaDevArquivada) {
            semanaDevArquivada = semana
            const r = await chamar(ROTA_ARQUIVAR_DEV, {})
            const d = (r as {
              body?: { data?: { arquivados?: number; falhas?: number; restantes?: number } }
            })?.body?.data
            if (d?.arquivados || d?.falhas || d?.restantes) {
              app.log.info(d, '[agendador] cards Dev aplicados arquivados (segunda)')
            }
            // Se sobrou lote (> teto da rota), libera outra rodada no próximo minuto.
            if ((d?.restantes ?? 0) > 0) {
              semanaDevArquivada = ''
            }
          }
        } catch (err) {
          semanaDevArquivada = ''
          app.log.error({ err }, '[agendador] arquivo dos aplicados Dev falhou')
        }
      } catch (err) {
        app.log.error({ err }, '[agendador] falhou')
      } finally {
        rodando = false
      }
    },
    null,
    true,
    'America/Sao_Paulo',
  )

  jobLigado = job
  app.log.info('[agendador] relógio do portal de suporte ligado (a cada minuto)')
}
