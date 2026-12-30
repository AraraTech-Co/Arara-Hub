/**
 * Manutenção: 490m POST /whatsapp/plantao/varrer, 517 POST
 * /whatsapp/manutencao/arquivar e 490f POST /whatsapp/manutencao/unir-duplicatas,
 * mais as duas tarefas do agendador que chamam 490m (a cada minuto) e 517
 * (a cada hora).
 *
 * Prova de origem de 490m e 517: hoje é o token do processo em `globalThis`
 * comparado em tempo constante com `ctx.agendadorInterno`. Aqui a prova é
 * `ctx.agendadorInterno === true`, que só o contexto interno
 * (`nucleo/interno.ts`) monta; o envelope HTTP nunca tem esse campo. Quem
 * chama de fora recebe o mesmo 401 SEM CORPO de hoje.
 */
import { T } from '../db/esquema.js'
import type { Tabela } from '../db/tabela.js'
import { falha, ok, type Contexto, type Resposta } from '../nucleo/contexto.js'
import { RANK, sessaoDoPortal } from '../nucleo/guarda.js'
import type { Rota } from '../nucleo/rota.js'
import type { Tarefa } from '../agendador/agendador.js'
import { avCuidada, avConfig, avContagem, avDaVez, avHora, avNaJanela, avRenderizar } from '../conversas/avisos.js'
import { contaDoToken, tokenDaConta } from '../conversas/conta.js'
import { digitos as digitosCom, telefoneDoPerfil } from '../conversas/telefone.js'
import { NENHUMA, SO_DESATIVADO, atualizarOuLancar, nomeAntigo } from './_comum.js'

type Obj = Record<string, any>

/** 401 sem corpo: quem chama de fora não aprende nada com a resposta. */
function semOrigem(ctx: Contexto): Resposta | null {
  return ctx.agendadorInterno === true ? null : { status: 401, body: undefined }
}

// ═══ 490m: varredura da fila de plantão ═════════════════════════════════════

const PLANTAO_PADRAO: Record<string, string[][]> = {
  '1': [['18:00', '22:00']], '2': [['18:00', '22:00']], '3': [['18:00', '22:00']],
  '4': [['18:00', '22:00']], '5': [['18:00', '22:00']],
  '6': [['08:00', '22:00']], '0': [['08:00', '22:00']],
}

function emMin(hhmm: unknown): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim())
  if (!m) return null
  const h = parseInt(m[1], 10)
  const mi = parseInt(m[2], 10)
  if (h > 24 || mi > 59) return null
  return h * 60 + mi
}

/** `_relogio`: data, dia da semana e minutos do dia no fuso; fuso inválido cai em UTC-3. */
export function relogioNoFuso(agoraMs: number, fuso: string): { data: string; dia: number; minutos: number } {
  const base = new Date(agoraMs)
  try {
    const partes = new Intl.DateTimeFormat('en-CA', {
      timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(base)
    const p: Record<string, string> = {}
    for (const x of partes) p[x.type] = x.value
    const data = p.year + '-' + p.month + '-' + p.day
    return { data, dia: new Date(data + 'T00:00:00Z').getUTCDay(), minutos: (parseInt(p.hour, 10) % 24) * 60 + parseInt(p.minute, 10) }
  } catch {
    const d = new Date(base.getTime() - 3 * 3600 * 1000)
    const mm = String(d.getUTCMonth() + 1)
    const dd = String(d.getUTCDate())
    return {
      data: d.getUTCFullYear() + '-' + (mm.length < 2 ? '0' + mm : mm) + '-' + (dd.length < 2 ? '0' + dd : dd),
      dia: d.getUTCDay(), minutos: d.getUTCHours() * 60 + d.getUTCMinutes(),
    }
  }
}

function soData(v: unknown): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v || '').trim())
  return m ? m[1] : null
}

function listaDeIds(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x)).filter(Boolean)
  if (typeof v === 'string') {
    const s = v.trim()
    if (!s) return []
    if (s[0] === '[') {
      try { return listaDeIds(JSON.parse(s)) } catch { return [] }
    }
    return [s]
  }
  return []
}

export async function varrerPlantao(ctx: Contexto): Promise<Resposta> {
  const barrado = semOrigem(ctx)
  if (barrado) return barrado

  // ── janela de plantão ──
  let cfg: any = null
  try {
    const linhas = ((await ctx.plat.models.SystemSettings.findMany({})) || []) as Obj[]
    cfg = (linhas[0] || {}).waHorario || (linhas[0] || {}).wa_horario || null
    if (typeof cfg === 'string') cfg = JSON.parse(cfg)
  } catch {
    cfg = null
  }
  const fuso = String((cfg && (cfg.fuso || cfg.timezone)) || 'America/Sao_Paulo')
  const tabela: any = (cfg && cfg.plantao) || PLANTAO_PADRAO
  const agoraMs = ctx.relogio.agora()
  const rel = relogioNoFuso(agoraMs, fuso)
  const faixas: any = tabela[String(rel.dia)] || []
  let dentro = false
  let aberturaMs: number | null = null
  for (let f = 0; f < faixas.length; f++) {
    const ini = emMin(faixas[f][0])
    const fim = emMin(faixas[f][1])
    if (ini === null || fim === null || fim <= ini) continue
    if (rel.minutos >= ini && rel.minutos < fim) {
      dentro = true
      // Começo da janela vigente: é daqui que o prazo do card conta.
      aberturaMs = agoraMs - (rel.minutos - ini) * 60000
      break
    }
  }
  if (!dentro) return ok({ varreu: false, avisou: false, motivo: 'fora da janela de plantão' })

  // ── a fila ──
  let abertas: Obj[] = []
  try { abertas = await T.conversas.buscar(ctx.db, { status: 'open' }) } catch { abertas = [] }
  const avP = await avConfig(ctx)
  const janela = String(aberturaMs)
  const agoraIsoV = new Date(agoraMs).toISOString()
  /** Gêmea de `_prazoDeAvisoVencido` da entrada (485). Sem prazo gravado: avisa na hora. */
  const prazoVencido = (c: Obj): boolean => {
    const minutos = typeof avP.prazo_min === 'number' ? avP.prazo_min : 0
    if (!(minutos > 0)) return true
    let espera = new Date(String((c && c.aguardando_desde) || '')).getTime()
    if (isNaN(espera)) espera = agoraMs
    // O relógio do prazo começa a andar quando a janela de plantão abre.
    const temAbertura = aberturaMs !== null && isFinite(aberturaMs)
    const partida = temAbertura && (aberturaMs as number) > espera ? (aberturaMs as number) : espera
    return agoraMs >= partida + minutos * 60000
  }
  const esperando: Obj[] = []
  for (const c of abertas) {
    if (c.is_group || c.isGroup) continue
    if (!c.aguardando_desde) continue
    if (avCuidada(c, agoraIsoV)) continue
    // Ritmo: o 1º aviso, depois um lembrete a cada 5 min, até 4 por janela.
    if (!avDaVez(c, janela, agoraMs)) continue
    if (!prazoVencido(c)) continue
    esperando.push(c)
  }
  esperando.sort((a, b) => (String(a.aguardando_desde || '') < String(b.aguardando_desde || '') ? -1 : 1))
  if (!esperando.length) {
    let aguardandoPrazo = 0
    for (const cp of abertas) {
      if (cp.is_group || cp.isGroup) continue
      if (!cp.aguardando_desde) continue
      if (avCuidada(cp, agoraIsoV)) continue
      if (!prazoVencido(cp)) aguardandoPrazo++
    }
    return ok({
      varreu: true, avisou: false,
      motivo: aguardandoPrazo > 0 ? 'ninguém com prazo vencido (' + aguardandoPrazo + ' dentro do prazo do card)' : 'ninguém novo na fila',
    })
  }

  // ── quem avisar (a escala continua na plataforma) ──
  let linhasEsc: Obj[] = []
  try { linhasEsc = ((await ctx.plat.models.SupportSchedule.findMany({})) || []) as Obj[] } catch { linhasEsc = [] }
  const PESOS: Record<string, number> = { plantao: 3, diario: 2, semanal: 1 }
  let melhor: { origem: string; ids: string[] } | null = null
  let peso = 0
  for (const row of linhasEsc) {
    let cand: { origem: string; ids: string[] } | null = null
    const dData = soData(row.date || row.data)
    if (dData) {
      const tipo = String(row.type || '').toLowerCase()
      if (tipo === 'warroom' || tipo === 'war_room') continue
      if (dData !== rel.data) continue
      cand = { origem: String(row.kind || '') === 'plantao' ? 'plantao' : 'diario', ids: listaDeIds(row.agent_ids || row.agentIds) }
    } else if (row.week_start) {
      const wi = soData(row.week_start)
      const wf = soData(row.week_end || row.week_start)
      if (!wi || rel.data < wi || rel.data > (wf as string)) continue
      const ordem: string[] = []
      for (const campo of ['n1_assigned', 'n2_assigned', 'n3_assigned', 'backup_assigned']) {
        if (row[campo] && ordem.indexOf(String(row[campo])) < 0) ordem.push(String(row[campo]))
      }
      cand = { origem: 'semanal', ids: ordem }
    }
    if (!cand) continue
    if (PESOS[cand.origem] > peso) { melhor = cand; peso = PESOS[cand.origem] }
  }
  const fila: Array<{ id: string; tel: string; nome: unknown }> = []
  const ids = (melhor && melhor.ids) || []
  for (const id of ids) {
    let perfil: Obj | null = null
    try { perfil = (await ctx.plat.models.Profile.findById(String(id))) as Obj | null } catch { /* sem perfil */ }
    const tel = telefoneDoPerfil(perfil)
    if (tel) fila.push({ id: String(id), tel, nome: (perfil && (perfil.full_name || perfil.name)) || null })
  }
  if (!fila.length) return ok({ varreu: true, avisou: false, motivo: 'sem plantonista com telefone' })

  // ── a mensagem ──
  const nomeDe = (c: Obj) => c.contact_name || c.contactName || String(c.remote_jid || '').replace(/@.*$/, '')
  const primeiras = esperando.slice(0, 3).map((c2) => {
    const desde = avHora(c2.aguardando_desde, fuso)
    return '• ' + nomeDe(c2) + (desde ? ' (desde ' + desde + ')' : '')
  })
  const texto = esperando.length === 1
    ? avRenderizar('texto_uma', avP.texto_uma, { nome: nomeDe(esperando[0]), desde: avHora(esperando[0].aguardando_desde, fuso) }) + '\n\n' +
      'https://suporte.arara-tech.com/inbox?c=' + encodeURIComponent(esperando[0].id)
    : avRenderizar('texto_varias', avP.texto_varias, {
        quantas: esperando.length,
        lista: primeiras.join('\n') + (esperando.length > 3 ? '\n• e mais ' + (esperando.length - 3) : ''),
      }) + '\n\nhttps://suporte.arara-tech.com/inbox'

  // Pela conta da conversa mais antiga da fila.
  const token = await tokenDaConta(ctx, contaDoToken(esperando[0]))
  let desfecho: { ok: boolean; status: number | null; motivo?: string } | null = null
  let quem2: { id: string; tel: string } | null = null
  if (token) {
    for (let q = 0; q < fila.length && !(desfecho && desfecho.ok); q++) {
      quem2 = fila[q]
      const candidatos = [quem2.tel]
      if (quem2.tel.length === 13) candidatos.push(quem2.tel.slice(0, 4) + quem2.tel.slice(5))
      else if (quem2.tel.length === 12) candidatos.push(quem2.tel.slice(0, 4) + '9' + quem2.tel.slice(4))
      for (const numero of candidatos) {
        let r: { status: number } | null = null
        try {
          r = await ctx.rede.fetch('https://www.avisaapi.com.br/api/actions/sendMessage', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify({ number: numero, message: texto }),
          })
        } catch {
          r = null
        }
        desfecho = { ok: !!(r && r.status < 300), status: r ? r.status : null }
        if (desfecho.ok) break
      }
    }
  } else {
    desfecho = { ok: false, status: null, motivo: 'sem token' }
  }

  const agoraIso2 = new Date(ctx.relogio.agora()).toISOString()
  for (const c3 of esperando) {
    try {
      await T.conversas.atualizar(ctx.db, String(c3.id), {
        aviso_plantao_em: agoraIso2, aviso_plantao_n: avContagem(c3, janela), aviso_plantao_janela: janela, updated_at: agoraIso2,
      })
    } catch { /* segue, como hoje */ }
  }
  try {
    await T.eventos.criar(ctx.db, {
      id: 'avp_' + ctx.relogio.agora().toString(36) + Math.random().toString(36).slice(2, 6),
      conversation_id: esperando[0].id,
      kind: 'aviso_plantao',
      payload: JSON.stringify({
        origem: 'agendador',
        para: quem2 ? quem2.id : null,
        enviado: !!(desfecho && desfecho.ok),
        http: desfecho ? desfecho.status : null,
        conversas: esperando.length,
        lembretes: esperando.filter((x) => avNaJanela(x, janela) && Number(x.aviso_plantao_n || 0) > 0).length,
        recibo: 'a Avisa não confirma entrega',
      }),
      created_at: agoraIso2,
    })
  } catch { /* segue, como hoje */ }

  return ok({ varreu: true, avisou: !!(desfecho && desfecho.ok), para: quem2 ? quem2.id : null, conversas: esperando.length })
}

// ═══ 517: arquivar conversas encerradas sem atividade ════════════════════════

const ARQ_PRAZO_MS = 7 * 24 * 60 * 60 * 1000
const ARQ_TETO_POR_VEZ = 100

function ultimaAtividade(c: Obj): number | null {
  const t = new Date(c.resolved_at || c.resolvedAt || c.updated_at || c.updatedAt || '').getTime()
  return isFinite(t) ? t : null
}

/**
 * Hoje são duas leituras por causa do teto de 500: as de fase `resolvido` em
 * até 10 páginas de 500 (5.000), e só a PÁGINA MAIS NOVA (500) das de status
 * `closed`, para pegar a encerrada com outra fase. Sem teto (mudança 3), as
 * duas leituras são completas: com mais de 5.000 resolvidas, ou mais de 500
 * encerradas fora da fase `resolvido`, hoje parte delas só entra depois que
 * as mais novas forem arquivadas; aqui entram todas de uma vez na lista de
 * candidatas (o `restantes` passa a contar todas). Abaixo disso, o resultado é
 * o mesmo, inclusive a ordem de desempate (resolvidas, depois encerradas, cada
 * uma da mais nova gravação para a mais antiga, ordenadas de forma estável pela
 * última atividade).
 *
 * O teto de 100 arquivadas por chamada NÃO é do limite de 500: é o ritmo da
 * tarefa (a primeira carga anda do fundo para a frente, uma hora por vez) e
 * continua.
 */
export async function arquivarConversas(ctx: Contexto): Promise<Resposta> {
  const barrado = semOrigem(ctx)
  if (barrado) return barrado
  const leituras: Obj[] = [{ phase: 'resolvido' }, { status: 'closed' }]
  const corte = ctx.relogio.agora() - ARQ_PRAZO_MS
  const vistos: Record<string, true> = {}
  const candidatas: Array<{ c: Obj; quando: number }> = []
  let falhasDeLeitura = 0
  for (const filtro of leituras) {
    let linhas: Obj[] = []
    try { linhas = await T.conversas.buscar(ctx.db, filtro) } catch { falhasDeLeitura++; continue }
    for (const c of linhas) {
      if (!c || !c.id || vistos[c.id]) continue
      vistos[c.id] = true
      // Aberta nunca arquiva, venha de onde vier.
      if (String(c.status || 'open') !== 'closed') continue
      if (String(c.phase || '') === 'arquivada') continue
      const quando = ultimaAtividade(c)
      // Sem data legível, fica.
      if (quando === null || quando >= corte) continue
      candidatas.push({ c, quando })
    }
  }
  // A mais antiga primeiro.
  candidatas.sort((a, b) => a.quando - b.quando)
  const lote = candidatas.slice(0, ARQ_TETO_POR_VEZ)
  const agora = new Date(ctx.relogio.agora()).toISOString()
  let arquivadas = 0
  let falhas = 0
  for (const { c: alvo } of lote) {
    try {
      // `updated_at` não é tocado: é o relógio da inatividade e a ordem da lista.
      const r = await T.conversas.atualizar(ctx.db, String(alvo.id), { phase: 'arquivada', arquivada_em: agora, fase_antes_de_arquivar: String(alvo.phase || '') })
      if (!r) throw new Error('sumiu')
      arquivadas++
    } catch {
      falhas++
    }
  }
  return ok({ arquivadas, falhas, restantes: candidatas.length - arquivadas, falhas_de_leitura: falhasDeLeitura })
}

// ═══ 490f: unir conversas duplicadas ════════════════════════════════════════

/** `digitos` de 490f: corta no "@" (não no ":"). */
function digitos(v: unknown): string {
  return digitosCom(v, 'arroba')
}
function ehLid(rj: unknown): boolean {
  return /@lid$/i.test(String(rj || '')) || digitos(rj).length > 13
}
function ehNomeProprio(nome: unknown): boolean {
  const t = String(nome || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
  return /^arara ?tech( suporte| support)?$/.test(t) || /^arara ?(tech|ti) ?[-–] ?suporte$/.test(t) || t === 'suporte arara tech' || t === 'suporte araratech'
}
function chaveDe(c: Obj): string | null {
  const rj = c.remote_jid || c.remoteJid || ''
  const d = digitos(rj)
  if (!d) return null
  return (ehLid(rj) ? 'lid:' : 'tel:') + d
}
function quando(c: Obj): string {
  return String(c.updated_at || c.updatedAt || c.created_at || c.createdAt || '')
}

/**
 * `_moverTudoEProvar`: move toda linha cujo `campo` aponta para `deId` e só
 * diz `completo` depois de uma leitura filtrada VAZIA. Hoje cada leitura traz
 * no máximo 500 e o laço repete até 20 rodadas; sem teto (mudança 3) a
 * primeira leitura traz tudo e a segunda prova o vazio. A diferença só
 * aparece acima de 10.000 linhas por conversa (hoje: incompleto, a sobra não
 * é apagada; aqui: movidas todas). As regras de "não terminou" continuam:
 * leitura que falha, rodada que não move nada, linha que não é de `deId`.
 *
 * Sem transação, de propósito: hoje uma gravação que falha é pulada e o resto
 * segue (a conta `movidas` diz quantas foram); numa transação o primeiro erro
 * desfaria as anteriores e mudaria esse resultado. A prova do vazio antes de
 * apagar é o que protege a sobra, como hoje.
 */
const TETO_RODADAS_MOVER = 20
async function moverTudoEProvar(ctx: Contexto, t: Tabela, campos: string[], deId: string, paraId: string): Promise<{ movidas: number; completo: boolean }> {
  let movidas = 0
  for (const campo of campos) {
    let vazio = false
    for (let rodada = 0; rodada < TETO_RODADAS_MOVER; rodada++) {
      let linhas: Obj[] = []
      try { linhas = await t.buscar(ctx.db, { [campo]: deId }) } catch { return { movidas, completo: false } }
      const deles = linhas.filter((l) => String(l[campo] || '') === String(deId))
      if (deles.length !== linhas.length) return { movidas, completo: false }
      if (!deles.length) { vazio = true; break }
      let naRodada = 0
      for (const l of deles) {
        const p: Obj = { [campo]: paraId }
        if (campo !== 'conversation_id') p.conversation_id = paraId
        try {
          if (await t.atualizar(ctx.db, String(l.id), p)) naRodada++
        } catch (e) {
          // O banco novo não guarda duas vezes a mesma mensagem da Avisa na
          // mesma conversa (mudança 1: `mensagens_message_id_uniq`) nem a mesma
          // etiqueta duas vezes (`conversa_tags_uniq`). Se o alvo JÁ tem a
          // mensagem (ou a etiqueta), a cópia da sobra sai em vez de mudar de
          // dono: hoje ela ficaria repetida no alvo. Conta como movida, como
          // hoje; sem isso a sobra nunca provaria o vazio e não seria apagada.
          if ((e as { code?: string }).code === '23505' && (t === T.mensagens || t === T.conversaTags)) {
            try { if (await t.apagar(ctx.db, String(l.id))) naRodada++ } catch { /* pulada */ }
          }
          /* outra falha: pulada, como hoje */
        }
      }
      movidas += naRodada
      if (!naRodada) return { movidas, completo: false }
    }
    if (!vazio) return { movidas, completo: false }
  }
  return { movidas, completo: true }
}

async function unirDuplicatas(ctx: Contexto): Promise<Resposta> {
  const u = (ctx.user || {}) as Obj
  const quem = u.id || u.userId || (await sessaoDoPortal(ctx))
  if (!quem) return falha(401, 'Requer sessão do portal')
  const perfil = ctx.plat.models.Profile ? ((await ctx.plat.models.Profile.findById(quem)) as Obj | null) : null
  // O `canonico` de 490f, com `vendedor` (= `canonico` de nucleo/guarda.ts).
  const v = String((perfil ? perfil.role : '') || '').trim().toLowerCase()
  const APELIDOS: Record<string, string> = { master: 'admin', gerente: 'admin', member: 'support', agent: 'support', vendedor: 'user' }
  const nivel = RANK[v] !== undefined ? v : APELIDOS[v] || ''
  if ((RANK[nivel] || 0) < RANK.admin) return falha(403, 'Só admin/master')
  const body = (ctx.body || {}) as Obj
  const simular = !(body.simular === false || body.simular === 'false')

  // Hoje: `findMany({})`, as 500 mais novas. Sem teto (mudança 3): todas.
  const todas = await T.conversas.buscar(ctx.db)
  const grupos: Record<string, Obj[]> = {}
  for (const c of todas) {
    const k = chaveDe(c)
    if (!k) continue
    ;(grupos[k] = grupos[k] || []).push(c)
  }
  const plano: Obj[] = []
  for (const chave of Object.keys(grupos)) {
    const grupo = grupos[chave]
    if (grupo.length < 2) continue
    // Alvo: aberta antes de fechada; entre iguais, a mais recente (o mesmo comparador de hoje).
    grupo.sort((a, b) => {
      const aa = String(a.status || 'open') !== 'closed' ? 0 : 1
      const bb = String(b.status || 'open') !== 'closed' ? 0 : 1
      if (aa !== bb) return aa - bb
      return quando(b) < quando(a) ? -1 : 1
    })
    const alvo = grupo[0]
    const sobras = grupo.slice(1)
    plano.push({ chave: chave.replace(/\d(?=\d{4})/g, '•'), alvo: alvo.id, alvo_status: alvo.status || 'open', sobras: sobras.map((s) => s.id) })
    if (simular) continue
    const item = plano[plano.length - 1]

    // Completa o alvo com o que as sobras sabem e ele não.
    const patch: Obj = {}
    const nomeAlvo = alvo.contact_name || alvo.contactName || ''
    if (!nomeAlvo || ehNomeProprio(nomeAlvo)) {
      let nome: string | null = null
      for (let s = 0; s < sobras.length && !nome; s++) {
        const n = sobras[s].contact_name || sobras[s].contactName || ''
        if (n && !ehNomeProprio(n)) nome = n
      }
      if (nome) patch.contact_name = nome
      else if (nomeAlvo && ehNomeProprio(nomeAlvo)) patch.contact_name = null
    }
    for (const campo of ['company_id', 'company_contact_id', 'client_user_id', 'unit_id', 'ticket_id', 'remote_lid', 'assigned_to_id']) {
      if (alvo[campo]) continue
      for (const s of sobras) {
        if (s[campo]) { patch[campo] = s[campo]; break }
      }
    }
    // Herdou dono e estava sem fase de atendimento: sai da fila.
    if (patch.assigned_to_id && String(alvo.phase || 'novo') === 'novo') patch.phase = 'em_atendimento'
    patch.updated_at = new Date(ctx.relogio.agora()).toISOString()

    const movidas = { mensagens: 0, eventos: 0, etiquetas: 0, notas: 0 }
    const CAMPOS = ['conversation_id', 'conversationId']
    for (const s of sobras) {
      const de = String(s.id)
      const rMsg = await moverTudoEProvar(ctx, T.mensagens, CAMPOS, de, alvo.id)
      const rEv = await moverTudoEProvar(ctx, T.eventos, CAMPOS, de, alvo.id)
      const rTag = await moverTudoEProvar(ctx, T.conversaTags, CAMPOS, de, alvo.id)
      const rNota = await moverTudoEProvar(ctx, T.notas, CAMPOS, de, alvo.id)
      movidas.mensagens += rMsg.movidas
      movidas.eventos += rEv.movidas
      movidas.etiquetas += rTag.movidas
      movidas.notas += rNota.movidas
      // Só APAGA a sobra depois de PROVAR que nada aponta mais para ela.
      if (rMsg.completo && rEv.completo && rTag.completo && rNota.completo) {
        try {
          if (!(await T.conversas.apagar(ctx.db, de))) throw new Error(`${nomeAntigo('WhatsAppConversation')} not found: ${de}`)
        } catch (e) {
          item.erro_apagar = String((e && (e as Error).message) || e).slice(0, 120)
        }
      } else {
        ;(item.nao_apagadas = item.nao_apagadas || []).push(de)
      }
    }
    await atualizarOuLancar(ctx.db, T.conversas, 'WhatsAppConversation', String(alvo.id), patch)
    item.movidas = movidas
    item.patch = Object.keys(patch)
  }
  return ok({ simulado: simular, grupos: plano.length, plano })
}

export const rotasDeManutencao: Rota[] = [
  {
    metodo: 'POST', caminho: '/whatsapp/plantao/varrer', marca: '490m whatsapp POST /whatsapp/plantao/varrer (',
    guardas: NENHUMA,
    executar: varrerPlantao,
  },
  {
    metodo: 'POST', caminho: '/whatsapp/manutencao/arquivar', marca: '517 whatsapp POST /whatsapp/manutencao/arquivar (',
    guardas: NENHUMA,
    executar: arquivarConversas,
  },
  {
    metodo: 'POST', caminho: '/whatsapp/manutencao/unir-duplicatas', marca: '490f whatsapp POST /whatsapp/manutencao/unir-duplicatas (',
    guardas: SO_DESATIVADO,
    executar: unirDuplicatas,
  },
]

/** A cada minuto, como o agendador da API (`'* * * * *'`). */
export const tarefaVarrerPlantao: Tarefa = { nome: 'plantao-varrer', intervaloMs: 60_000, executar: varrerPlantao }
/** A cada hora, como o agendador da API (`INTERVALO_ARQUIVAR_MS`). */
export const tarefaArquivar: Tarefa = { nome: 'arquivar-conversas', intervaloMs: 60 * 60 * 1000, executar: arquivarConversas }
