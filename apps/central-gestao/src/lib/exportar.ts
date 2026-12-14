/** O que vai para o Excel de cada tela: as mesmas informações que a pessoa vê na Central. */
import type { Cartao, Filtros, RegistroMkt } from './api'
import { avisoDoEstado, type ItemLista, type RespostaLista } from './lista.ts'
import { instanteBr, MARCOS, nomeMes, ORIGENS, STATUS, STATUS_MKT } from './nomes.ts'
import { type Aba, type Coluna, gerarXlsx, montarAba } from './planilha.ts'
import { TIPOS_VINCULO } from './vinculos.ts'

type NomeDe = (id: string | null) => string
const nome = (lista: { id: string; nome: string }[], id: string | null) => (id ? (lista.find((x) => x.id === id)?.nome ?? id) : null)
type ItemPortal = Extract<ItemLista, { tipo: 'tck' | 'dev' }>

/** Leitura que não serve para um arquivo. A mensagem diz o que fazer. */
export class NaoExporta extends Error {}

/** Só vira arquivo a leitura completa: sem corte, sem repetição e com o total que o servidor contou. */
export function conferir<T extends { id: string }>(r: { itens: T[]; total: number | null; incompleto?: boolean }): T[] {
  if (r.incompleto) throw new NaoExporta('Há mais registros do que o limite de leitura. Filtre um recorte menor para baixar.')
  if (r.itens.length !== r.total || new Set(r.itens.map((i) => i.id)).size !== r.itens.length) {
    throw new NaoExporta('A base mudou durante a leitura e o arquivo não foi gerado. Tente de novo.')
  }
  if (r.itens.length === 0) throw new NaoExporta('Não há registros para baixar.')
  return r.itens
}

/** Todas as páginas da lista, de novo e do começo. Página que falha derruba a leitura inteira. */
export async function lerTudo(pagina: (offset: number) => Promise<RespostaLista>): Promise<RespostaLista> {
  const itens: ItemLista[] = []
  let offset = 0
  for (;;) {
    const r = await pagina(offset)
    const naoVeio = avisoDoEstado(r)
    if (naoVeio) throw new NaoExporta(naoVeio)
    itens.push(...r.itens)
    if (r.proximo_offset === null || r.proximo_offset <= offset) return { ...r, itens, proximo_offset: null }
    offset = r.proximo_offset
  }
}

/** Sem a equipe, todo responsável sairia como "Pessoa sem acesso ativo". */
export function exigirEquipe(membros: unknown[]) {
  if (membros.length === 0) throw new NaoExporta('A lista de pessoas não carregou. Recarregue a página e tente de novo.')
}

function vinculosTexto(c: Cartao): string | null {
  const l = (c.vinculos ?? []).map((v) => [nome(TIPOS_VINCULO, v.tipo), v.codigo, v.url, v.principal ? '(principal)' : ''].filter(Boolean).join(' '))
  if (c.referencia_url) l.push(c.referencia_url)
  return l.join('\n') || null
}

export function colunasCartao(nomeDe: NomeDe): Coluna<Cartao>[] {
  return [
    { nome: 'Título', largura: 45, valor: (c) => c.titulo },
    { nome: 'Status', largura: 15, valor: (c) => nome(STATUS, c.status) },
    { nome: 'Responsável', largura: 24, valor: (c) => nomeDe(c.responsavel_id) },
    { nome: 'Apoios', largura: 24, valor: (c) => (c.apoios_ids ?? []).map(nomeDe).join(', ') },
    { nome: 'Prazo', largura: 12, tipo: 'data', valor: (c) => c.prazo },
    { nome: 'Vencido', largura: 10, valor: (c) => (c.vencido ? 'Sim' : 'Não') },
    { nome: 'Próximo passo', largura: 35, valor: (c) => c.proximo_passo?.texto },
    { nome: 'Quem faz o próximo passo', largura: 24, valor: (c) => (c.proximo_passo?.responsavel_id ? nomeDe(c.proximo_passo.responsavel_id) : null) },
    { nome: 'Data do próximo passo', largura: 21, tipo: 'data', valor: (c) => c.proximo_passo?.data },
    { nome: 'Origem', largura: 12, valor: (c) => nome(ORIGENS, c.origem_tipo) },
    { nome: 'Detalhe da origem', largura: 25, valor: (c) => c.origem_texto },
    { nome: 'Descrição', largura: 50, valor: (c) => c.descricao },
    { nome: 'Decisão', largura: 50, valor: (c) => c.decisao },
    { nome: 'Evidência', largura: 40, valor: (c) => c.evidencia },
    { nome: 'Marco', largura: 20, valor: (c) => nome(MARCOS, c.marco) },
    { nome: 'Vínculos', largura: 50, valor: vinculosTexto },
    { nome: 'Criado em', largura: 17, tipo: 'instante', valor: (c) => c.criado_em },
    { nome: 'Atualizado em', largura: 17, tipo: 'instante', valor: (c) => c.alterado_em },
    { nome: 'Concluído em', largura: 17, tipo: 'instante', valor: (c) => c.concluido_em },
  ]
}

export function colunasMarketing(nomeDe: NomeDe): Coluna<RegistroMkt>[] {
  return [
    { nome: 'Título', largura: 45, valor: (r) => r.titulo },
    { nome: 'Status', largura: 15, valor: (r) => nome(STATUS_MKT, r.status) },
    { nome: 'Responsável', largura: 24, valor: (r) => nomeDe(r.responsavel_id) },
    { nome: 'Data de referência', largura: 18, tipo: 'data', valor: (r) => r.data_referencia },
    { nome: 'Descrição', largura: 60, valor: (r) => r.descricao },
    { nome: 'Criado em', largura: 17, tipo: 'instante', valor: (r) => r.criado_em },
    { nome: 'Atualizado em', largura: 17, tipo: 'instante', valor: (r) => r.alterado_em },
  ]
}

export const COLUNAS_PORTAL: Coluna<ItemPortal>[] = [
  { nome: 'Código', largura: 13, valor: (i) => i.codigo },
  { nome: 'Título', largura: 55, valor: (i) => i.titulo },
  { nome: 'Status', largura: 24, valor: (i) => i.status_nome },
  { nome: 'Responsável', largura: 24, valor: (i) => i.responsavel ?? 'Sem responsável' },
  { nome: 'Previsão', largura: 12, tipo: 'data', valor: (i) => i.previsao },
  { nome: 'Criado em', largura: 17, tipo: 'instante', valor: (i) => i.criado_em },
  { nome: 'Atualizado em', largura: 17, tipo: 'instante', valor: (i) => i.atualizado_em },
  { nome: 'Link', largura: 60, valor: (i) => i.url },
]

/** As linhas da lista de um número: todas são do mesmo tipo. */
export function abaDaLista(itens: ItemLista[], nomeDe: NomeDe): Aba {
  const cartoes = itens.flatMap((i) => (i.tipo === 'cartao' ? [i.registro] : []))
  if (cartoes.length) return montarAba('Registros', colunasCartao(nomeDe), cartoes)
  const mkt = itens.flatMap((i) => (i.tipo === 'marketing' ? [i.registro] : []))
  if (mkt.length) return montarAba('Registros', colunasMarketing(nomeDe), mkt)
  return montarAba('Registros', COLUNAS_PORTAL, itens.flatMap((i) => (i.tipo === 'tck' || i.tipo === 'dev' ? [i] : [])))
}

/** Os filtros do quadro em palavras, para a aba "Sobre". */
export function recorteDoQuadro(f: Filtros, nomeDe: NomeDe): string {
  const p: string[] = [f.arquivados ? 'Cartões arquivados' : 'Cartões não arquivados']
  if (f.q?.trim()) p.push(`título com “${f.q.trim()}”`)
  if (f.responsavel === 'nenhum') p.push('sem responsável')
  else if (f.responsavel) p.push(`${{ dono: 'responsável', apoio: 'apoio', qualquer: 'responsável ou apoio' }[f.papel ?? 'dono']}: ${nomeDe(f.responsavel)}`)
  if (f.status) p.push(`status: ${nome(STATUS, f.status)}`)
  if (f.vencidos) p.push('só vencidos')
  return p.join('; ')
}
export function recorteDoMarketing(status: string, q: string): string {
  const p = ['Registros de marketing']
  if (q.trim()) p.push(`título com “${q.trim()}”`)
  if (status) p.push(`status: ${nome(STATUS_MKT, status)}`)
  return p.join('; ')
}
export function recorteDaLista(d: { area: string; label: string; universe: string; periodo: { mes: string } | null }): string {
  return `${d.area} · ${d.label}${d.periodo ? ` · ${nomeMes(d.periodo.mes)}` : ''}. ${d.universe}.`
}

export type Arquivo = { nome: string; conteudo: Uint8Array<ArrayBuffer> }

/** A aba dos registros e a aba "Sobre", com o recorte, o total e a hora da leitura. */
export function montarArquivo(prefixo: string, aba: Aba, recorte: string, agora: Date): Arquivo {
  const iso = agora.toISOString()
  const quando = instanteBr(iso)
  const sobre = montarAba<[string, string]>('Sobre', [
    { nome: 'Item', largura: 22, valor: (l) => l[0] },
    { nome: 'Valor', largura: 90, valor: (l) => l[1] },
  ], [['Recorte', recorte], ['Registros', String(aba.linhas.length)], ['Lido em', `${quando} (horário de São Paulo)`]])
  const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(agora)
  return { nome: `central-${prefixo}-${dia}.xlsx`, conteudo: gerarXlsx([aba, sobre]) }
}
