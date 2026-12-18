/** As tarefas do agendador do serviço. */
import type { Tarefa } from './agendador.js'
import { tarefaArquivar, tarefaVarrerPlantao } from '../rotas/manutencao.js'
import { tarefaSemResposta } from '../motor/sem-resposta.js'

export function tarefasDoAgendador(): Tarefa[] {
  return [tarefaVarrerPlantao, tarefaSemResposta, tarefaArquivar]
}
