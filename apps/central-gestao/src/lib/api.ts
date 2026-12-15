/**
 * Cliente da Central de Gestão. Entrada só pelo Hub (SSO); chama a própria API
 * só com o JWT da pessoa — nunca com chave de app.
 */
import type { CartaoQueCita, Documento } from './documentos'
import type { RespostaLista } from './lista'
import type { Status, StatusMkt } from './nomes'
import type { RespostaOrigens } from './origens'
import type { Vinculo } from './vinculos'

export * from './nomes'

const API = (import.meta.env.VITE_ARARA_API_URL ?? '').replace(/\/$/, '')
const SLUG = import.meta.env.VITE_ARARA_APP_SLUG || 'central-gestao'
const JWT_KEY = 'arara_jwt'

export const HUB_URL = 'https://hub.arara-tech.com'

export type ProximoPasso = { texto: string; responsavel_id: string | null; data: string | null }

export type Cartao = {
  id: string
  titulo: string
  descricao: string | null
  status: Status
  responsavel_id: string | null
  apoios_ids: string[]
  proximo_passo: ProximoPasso | null
  evidencia: string | null
  marco: string | null
  /** Concluído sem evidência (de antes da regra): fica para revisar. */
  legado_a_revisar: boolean
  prazo: string | null
  origem_tipo: string | null
  origem_texto: string | null
  /** Link único de antes dos vínculos: a tela só mostra. */
  referencia_url: string | null
  vinculos: Vinculo[]
  decisao: string | null
  criado_por: string
  criado_em: string
  alterado_por: string
  alterado_em: string
  concluido_em: string | null
  arquivado: boolean
  arquivado_em: string | null
  versao: number
  vencido: boolean
}

export type Evento = {
  id: string
  tipo: 'criado' | 'edicao' | 'status' | 'arquivado' | 'restaurado'
  antes: Record<string, unknown> | null
  depois: Record<string, unknown> | null
  autor_id: string
  em: string
}

export type Membro = { id: string; name: string }
export type Papel = 'leitor' | 'editor' | 'admin'
export type Eu = { id: string; name: string; role: Papel }
/** Editor e admin gravam; leitor só lê. A recusa de verdade é no servidor. */
export const podeEditar = (eu: Eu) => eu.role === 'editor' || eu.role === 'admin'
export const PAPEIS: { id: Papel; nome: string; texto: string }[] = [
  { id: 'leitor', nome: 'Leitor', texto: 'Vê o resumo, o quadro, o marketing e os documentos.' },
  { id: 'editor', nome: 'Editor', texto: 'Também cria, edita, move e arquiva.' },
  { id: 'admin', nome: 'Admin', texto: 'Também muda o papel das pessoas.' },
]
export type Acesso = {
  id: string
  name: string
  papel: Papel
  tem_cadastro: boolean
  historico: { autor_id: string; antes: string; depois: string; em: string }[]
}

export class ErroApi extends Error {
  status: number
  codigo: string
  corpo: Record<string, unknown>
  constructor(status: number, corpo: Record<string, unknown>) {
    super(typeof corpo.mensagem === 'string' ? corpo.mensagem : `Erro ${status}`)
    this.status = status
    this.codigo = typeof corpo.erro === 'string' ? corpo.erro : ''
    this.corpo = corpo
  }
}

export function token(): string | null {
  try {
    return localStorage.getItem(JWT_KEY)
  } catch {
    return null
  }
}

export function sair() {
  try {
    localStorage.removeItem(JWT_KEY)
  } catch {
    /* noop */
  }
}

async function chamar<T>(caminho: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  const t = token()
  if (t) headers.set('Authorization', `Bearer ${t}`)
  if (init?.body) headers.set('Content-Type', 'application/json')
  let res: Response
  try {
    res = await fetch(`${API}/v1/r/${SLUG}${caminho}`, { ...init, headers })
  } catch {
    throw new ErroApi(0, { erro: 'rede', mensagem: 'Sem conexão com o servidor. Tente de novo.' })
  }
  const corpo = await res.json().catch(() => ({}))
  if (!res.ok) throw new ErroApi(res.status, corpo && typeof corpo === 'object' ? corpo : {})
  return corpo as T
}

export type PapelNoCartao = 'dono' | 'apoio' | 'qualquer'

export type Filtros = {
  status?: string
  responsavel?: string
  /** Como `responsavel` casa: dono (padrão), apoio ou qualquer um dos dois. */
  papel?: PapelNoCartao
  vencidos?: boolean
  q?: string
  arquivados?: boolean
}

export type Indicador = {
  metric_key: string
  label: string
  unit: string
  value: number | null
  tipo: 'agora' | 'periodo'
  source_key: string
  source_label: string
  universe: string
  period_start: string | null
  period_end: string | null
  timezone: string
  snapshot_at: string | null
  last_success_at: string | null
  fetched_at: string
  state: string
  reason_code: string | null
  /** Complemento curto do card (ex.: "3 analistas" na média). */
  detail?: string | null
  /** O número abre a lista dos registros que o formam. */
  tem_lista?: boolean
}
export type Area = { area_key: string; label: string; state: string; reason_code: string | null; indicadores: Indicador[] }
export type Resumo = { gerado_em: string; timezone: string; periodo: { inicio: string; fim: string; mes: string }; areas: Area[] }

export type RegistroMkt = {
  id: string
  titulo: string
  descricao: string | null
  status: StatusMkt
  responsavel_id: string | null
  data_referencia: string | null
  criado_por: string
  criado_em: string
  alterado_por: string
  alterado_em: string
  versao: number
}

export const api = {
  eu: () => chamar<Eu>('/me'),
  async marketing(f: { status?: string; q?: string }): Promise<{ itens: RegistroMkt[]; total: number; incompleto: boolean }> {
    const itens: RegistroMkt[] = []
    let offset: number | null = 0
    let total = 0
    let incompleto = false
    while (offset !== null) {
      const qs = new URLSearchParams()
      if (f.status) qs.set('status', f.status)
      if (f.q?.trim()) qs.set('q', f.q.trim())
      if (offset) qs.set('offset', String(offset))
      const r: { itens: RegistroMkt[]; total: number; proximo_offset: number | null; incompleto?: boolean } =
        await chamar(`/marketing?${qs.toString()}`)
      itens.push(...r.itens)
      total = r.total
      incompleto = incompleto || !!r.incompleto
      offset = r.proximo_offset
    }
    return { itens, total, incompleto }
  },
  criarMkt: (dados: Record<string, unknown>) =>
    chamar<{ registro: RegistroMkt }>('/marketing', { method: 'POST', body: JSON.stringify(dados) }),
  editarMkt: (id: string, dados: Record<string, unknown>) =>
    chamar<{ registro: RegistroMkt }>(`/marketing/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(dados) }),
  /** Todos os documentos que a pessoa vê, no filtro, de 200 em 200. */
  async documentos(f: { tipo?: string; q?: string }): Promise<{ itens: Documento[]; total: number; incompleto: boolean }> {
    const itens: Documento[] = []
    let offset: number | null = 0
    let total = 0
    let incompleto = false
    while (offset !== null) {
      const qs = new URLSearchParams()
      if (f.tipo) qs.set('tipo', f.tipo)
      if (f.q?.trim()) qs.set('q', f.q.trim())
      if (offset) qs.set('offset', String(offset))
      const r: { itens: Documento[]; total: number; proximo_offset: number | null; incompleto?: boolean } = await chamar(`/documentos?${qs.toString()}`)
      itens.push(...r.itens)
      total = r.total
      incompleto = incompleto || !!r.incompleto
      offset = r.proximo_offset
    }
    return { itens, total, incompleto }
  },
  /** Primeira página da busca, para o seletor do cartão. */
  buscarDocumentos: (q: string) =>
    chamar<{ itens: Documento[]; total: number }>(`/documentos?${new URLSearchParams(q.trim() ? { q: q.trim() } : {})}`),
  /** Só os que a pessoa vê voltam: o que faltar é sem acesso. */
  documentosPorIds: (ids: string[]) => chamar<{ itens: Documento[] }>(`/documentos?ids=${ids.map(encodeURIComponent).join(',')}`),
  documento: (id: string) => chamar<{ documento: Documento; cartoes: CartaoQueCita[]; cartoes_incompleto?: boolean }>(`/documentos/${encodeURIComponent(id)}`),
  criarDoc: (dados: Record<string, unknown>) =>
    chamar<{ documento: Documento; repetido?: boolean }>('/documentos', { method: 'POST', body: JSON.stringify(dados) }),
  editarDoc: (id: string, dados: Record<string, unknown>) =>
    chamar<{ documento: Documento }>(`/documentos/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(dados) }),
  novaVersao: (id: string, dados: Record<string, unknown>) =>
    chamar<{ documento: Documento }>(`/documentos/${encodeURIComponent(id)}/versoes`, { method: 'POST', body: JSON.stringify(dados) }),
  resumo: (mes?: string) => chamar<Resumo>(`/resumo${mes ? `?mes=${encodeURIComponent(mes)}` : ''}`),
  lista: (indicador: string, mes: string, offset: number) =>
    chamar<RespostaLista>(`/lista?${new URLSearchParams({ indicador, ...(mes ? { mes } : {}), offset: String(offset) })}`),
  membros: () => chamar<Membro[]>('/membros'),
  acessos: () => chamar<{ itens: Acesso[]; incompleto?: boolean }>('/acessos'),
  mudarPapel: (id: string, papel: Papel, papel_atual: Papel) =>
    chamar<{ pessoa: Acesso }>(`/acessos/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ papel, papel_atual }) }),
  async cartoes(f: Filtros): Promise<{ itens: Cartao[]; total: number; incompleto: boolean }> {
    const itens: Cartao[] = []
    let offset: number | null = 0
    let total = 0
    let incompleto = false
    while (offset !== null) {
      const qs = new URLSearchParams()
      if (f.status) qs.set('status', f.status)
      if (f.responsavel) qs.set('responsavel', f.responsavel)
      if (f.responsavel && f.responsavel !== 'nenhum' && f.papel && f.papel !== 'dono') qs.set('papel', f.papel)
      if (f.vencidos) qs.set('vencidos', '1')
      if (f.q?.trim()) qs.set('q', f.q.trim())
      if (f.arquivados) qs.set('arquivados', '1')
      if (offset) qs.set('offset', String(offset))
      const r: { itens: Cartao[]; total: number; proximo_offset: number | null; incompleto?: boolean } =
        await chamar(`/cartoes?${qs.toString()}`)
      itens.push(...r.itens)
      total = r.total
      incompleto = incompleto || !!r.incompleto
      offset = r.proximo_offset
    }
    return { itens, total, incompleto }
  },
  criar: (dados: Record<string, unknown>) =>
    chamar<{ cartao: Cartao; historico_incompleto?: boolean; repetido?: boolean }>('/cartoes', {
      method: 'POST',
      body: JSON.stringify(dados),
    }),
  editar: (id: string, dados: Record<string, unknown>) =>
    chamar<{ cartao: Cartao; historico_incompleto?: boolean }>(`/cartoes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(dados),
    }),
  arquivar: (id: string) =>
    chamar<{ cartao: Cartao }>(`/cartoes/${encodeURIComponent(id)}/arquivar`, { method: 'POST' }),
  restaurar: (id: string) =>
    chamar<{ cartao: Cartao }>(`/cartoes/${encodeURIComponent(id)}/restaurar`, { method: 'POST' }),
  origens: (consulta: string) => chamar<RespostaOrigens>(`/origens?${consulta}`),
  eventos: (id: string) => chamar<{ itens: Evento[] }>(`/cartoes/${encodeURIComponent(id)}/eventos`),
}

/**
 * Entrada vinda do Hub: `/sso/?c=<id.verificador>`. Troca o código pelo JWT e
 * guarda só o JWT. Roda antes do React montar.
 */
export async function consumirSsoDoHub(): Promise<void> {
  const { search, pathname } = window.location
  if (!/\/sso\/?$/.test(pathname) && !/[?&](c|codigo)=/.test(search)) return
  const p = new URLSearchParams(search)
  const codigo = p.get('c') || p.get('codigo') || ''
  try {
    if (codigo) {
      const res = await fetch(`${API}/v1/r/arara-hub/sso/trocar?token=arara-hub-troca-publica`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codigo }),
      })
      const corpo = await res.json().catch(() => ({}))
      if (res.ok && typeof corpo?.token === 'string') localStorage.setItem(JWT_KEY, corpo.token)
    }
  } catch {
    /* cai na tela de "entrar pelo Hub" */
  } finally {
    try {
      window.history.replaceState(null, '', '/')
    } catch {
      /* noop */
    }
  }
}

/** Hoje no fuso de São Paulo, AAAA-MM-DD. */
export function hojeSP(agora: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora)
}

export function novaChave(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}
