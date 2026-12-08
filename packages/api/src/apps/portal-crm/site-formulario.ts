/**
 * Formulários do site (arara-tech.com) enviados direto pelo navegador → lead no
 * pool do CRM, sem passar pela Netlify Forms. Aceita `contato` e `espiada`.
 *
 * O token da URL é público (vai no código do site): só satisfaz a plataforma
 * (`authMode: webhook_secret`). A defesa fica aqui:
 *   - origem: só as páginas de arara-tech.com;
 *   - corpo de até 10 KB;
 *   - campo-isca (`bot-field`) e tempo mínimo de preenchimento;
 *   - limite de envios por endereço e um teto geral, em memória;
 *   - os mesmos campos obrigatórios que o site confere.
 * Recusa silenciosa (isca, tempo) responde 200 sem gravar, para não ensinar o robô.
 * Cada lead novo avisa no sino os gestores do CRM (perfil gerente ou admin).
 */
import type { HandlerCtx, StaticRoute } from '../../lib/handler-ctx.js'
import { consentiu, montarLead, normalizarCnpj, texto } from './site-contato.js'

type Registro = Record<string, unknown>

export const ORIGENS_DO_SITE = new Set(['https://arara-tech.com', 'https://www.arara-tech.com'])
export const TAMANHO_MAXIMO = 10 * 1024
export const TEMPO_MINIMO_MS = 3000
export const JANELA_MS = 10 * 60 * 1000
export const ENVIOS_POR_ENDERECO = 5
export const ENVIOS_NA_JANELA = 60
const ENDERECOS_GUARDADOS = 5000
const GESTORES_POR_PAPEL = 50
export const LINK_DA_PROSPECCAO = 'https://crm.arara-tech.com/prospeccao/'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// ── Limite de envios (em memória, por processo) ─────────────────────────────
const porEndereco = new Map<string, number[]>()
let todos: number[] = []

/** Só para os testes: zera os contadores. */
export function zerarLimites() {
  porEndereco.clear()
  todos = []
}

/**
 * O endereço de quem envia, como o nginx do servidor informa. `x-real-ip` se
 * vier; senão o último item do `x-forwarded-for`, que é o que o proxy acrescentou
 * (os anteriores vêm do próprio cliente e podem ser inventados).
 */
export function enderecoDe(headers: Record<string, string>): string | null {
  const real = (headers['x-real-ip'] || '').trim()
  if (real) return real
  const cadeia = (headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean)
  return cadeia.at(-1) ?? null
}

/** Reserva o envio antes de gravar; `false` quando passou do limite. */
function reservarEnvio(endereco: string | null, agora: number): boolean {
  const limite = agora - JANELA_MS
  todos = todos.filter((t) => t > limite)
  if (todos.length >= ENVIOS_NA_JANELA) return false
  if (endereco) {
    const deste = (porEndereco.get(endereco) ?? []).filter((t) => t > limite)
    if (deste.length >= ENVIOS_POR_ENDERECO) {
      porEndereco.set(endereco, deste)
      return false
    }
    deste.push(agora)
    porEndereco.set(endereco, deste)
    if (porEndereco.size > ENDERECOS_GUARDADOS) {
      for (const [k, v] of porEndereco) if (!v.some((t) => t > limite)) porEndereco.delete(k)
    }
  }
  todos.push(agora)
  return true
}

// ── Campos obrigatórios (os mesmos de src/lib/formulario.ts do site) ────────
function errosComuns(d: Registro): string[] {
  const erros: string[] = []
  if (!texto(d.nome, 200)) erros.push('nome')
  const whatsapp = texto(d.whatsapp, 40).replace(/\D/g, '')
  const email = texto(d.email, 200)
  if (!whatsapp && !email) erros.push('contato')
  if (whatsapp && (whatsapp.length < 10 || whatsapp.length > 13)) erros.push('whatsapp')
  if (email && !EMAIL.test(email)) erros.push('email')
  if (!consentiu(d.consentimento)) erros.push('consentimento')
  return erros
}

export const FORMULARIOS: Record<string, { erros: (d: Registro) => string[]; origem: string; tags: string[]; aviso: string }> = {
  contato: {
    erros: (d) => {
      const erros = errosComuns(d)
      if (!texto(d.empresa, 200)) erros.push('empresa')
      if (!normalizarCnpj(d.cnpj)) erros.push('cnpj')
      if (!texto(d.cidade, 120)) erros.push('cidade')
      if (!texto(d.segmento, 80)) erros.push('segmento')
      return erros
    },
    origem: 'Contato pelo site (arara-tech.com).',
    tags: [],
    aviso: 'mandou o formulário de contato',
  },
  espiada: {
    erros: errosComuns,
    origem: 'Pedido de espiada pelo site (arara-tech.com).',
    tags: ['espiada'],
    aviso: 'pediu uma espiada de 2 minutos',
  },
}

/** Avisa no sino cada gestor do CRM. Falha no aviso não desfaz o lead. */
async function avisarGestores(ctx: HandlerCtx, lead: Registro, aviso: string): Promise<number> {
  const Profile = ctx.models.Profile
  if (!Profile) return 0
  const ids = new Set<string>()
  for (const role of ['gerente', 'admin']) {
    try {
      const perfis = (await Profile.findMany({ role, limit: GESTORES_POR_PAPEL })) as Registro[]
      for (const p of perfis) if (typeof p.id === 'string' && p.id) ids.add(p.id)
    } catch {
      // Sem a lista, segue com quem já achou.
    }
  }
  const quem = String(lead.name || lead.contatoNome || 'Alguém')
  let avisados = 0
  for (const userId of ids) {
    try {
      await ctx.notify({
        userId,
        title: 'Novo lead pelo site',
        body: `${quem} ${aviso}. Está na Prospecção, sem responsável.`,
        severity: 'info',
        href: LINK_DA_PROSPECCAO,
        sourceApp: 'portal-crm',
      })
      avisados++
    } catch {
      // Perfil sem conta na plataforma: pula.
    }
  }
  return avisados
}

export async function receberFormulario(ctx: HandlerCtx, agora: number = Date.now()) {
  const { Client } = ctx.models
  if (!Client) return ctx.reply.status(500).send({ error: 'Model Client missing' })

  if (!ORIGENS_DO_SITE.has((ctx.headers.origin || '').trim())) {
    return ctx.reply.status(403).send({ error: 'Origem não permitida' })
  }
  const tamanho = ctx.rawBody != null ? Buffer.byteLength(ctx.rawBody) : Buffer.byteLength(JSON.stringify(ctx.body ?? null))
  if (tamanho > TAMANHO_MAXIMO) return ctx.reply.status(413).send({ error: 'Envio grande demais' })

  const envio = (ctx.body && typeof ctx.body === 'object' && !Array.isArray(ctx.body) ? ctx.body : {}) as Registro
  const d = (envio.dados && typeof envio.dados === 'object' && !Array.isArray(envio.dados) ? envio.dados : {}) as Registro
  const nomeDoFormulario = texto(envio.formulario, 40)
  const formulario = Object.hasOwn(FORMULARIOS, nomeDoFormulario) ? FORMULARIOS[nomeDoFormulario] : null
  if (!formulario) return ctx.reply.status(400).send({ error: 'Formulário desconhecido' })

  const idEnvio = texto(envio.envio_id, 40).toLowerCase()
  if (!UUID.test(idEnvio)) return ctx.reply.status(400).send({ error: 'Envio sem id' })

  if (texto(d['bot-field'])) return ctx.reply.send({ ok: true })
  const tempo = Number(envio.tempo_ms)
  if (!Number.isFinite(tempo) || tempo < TEMPO_MINIMO_MS) return ctx.reply.send({ ok: true })

  const erros = formulario.erros(d)
  if (erros.length) return ctx.reply.status(400).send({ error: 'Campos obrigatórios', campos: erros })

  const id = `site-${idEnvio}`
  if (await Client.findById(id)) return ctx.reply.send({ ok: true, id, repetido: true })

  if (!reservarEnvio(enderecoDe(ctx.headers), agora)) {
    return ctx.reply.status(429).send({ error: 'Muitos envios. Tente de novo em alguns minutos.' })
  }

  const lead = await montarLead(Client, d, {
    idEnvio,
    enviadoEm: new Date(agora).toISOString(),
    origem: formulario.origem,
    tagsExtras: formulario.tags,
  })
  lead.formularioSite = nomeDoFormulario
  await Client.create(lead)
  await avisarGestores(ctx, lead, formulario.aviso)
  return ctx.reply.status(201).send({ ok: true, id })
}

/** Token público: está no código do site; a defesa é a do handler. */
export const SEGREDO_DO_SITE = 'site_publico_token'

export const rotasDoSiteFormulario: StaticRoute[] = [
  {
    module: 'crm-site',
    method: 'POST',
    path: '/site/formulario',
    authMode: 'webhook_secret',
    webhookSecretName: SEGREDO_DO_SITE,
    requiredPermissions: [],
    handler: (ctx) => receberFormulario(ctx),
  },
]
