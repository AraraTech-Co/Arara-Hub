import type { Cartao, Filtros } from './api'

export type Dados = { itens: Cartao[]; total: number; incompleto: boolean }

function norm(s: string | null | undefined): string {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

/** O cartão aparece com estes filtros? Mesma regra do GET /cartoes. */
export function passaNosFiltros(c: Cartao, f: Filtros): boolean {
  if ((c.arquivado === true) !== !!f.arquivados) return false
  if (f.status && c.status !== f.status) return false
  if (f.responsavel === 'nenhum') {
    if (c.responsavel_id) return false
  } else if (f.responsavel) {
    const dono = c.responsavel_id === f.responsavel
    const apoio = (c.apoios_ids || []).includes(f.responsavel)
    const papel = f.papel || 'dono'
    if (papel === 'dono' && !dono) return false
    if (papel === 'apoio' && !apoio) return false
    if (papel === 'qualquer' && !dono && !apoio) return false
  }
  if (f.vencidos && !c.vencido) return false
  const termo = f.q ? norm(f.q.trim()) : ''
  if (termo && norm(c.titulo).indexOf(termo) < 0) return false
  return true
}

/** Mesma ordem do GET /cartoes: prazo mais próximo primeiro (sem prazo no fim), depois o mais novo. */
function ordem(a: Cartao, b: Cartao): number {
  if (a.prazo && b.prazo && a.prazo !== b.prazo) return a.prazo < b.prazo ? -1 : 1
  if (a.prazo && !b.prazo) return -1
  if (!a.prazo && b.prazo) return 1
  return String(b.criado_em || '').localeCompare(String(a.criado_em || ''))
}

/**
 * Põe no quadro o cartão que o servidor devolveu ao salvar, antes de qualquer recarga.
 * `visivel: false` quando os filtros atuais escondem o cartão (a tela avisa e oferece limpar).
 */
export function aplicarSalvo(dados: Dados | null, c: Cartao, f: Filtros): { dados: Dados | null; visivel: boolean } {
  const visivel = passaNosFiltros(c, f)
  if (!dados) return { dados, visivel }
  const tinha = dados.itens.some((x) => x.id === c.id)
  let itens = dados.itens.filter((x) => x.id !== c.id)
  if (visivel) itens = [...itens, c].sort(ordem)
  const total = dados.total + (visivel && !tinha ? 1 : 0) - (!visivel && tinha ? 1 : 0)
  return { dados: { ...dados, itens, total }, visivel }
}

const PALAVRAS_VAZIAS = new Set(['a', 'o', 'as', 'os', 'de', 'da', 'do', 'das', 'dos', 'e', 'em', 'no', 'na', 'nos', 'nas', 'para', 'pra', 'com', 'um', 'uma', 'por'])

function palavras(t: string): string[] {
  return norm(t).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter((p) => p && !PALAVRAS_VAZIAS.has(p))
}

/** Dois títulos falam da mesma coisa? Igual sem acento/pontuação, um contém o outro, ou 60% das palavras em comum. */
export function tituloParecido(a: string, b: string): boolean {
  const pa = palavras(a)
  const pb = palavras(b)
  if (!pa.length || !pb.length) return false
  const ja = pa.join(' ')
  const jb = pb.join(' ')
  if (ja === jb) return true
  const [curto, longo] = ja.length <= jb.length ? [ja, jb] : [jb, ja]
  if (curto.length >= 6 && (' ' + longo + ' ').includes(' ' + curto + ' ')) return true
  const sa = new Set(pa)
  const sb = new Set(pb)
  let comum = 0
  for (const p of sa) if (sb.has(p)) comum += 1
  const uniao = sa.size + sb.size - comum
  return sa.size >= 2 && sb.size >= 2 && comum / uniao >= 0.6
}

/** Cartões não arquivados com título parecido, até `max`. */
export function parecidos(titulo: string, cartoes: Cartao[], max = 3): Cartao[] {
  return cartoes.filter((c) => !c.arquivado && tituloParecido(titulo, c.titulo)).slice(0, max)
}
