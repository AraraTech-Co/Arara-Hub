/** O que o worker faz com cada tipo de trabalho da fila. */
import type { Contexto } from '../nucleo/contexto.js'
import { processadorEntrada } from '../entrada/processar.js'

export type Processador = (ctx: Contexto, dados: unknown, meta: { id: string; particao: number; entrega: number }) => Promise<void>

export function processadores(): Record<string, Processador> {
  return { entrada: processadorEntrada }
}
