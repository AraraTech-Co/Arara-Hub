/** As tarefas do agendador do serviço. */
import type { Tarefa } from './agendador.js'
import { tarefaArquivar, tarefaVarrerPlantao } from '../rotas/manutencao.js'

export function tarefasDoAgendador(): Tarefa[] {
  return [tarefaVarrerPlantao, tarefaArquivar]
}
