/**
 * Página "Chamados arquivados" (/admin/tickets/arquivados).
 *
 * O Kanban de Suporte mostra só os 50 fechados mais recentes. Esta página lista
 * TODOS os fechados do quadro de Suporte, com busca, e marca os 50 que ainda
 * aparecem no quadro. Só lê.
 *
 * A leitura vai em lotes (`limit`/`offset`, mais novos primeiro) até um lote vir
 * incompleto, para não parar no teto de 500 da plataforma. Pede `quadro=todos`
 * para o servidor não filtrar o lote — senão um lote curto pareceria o fim — e
 * separa o Suporte aqui.
 */

export const LOTE = 200
export const MAX_LOTES = 50
export const NO_QUADRO = 50

export type Fechado = {
  id: string
  ticket_number?: string | null
  title?: string | null
  company_name?: string | null
  contact_email?: string | null
  quadro?: string | null
  status?: string | null
  updated_at?: string | null
  updatedAt?: string | null
  resolved_at?: string | null
}

export function urlDoLote(offset: number): string {
  return `/api/tickets?status=fechado&quadro=todos&limit=${LOTE}&offset=${offset}`
}

/** Lê todos os fechados do quadro de Suporte, lote a lote. Lança se passar de MAX_LOTES. */
export async function lerFechados(get: (url: string) => Promise<{ data?: unknown }>): Promise<Fechado[]> {
  const vistos = new Set<string>()
  const todos: Fechado[] = []
  for (let n = 0; n < MAX_LOTES; n++) {
    const r = await get(urlDoLote(n * LOTE))
    const lote = Array.isArray(r && r.data) ? (r.data as Fechado[]) : []
    for (const t of lote) {
      if (!t || !t.id || vistos.has(String(t.id))) continue
      vistos.add(String(t.id))
      if (String(t.quadro || 'suporte') !== 'suporte') continue
      todos.push(t)
    }
    if (lote.length < LOTE) return todos
  }
  throw new Error('Leitura dos fechados passou do limite de lotes')
}

function quando(t: Fechado): string {
  return String(t.updated_at || t.updatedAt || '')
}

/** Mais recente primeiro — a mesma ordem que o quadro usa para escolher os 50. */
export function ordenar(lista: Fechado[]): Fechado[] {
  return lista.slice().sort((a, b) => (quando(b) < quando(a) ? -1 : quando(b) > quando(a) ? 1 : 0))
}

/** Ids dos fechados que o quadro ainda mostra (os 50 primeiros da lista ordenada). */
export function idsNoQuadro(ordenada: Fechado[]): Set<string> {
  return new Set(ordenada.slice(0, NO_QUADRO).map((t) => String(t.id)))
}

function normalizar(s: unknown): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

/** Busca por número, título, empresa ou e-mail; sem acento e sem maiúscula. */
export function filtrar(lista: Fechado[], termo: string): Fechado[] {
  const q = normalizar(termo).trim()
  if (!q) return lista
  return lista.filter((t) =>
    [t.ticket_number, t.title, t.company_name, t.contact_email].some((c) => normalizar(c).includes(q)),
  )
}

export function linkDoChamado(id: string): string {
  return `/admin/tickets/view/?id=${encodeURIComponent(id)}`
}
