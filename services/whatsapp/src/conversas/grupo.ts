/**
 * Nome de grupo pela Avisa (432 e 485, 17/09/2026).
 *
 * As funções de varredura são idênticas nos dois handlers. `_nomeDoGrupoAvisa`
 * e `_buscarNomeEmSegundoPlano` têm duas cópias que só diferem em comentário
 * e em como recebem o model da conversa (432 passa `m`, 485 passa `Conv`).
 */
import { ClienteAvisa, corpoDaResposta } from '../avisa/cliente.js'
import { T } from '../db/esquema.js'
import type { Contexto } from '../nucleo/contexto.js'

type Obj = Record<string, any>

/** `_nomeDeObjeto`: o assunto do grupo num objeto da resposta, ou `null`. */
export function nomeDeObjeto(o: unknown): string | null {
  if (!o || typeof o !== 'object') return null
  const x = o as Obj
  if (x.GroupName && typeof x.GroupName === 'object' && x.GroupName.Name) return String(x.GroupName.Name)
  const v = x.Name || x.name || x.subject || x.Subject || x.GroupName || x.groupName || x.title || x.Topic
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

/** `_achaGrupoNaLista`: em largura, até 500 nós, o objeto cujo id é o do grupo e que tem nome. */
export function achaGrupoNaLista(d: unknown, jid: unknown): string | null {
  const alvo = String(jid || '').replace(/@.*$/, '').replace(/\D/g, '')
  const pilha: unknown[] = [d]
  let visto = 0
  while (pilha.length && visto < 500) {
    const x = pilha.shift() as Obj
    visto++
    if (!x || typeof x !== 'object') continue
    if (Array.isArray(x)) {
      for (const e of x) pilha.push(e)
      continue
    }
    const idDele = String(x.JID || x.jid || x.id || x.Id || x.groupId || x.GroupJID || '').replace(/@.*$/, '').replace(/\D/g, '')
    if (idDele && idDele === alvo) {
      const n = nomeDeObjeto(x)
      if (n) return n
    }
    for (const k in x) if (x[k] && typeof x[k] === 'object') pilha.push(x[k])
  }
  return null
}

/** `_nomeDoGrupoEmQualquerLugar`: o primeiro nome em largura (até 300 nós), pulando ramos de participante. */
export function nomeDoGrupoEmQualquerLugar(d: unknown): string | null {
  const pilha: unknown[] = [d]
  let visto = 0
  while (pilha.length && visto < 300) {
    const x = pilha.shift() as Obj
    visto++
    if (!x || typeof x !== 'object') continue
    if (Array.isArray(x)) {
      for (let i = 0; i < x.length && i < 50; i++) pilha.push(x[i])
      continue
    }
    const n = nomeDeObjeto(x)
    if (n) return n
    for (const k in x) {
      if (/particip|member|user|sender|owner/i.test(k)) continue
      if (x[k] && typeof x[k] === 'object') pilha.push(x[k])
    }
  }
  return null
}

/**
 * `_nomeDoGrupoAvisa`: pergunta à Avisa pelo token DA CONTA do grupo —
 * `/group/info` e, sem nome, `/group/list`. Qualquer falha vira `null`.
 */
export async function nomeDoGrupoAvisa(ctx: Pick<Contexto, 'plat' | 'rede'>, jid: unknown, contaId: unknown): Promise<string | null> {
  try {
    const avisa = await ClienteAvisa.daConta(ctx, contaId)
    if (!avisa) return null
    const d1 = corpoDaResposta(await avisa.grupoInfo(jid), 'nulo')
    const n1 = nomeDoGrupoEmQualquerLugar(d1) || achaGrupoNaLista(d1, jid)
    if (n1) return n1
    const d2 = corpoDaResposta(await avisa.grupoLista(), 'nulo')
    const n2 = achaGrupoNaLista(d2, jid)
    if (n2) return n2
  } catch {
    /* sem nome */
  }
  return null
}

/**
 * `_buscarNomeEmSegundoPlano`: achado o nome, grava `contact_name` se a
 * conversa ainda não tem nome nem nome manual. Grava SÓ o nome (sem
 * `updated_at`): o nome chegar não mexe na ordem da caixa de entrada.
 */
export async function buscarNomeEmSegundoPlano(ctx: Contexto, convId: string, jid: unknown, contaId: unknown): Promise<void> {
  try {
    const nome = await nomeDoGrupoAvisa(ctx, jid, contaId)
    if (!nome) return
    const atual = await T.conversas.porId(ctx.db, String(convId))
    if (!atual) return
    if (atual.contact_name || atual.contactName) return
    if (atual.nome_manual === true) return
    await T.conversas.atualizar(ctx.db, convId, { contact_name: nome })
  } catch {
    /* segundo plano: nunca derruba a lista */
  }
}

/**
 * `_podeTentarNome`: sem tentativa anterior, ou anterior a 17/09/2026 21h
 * (quando a busca mudou), ou há mais de 30 min.
 */
export function podeTentarNome(conv: Obj, agoraMs: number): boolean {
  const t = conv.nome_tentado_em || conv.nomeTentadoEm
  if (!t) return true
  if (String(t) < '2026-09-17T21:00:00') return true
  const ms = new Date(t).getTime()
  return !ms || agoraMs - ms > 30 * 60 * 1000
}
