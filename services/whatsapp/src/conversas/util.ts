/** Auxiliares pequenos que os handlers do WhatsApp repetiam igual. */

type Obj = Record<string, unknown>

/** `pick` (idêntico nos 43 handlers): só as chaves que não são `undefined`. */
export function pick(obj: Obj | null | undefined, keys: string[]): Obj {
  const out: Obj = {}
  if (!obj) return out
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k]
  return out
}

/** `indexById` (idêntico nos 43): mapa por `r.id`; o último com o mesmo id vence. */
export function indexarPorId<T extends { id?: unknown }>(rows: T[] | null | undefined): Record<string, T> {
  const map: Record<string, T> = {}
  for (const r of rows || []) map[String(r.id)] = r
  return map
}

/**
 * `_juntarPorRecencia` (433, 459): une duas leituras sem repetir id. Se uma
 * está vazia, devolve a outra COMO VEIO (sem reordenar); com as duas, ordena
 * pela data de criação, mais nova primeiro (sort estável: empate mantém a
 * ordem de `a` e depois `b`).
 */
export function juntarPorRecencia<T extends { id?: unknown; createdAt?: unknown }>(a: T[] | null | undefined, b: T[] | null | undefined): T[] {
  if (!b || !b.length) return a || []
  if (!a || !a.length) return b
  const vistos = new Set<unknown>()
  const out: T[] = []
  for (const x of a.concat(b)) {
    if (vistos.has(x.id)) continue
    vistos.add(x.id)
    out.push(x)
  }
  out.sort((x, y) => +new Date(y.createdAt as string) - +new Date(x.createdAt as string))
  return out
}

/**
 * `_normPrioridade` (459): chave gravada (very_low | low | medium | high |
 * urgent) a partir da chave ou do apelido em português; fora da lista, `null`
 * (a rota responde 400 com `MSG_PRIORIDADE`).
 */
export function normPrioridade(v: unknown): string | null {
  const t = String(v == null ? '' : v)
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[\s-]+/g, '_')
  const MAPA: Record<string, string> = {
    very_low: 'very_low', muito_baixa: 'very_low',
    low: 'low', baixa: 'low',
    medium: 'medium', media: 'medium',
    high: 'high', alta: 'high',
    urgent: 'urgent', urgente: 'urgent', critica: 'urgent', critical: 'urgent', muito_alta: 'urgent',
  }
  return Object.prototype.hasOwnProperty.call(MAPA, t) ? MAPA[t] : null
}

export const MSG_PRIORIDADE = 'Prioridade inválida. Use: muito baixa, baixa, média, alta ou muito alta.'
