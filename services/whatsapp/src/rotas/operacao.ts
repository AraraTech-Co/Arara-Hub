/**
 * Operação do WhatsApp: diagnóstico, avisos, contas e equipe, métricas.
 * Cada grupo está no seu `operacao-*.ts`; aqui só a lista para o registro.
 */
import type { Rota } from '../nucleo/rota.js'
import { rotasDeAvisos } from './operacao-avisos.js'
import { rotasDeDiagnostico } from './operacao-diagnostico.js'
import { rotasDeEquipe } from './operacao-equipe.js'
import { rotasDeMetricas } from './operacao-metricas.js'

export const rotasDeOperacao: Rota[] = [...rotasDeDiagnostico, ...rotasDeAvisos, ...rotasDeEquipe, ...rotasDeMetricas]
