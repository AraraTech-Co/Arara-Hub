/**
 * Número que abre a lista: endereço, avisos e a linha que a tela mostra.
 * Os registros vêm de GET /lista, que usa a mesma regra que conta no Resumo.
 */
import type { Cartao, RegistroMkt } from './api'
import { dataBr, instanteBr, STATUS, STATUS_MKT } from './nomes.ts'

export type ItemLista =
  | { tipo: 'tck' | 'dev'; id: string; codigo: string | null; titulo: string | null; status_nome: string | null; responsavel: string | null; previsao: string | null; criado_em: string | null; atualizado_em: string | null; url: string | null }
  | { tipo: 'cartao'; id: string; registro: Cartao }
  | { tipo: 'marketing'; id: string; registro: RegistroMkt }

export type RespostaLista = {
  indicador: string
  label: string
  area: string
  universe: string
  tipo: 'agora' | 'periodo'
  periodo: { mes: string; inicio: string; fim: string } | null
  state: string
  reason_code: string | null
  lido_em: string
  total: number | null
  proximo_offset: number | null
  itens: ItemLista[]
}

/** `antes` é o número que o Resumo mostrava na hora do clique. */
export type PedidoLista = { indicador: string; mes: string; antes: number | null }

/** Lê `?lista=…&mes=…&n=…` do endereço. Sem `lista`, não há lista a abrir. */
export function pedidoDaUrl(search: string): PedidoLista | null {
  const p = new URLSearchParams(search)
  const indicador = p.get('lista') ?? ''
  if (!/^[a-z]+\.[a-z_]+$/.test(indicador)) return null
  const mes = p.get('mes') ?? ''
  const n = p.get('n') ?? ''
  return { indicador, mes: /^\d{4}-\d{2}$/.test(mes) ? mes : '', antes: /^\d{1,7}$/.test(n) ? Number(n) : null }
}

/** Endereço da lista de um número do Resumo; `null` quando ele não abre lista. O mês só vai no que é do período. */
export function enderecoDaLista(i: { metric_key: string; value: number | null; tem_lista?: boolean; period_start: string | null }): string | null {
  if (!i.tem_lista || i.value === null) return null
  const p = new URLSearchParams({ lista: i.metric_key })
  if (i.period_start) p.set('mes', i.period_start.slice(0, 7))
  p.set('n', String(i.value))
  return `/?${p}`
}

/** O número mudou entre o clique e a leitura da lista? */
export function avisoMudou(antes: number | null, total: number | null): string | null {
  if (antes === null || total === null || antes === total) return null
  return `O Resumo mostrava ${antes}; agora ${total === 1 ? 'é 1' : `são ${total}`}.`
}

/** Chegou ao fim das páginas sem o total de linhas: a base mudou no meio da leitura. */
export function avisoFaltou(mostradas: number, r: { total: number | null; proximo_offset: number | null }): string | null {
  if (r.total === null || r.proximo_offset !== null || mostradas === r.total) return null
  return `A base mudou durante a leitura: a tela mostra ${mostradas} de ${r.total}. Use “Atualizar” para ler de novo.`
}

const MENSAGEM: Record<string, string> = {
  sem_permissao: 'Sem permissão na origem. Para ver esta lista, é preciso ter nível de suporte ou acima no Portal de Suporte.',
  fonte_nao_configurada: 'Esta lista ainda não está disponível.',
  leitura_incompleta: 'A leitura não terminou; nenhuma linha foi mostrada. Tente de novo.',
}
/** Aviso quando a lista não veio; `null` quando veio. */
export function avisoDoEstado(r: { state: string; reason_code: string | null }): string | null {
  return r.state === 'ok' ? null : (MENSAGEM[r.reason_code ?? ''] ?? 'Não foi possível consultar a origem agora. Tente de novo.')
}

/** Junta a página nova sem repetir: a base pode ter mudado entre uma página e outra. */
export function juntar(antes: ItemLista[], novos: ItemLista[]): ItemLista[] {
  const vistos = new Set(antes.map((i) => `${i.tipo}:${i.id}`))
  return [...antes, ...novos.filter((i) => !vistos.has(`${i.tipo}:${i.id}`))]
}

export type Linha = { codigo: string | null; titulo: string; meta: string[]; url: string | null }

/** Código, título e os detalhes de uma linha, na ordem em que aparecem. */
export function linhaDe(i: ItemLista, indicador: string, nomeDe: (id: string | null) => string): Linha {
  const meta: (string | null)[] = []
  if (i.tipo === 'cartao') {
    const c = i.registro
    meta.push(STATUS.find((s) => s.id === c.status)?.nome ?? c.status, nomeDe(c.responsavel_id))
    if (c.prazo) meta.push(`Prazo ${dataBr(c.prazo)}`)
    if (c.concluido_em) meta.push(`Concluído em ${instanteBr(c.concluido_em)}`)
    meta.push(`Atualizado em ${instanteBr(c.alterado_em)}`)
    return { codigo: null, titulo: c.titulo, meta: meta.filter((m): m is string => !!m), url: null }
  }
  if (i.tipo === 'marketing') {
    const r = i.registro
    meta.push(STATUS_MKT.find((s) => s.id === r.status)?.nome ?? r.status, nomeDe(r.responsavel_id))
    meta.push(r.data_referencia ? `Ref. ${dataBr(r.data_referencia)}` : `Criado em ${instanteBr(r.criado_em)}`)
    return { codigo: null, titulo: r.titulo, meta: meta.filter((m): m is string => !!m), url: null }
  }
  meta.push(i.status_nome, i.responsavel ?? 'Sem responsável')
  if (i.previsao) meta.push(`Previsão ${dataBr(i.previsao)}`)
  if (indicador === 'tickets.criados_periodo' && i.criado_em) meta.push(`Criado em ${instanteBr(i.criado_em)}`)
  else if (i.atualizado_em) meta.push(`Atualizado em ${instanteBr(i.atualizado_em)}`)
  return { codigo: i.codigo, titulo: i.titulo || 'Sem título', meta: meta.filter((m): m is string => !!m), url: i.url }
}
