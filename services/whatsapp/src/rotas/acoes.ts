/**
 * As AÇÕES sobre conversas e mensagens (459, 464, 465, 466, 467, 468, 469,
 * 470, 471, 472, 429, 490c, 490i, 490l, 490n conversa nova, 490y).
 * Cada grupo mora no seu arquivo; aqui só se juntam para o registro.
 */
import type { Rota } from '../nucleo/rota.js'
import { rotasDeChamado } from './acoes-chamado.js'
import { rotasDeAcoesNaConversa } from './acoes-conversa.js'
import { rotasDeAcoesDeEnvio } from './acoes-envio.js'

export const rotasDeAcoes: Rota[] = [...rotasDeAcoesNaConversa, ...rotasDeAcoesDeEnvio, ...rotasDeChamado]
