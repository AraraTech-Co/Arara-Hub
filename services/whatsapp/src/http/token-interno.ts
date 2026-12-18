import { createHash, timingSafeEqual } from 'node:crypto'

/** Compara em tempo constante, sem vazar o tamanho (compara os hashes). */
export function tokenConfere(recebido: unknown, esperado: string): boolean {
  if (typeof recebido !== 'string' || !recebido || !esperado) return false
  const a = createHash('sha256').update(recebido).digest()
  const b = createHash('sha256').update(esperado).digest()
  return timingSafeEqual(a, b)
}

export const CABECALHO_TOKEN = 'x-wa-token'
