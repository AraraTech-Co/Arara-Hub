/** Todas as rotas do serviço. Rota repetida derruba a subida (`Registro.adicionar`). */
import { Registro } from '../nucleo/rota.js'
import { rotasDeCadastros } from './cadastros.js'
import { rotasDeAcoes } from './acoes.js'
import { rotasDaInbox, segundoPlanoDaInbox } from './inbox.js'
import { rotasDeManutencao } from './manutencao.js'
import { rotasDeOperacao } from './operacao.js'

export function registroCompleto(): Registro {
  return new Registro().adicionar(...rotasDeCadastros, ...rotasDaInbox, ...rotasDeOperacao, ...rotasDeManutencao, ...rotasDeAcoes)
}

/** Trabalho em segundo plano que as rotas disparam (nome de grupo, marcar lida): aguardado na saída. */
export async function esperarSegundoPlano(): Promise<void> {
  await segundoPlanoDaInbox.esperar()
}
