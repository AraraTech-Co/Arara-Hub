// Onda 2 · M3: vínculos do cartão. Mesmas regras do POST/PATCH /cartoes; o servidor confere de novo.
// A Central só guarda e abre o endereço: não lê nem grava na origem.

import { ehDocDaCentral } from './documentos.ts'
import { idDoLink } from './origens.ts'

export type TipoVinculo = 'tck' | 'dev' | 'projeto' | 'documento' | 'crm' | 'horas' | 'externo'
export type Vinculo = { id: string; tipo: TipoVinculo; codigo: string | null; url: string | null; principal: boolean }
export type LinhaVinculo = { id: string; tipo: string; codigo: string; url: string; principal: boolean }

export const VINCULOS_MAX = 20
export const TIPOS_VINCULO: { id: TipoVinculo; nome: string }[] = [
  { id: 'tck', nome: 'Chamado (TCK)' },
  { id: 'dev', nome: 'Kanban Dev' },
  { id: 'projeto', nome: 'Projeto' },
  { id: 'documento', nome: 'Documento' },
  { id: 'crm', nome: 'CRM' },
  { id: 'horas', nome: 'Horas' },
  { id: 'externo', nome: 'Externo' },
]
/** Vínculo do Kanban Dev sem o link do cartão: abre o quadro, e a pessoa busca pelo código. */
export const URL_KANBAN_DEV = 'https://suporte.arara-tech.com/admin/kanban-dev'

const nomeTipo = (t: string) => TIPOS_VINCULO.find((x) => x.id === t)?.nome ?? t

/** O formulário guarda os vínculos como texto, para comparar com o cartão salvo. */
export function paraTexto(l: LinhaVinculo[]): string {
  return JSON.stringify(l.map((v) => ({ id: v.id, tipo: v.tipo, codigo: v.codigo, url: v.url, principal: v.principal })))
}
export function doServidor(l: Vinculo[] | undefined): string {
  return paraTexto((l ?? []).map((v) => ({ ...v, codigo: v.codigo ?? '', url: v.url ?? '' })))
}
export const linhas = (texto: string): LinhaVinculo[] => (texto ? (JSON.parse(texto) as LinhaVinculo[]) : [])

const emBranco = (v: LinhaVinculo) => !v.codigo.trim() && !v.url.trim()

/** Lista para a API: linha em branco fica de fora. */
export function paraApi(texto: string) {
  return linhas(texto)
    .filter((v) => !emBranco(v))
    .map((v) => ({ ...(v.id ? { id: v.id } : {}), tipo: v.tipo, codigo: v.codigo.trim() || null, url: v.url.trim() || null, principal: v.principal }))
}

export function acrescentar(texto: string): string {
  const l = linhas(texto)
  if (l.length >= VINCULOS_MAX) return texto
  return paraTexto([...l, { id: '', tipo: 'tck', codigo: '', url: '', principal: l.length === 0 }])
}
export function alterar(texto: string, i: number, campos: Partial<Pick<LinhaVinculo, 'tipo' | 'codigo' | 'url'>>): string {
  return paraTexto(linhas(texto).map((v, j) => (j === i ? { ...v, ...campos } : v)))
}
export function tornarPrincipal(texto: string, i: number): string {
  return paraTexto(linhas(texto).map((v, j) => ({ ...v, principal: j === i })))
}
/** Tirar o principal passa o posto para o primeiro que sobrar. */
export function remover(texto: string, i: number): string {
  const l = linhas(texto).filter((_, j) => j !== i)
  return paraTexto(l.some((v) => v.principal) ? l : l.map((v, j) => ({ ...v, principal: j === 0 })))
}

/** Endereço que pode virar link na tela: só https, sem usuário e senha. */
export function urlSegura(u: string | null | undefined): string | null {
  if (!u) return null
  try {
    const x = new URL(u.trim())
    return x.protocol === 'https:' && x.hostname && !x.username && !x.password ? x.href : null
  } catch {
    return null
  }
}

/** O botão de abrir. Kanban Dev diz "Buscar" enquanto o vínculo não tiver o link direto do cartão. */
export function abrir(v: { tipo: string; url: string | null }): { href: string; texto: string } | null {
  if (v.tipo === 'dev' && !idDoLink(v.url ?? '')) return { href: urlSegura(v.url) ?? URL_KANBAN_DEV, texto: 'Buscar no Kanban Dev' }
  const href = urlSegura(v.url)
  return href ? { href, texto: 'Abrir origem' } : null
}

/** Histórico: "Chamado (TCK) TCK-12 (principal), Externo exemplo.com". */
export function resumo(v: unknown): string {
  if (!Array.isArray(v) || !v.length) return '—'
  return (v as Vinculo[])
    .map((x) => {
      // Documento da Central: o histórico não mostra o id (o título depende de quem vê).
      if (ehDocDaCentral({ tipo: x.tipo, codigo: x.codigo ?? '', url: x.url ?? '' })) return `Documento da Central${x.principal ? ' (principal)' : ''}`
      const alvo = x.codigo || (urlSegura(x.url) ? new URL(x.url as string).hostname : '')
      return `${nomeTipo(x.tipo)}${alvo ? ` ${alvo}` : ''}${x.principal ? ' (principal)' : ''}`
    })
    .join(', ')
}
