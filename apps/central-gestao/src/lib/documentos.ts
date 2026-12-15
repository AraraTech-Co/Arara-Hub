// Onda 4 · fatia 3: documentos da Central. Mesmas regras do servidor, que confere de novo.
// O cartão cita um documento pelo id (vínculo "documento" sem link); título e link vêm de GET /documentos?ids=,
// que só devolve o que a pessoa pode ver.

export type TipoDoc = 'contrato' | 'prd' | 'relatorio' | 'parceiro' | 'outro'
export type Visibilidade = 'equipe' | 'restrito'
export type VersaoDoc = { id: string; nome: string; url: string | null; autor_id: string | null; em: string | null }
export type Documento = {
  id: string
  titulo: string
  tipo: TipoDoc
  dono_id: string | null
  visibilidade: Visibilidade
  vigente: VersaoDoc | null
  total_versoes: number
  /** Só no documento aberto: da mais nova para a mais antiga. */
  versoes?: VersaoDoc[]
  criado_por: string
  criado_em: string
  alterado_por: string
  alterado_em: string
  versao: number
}
export type CartaoQueCita = { id: string; titulo: string; status: string; arquivado: boolean }

export const TIPOS_DOC: { id: TipoDoc; nome: string }[] = [
  { id: 'contrato', nome: 'Contrato' },
  { id: 'prd', nome: 'PRD' },
  { id: 'relatorio', nome: 'Relatório' },
  { id: 'parceiro', nome: 'Parceiro' },
  { id: 'outro', nome: 'Outro' },
]
export const VISIBILIDADES: { id: Visibilidade; nome: string; texto: string }[] = [
  { id: 'equipe', nome: 'Equipe', texto: 'Todo mundo da Central vê.' },
  { id: 'restrito', nome: 'Restrito', texto: 'Só o dono e os admins veem. Não aparece em busca nem em cartão para os outros.' },
]
export const VERSOES_MAX = 50
export const nomeTipoDoc = (t: string) => TIPOS_DOC.find((x) => x.id === t)?.nome ?? t

const ID_DOC = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

type Linha = { tipo: string; codigo: string; url: string }

/** Vínculo que aponta um documento da Central: tipo documento, código = id, sem link. */
export function ehDocDaCentral(v: Linha): boolean {
  return v.tipo === 'documento' && ID_DOC.test(v.codigo.trim()) && !v.url.trim()
}

/** Ids a consultar, sem repetir, até 20 (o teto de vínculos do cartão). */
export function idsDosVinculos(l: Linha[]): string[] {
  return [...new Set(l.filter(ehDocDaCentral).map((v) => v.codigo.trim()))].slice(0, 20)
}

/** O que o cartão já leu: o documento, ou `oculto` quando a pessoa não pode ver. */
export type Lidos = Record<string, Documento | 'oculto'>

/** Ids que ainda não foram lidos. */
export const faltaLer = (ids: string[], lidos: Lidos) => ids.filter((id) => !(id in lidos))

/** A resposta só traz o que a pessoa vê: pedido e ausente = sem acesso. */
export function registrarLidos(lidos: Lidos, pedidos: string[], itens: Documento[]): Lidos {
  const novo: Lidos = { ...lidos }
  for (const id of pedidos) novo[id] = itens.find((d) => d.id === id) ?? 'oculto'
  return novo
}

/** O que a linha do vínculo mostra. Sem acesso, a linha some da tela, mas fica no cartão ao salvar. */
export type EstadoDoc = { doc: Documento } | { oculto: true } | { aviso: string }
export function estadoDoDoc(id: string, lidos: Lidos, falhou: boolean): EstadoDoc {
  const d = lidos[id]
  if (d === 'oculto') return { oculto: true }
  if (d) return { doc: d }
  return { aviso: falhou ? 'Não foi possível ler o documento agora.' : 'Carregando o documento…' }
}

/** Número de cada linha na tela, contando só as visíveis; a oculta fica com 0. */
export function numerarVisiveis(ocultas: boolean[]): number[] {
  let k = 0
  return ocultas.map((o) => (o ? 0 : ++k))
}

/** Confere a versão antes de mandar, com as mensagens do servidor (que confere de novo). */
export function conferirVersao(nome: string, url: string): string | null {
  const n = nome.trim()
  if (!n) return 'Informe o nome da versão.'
  if (n.length > 120) return 'Nome da versão passa de 120 caracteres.'
  const u = url.trim()
  if (!u) return 'Informe o link da versão.'
  if (/\s/.test(u)) return 'O link não pode ter espaço.'
  let x: URL
  try {
    x = new URL(u)
  } catch {
    return 'O link não é um endereço válido.'
  }
  if (x.protocol !== 'https:' || !x.hostname) return 'O link deve ser um endereço https://.'
  if (x.username || x.password) return 'O link não pode ter usuário ou senha no endereço.'
  return null
}

/** Visibilidade: só o dono ou um admin muda. */
export const podeMudarQuemVe = (d: Pick<Documento, 'dono_id'>, eu: { id: string; role: string }) => d.dono_id === eu.id || eu.role === 'admin'
