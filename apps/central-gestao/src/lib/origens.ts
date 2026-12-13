// Onda 3: situação do vínculo na origem. A Central só consulta; nada do que volta é gravado no cartão.
// Vale para chamado e Kanban Dev, os dois que o Portal de Suporte responde.

export type Pedido = { id: string } | { codigo: string }
export type ItemOrigem = {
  pedido: { codigo: string | null; id: string | null }
  estado: string | null
  tipo?: string | null
  id?: string | null
  codigo?: string | null
  url?: string | null
  status_nome?: string | null
  responsavel?: string | null
  prazo?: { data: string | null; fonte: string | null }
}
export type RespostaOrigens = { state: string; lido_em: string; itens: ItemOrigem[] }
/** O que a linha do vínculo mostra: a situação lida ou o motivo de não ter. */
export type Situacao = { item: ItemOrigem; lido_em: string } | { aviso: string }

type Linha = { tipo: string; codigo: string; url: string }
const SITE = 'https://suporte.arara-tech.com'
const MAX = 20

/** Código como o Portal escreve: `tck1002` → `TCK001002`, `dev-194` → `DEV-00194`. Outro formato → null. */
export function codigoPadrao(cru: string): string | null {
  const m = cru.trim().toUpperCase().match(/^(TCK|DEV)-?(\d{1,9})$/)
  if (!m) return null
  const n = String(parseInt(m[2], 10))
  return m[1] === 'DEV' ? `DEV-${n.padStart(5, '0')}` : `TCK${n.padStart(6, '0')}`
}

/** O id do registro, quando o link é de um chamado ou cartão do Portal. */
export function idDoLink(url: string): string | null {
  let u: URL
  try {
    u = new URL(url.trim())
  } catch {
    return null
  }
  if (u.origin !== SITE || u.username || u.password) return null
  const rota = u.pathname.replace(/\/+$/, '')
  const id = rota === '/admin/tickets/view' ? u.searchParams.get('id') : rota === '/admin/kanban-dev' ? u.searchParams.get('cardId') : null
  return id && /^[A-Za-z0-9_-]{1,100}$/.test(id) ? id : null
}

/** O link vem primeiro: a situação mostrada é a do registro que o botão abre. */
export function pedidoDe(v: Linha): Pedido | null {
  if (v.tipo !== 'tck' && v.tipo !== 'dev') return null
  const id = idDoLink(v.url)
  if (id) return { id }
  const codigo = codigoPadrao(v.codigo)
  return codigo ? { codigo } : null
}
export const chave = (p: Pedido) => ('id' in p ? `id:${p.id}` : `codigo:${p.codigo}`)

export function consulta(pedidos: Pedido[]): string {
  const unicos = [...new Map(pedidos.map((p) => [chave(p), p])).values()].slice(0, MAX)
  const codigos = unicos.flatMap((p) => ('codigo' in p ? [p.codigo] : []))
  const ids = unicos.flatMap((p) => ('id' in p ? [p.id] : []))
  return [codigos.length ? `codigos=${codigos.join(',')}` : '', ids.length ? `ids=${ids.join(',')}` : ''].filter(Boolean).join('&')
}

const AVISO_CONSULTA: Record<string, string> = {
  sem_permissao: 'Seu acesso no Portal de Suporte não permite ver a situação.',
  sem_configuracao: 'A consulta ao Portal de Suporte ainda não está disponível.',
}
const FALHA = 'Não foi possível consultar o Portal de Suporte agora.'
const AVISO_ITEM: Record<string, string> = {
  nao_encontrado: 'Não encontrado na origem.',
  ambiguo: 'Mais de um registro com este código na origem. Cole o link do certo.',
  invalido: 'Código não reconhecido.',
}

/** Situação de cada pedido. `resposta` nula = a consulta falhou. */
export function situacoes(pedidos: Pedido[], resposta: RespostaOrigens | null): Record<string, Situacao> {
  const out: Record<string, Situacao> = {}
  for (const p of pedidos) {
    if (!resposta || resposta.state !== 'ok') {
      out[chave(p)] = { aviso: (resposta && AVISO_CONSULTA[resposta.state]) || FALHA }
      continue
    }
    const item = resposta.itens.find((x) => ('id' in p ? x.pedido.id === p.id : x.pedido.codigo === p.codigo))
    out[chave(p)] = item?.estado === 'ok' ? { item, lido_em: resposta.lido_em } : { aviso: AVISO_ITEM[item?.estado ?? ''] ?? FALHA }
  }
  return out
}

const emSP = (iso: string, op: Intl.DateTimeFormatOptions) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', ...op })
}
function textoPrazo(p: ItemOrigem['prazo']): string {
  if (p?.fonte === 'asap') return 'ASAP'
  if (p?.fonte === 'indisponivel') return 'prazo indisponível'
  if (!p?.data) return 'sem prazo'
  // Só a data: vem pronta, sem passar por fuso. Com fuso (SLA): o dia em São Paulo.
  const d = /^\d{4}-\d{2}-\d{2}/.test(p.data) && p.fonte === 'previsao'
    ? `${p.data.slice(8, 10)}/${p.data.slice(5, 7)}/${p.data.slice(0, 4)}`
    : emSP(p.data, { dateStyle: 'short' })
  return d ? `prazo ${d}` : 'sem prazo'
}

/** "Em Atendimento · Ana · prazo 15/12/2026 · lido às 10:32". */
export function textoSituacao(s: { item: ItemOrigem; lido_em: string }): string {
  const hora = emSP(s.lido_em, { timeStyle: 'short' })
  return [s.item.status_nome, s.item.responsavel ?? 'sem responsável', textoPrazo(s.item.prazo), hora && `lido às ${hora}`].filter(Boolean).join(' · ')
}

/** O link abre um registro e o código escrito é de outro. */
export function codigoDiverge(v: Linha, s: Situacao | undefined): string | null {
  if (!s || !('item' in s) || !s.item.codigo || !v.codigo.trim()) return null
  return (codigoPadrao(v.codigo) ?? v.codigo.trim()) === s.item.codigo ? null : `O link é de ${s.item.codigo}, não de ${v.codigo.trim()}.`
}
