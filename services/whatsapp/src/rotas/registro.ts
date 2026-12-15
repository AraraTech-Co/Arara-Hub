/** Todas as rotas do serviço. Rota repetida derruba a subida (`Registro.adicionar`). */
import { Registro } from '../nucleo/rota.js'
import { rotasDeCadastros } from './cadastros.js'
import { rotasDaInbox, segundoPlanoDaInbox } from './inbox.js'

export function registroCompleto(): Registro {
  return new Registro().adicionar(...rotasDeCadastros, ...rotasDaInbox)
}

/** Trabalho em segundo plano que as rotas disparam (nome de grupo, marcar lida): aguardado na saída. */
export async function esperarSegundoPlano(): Promise<void> {
  await segundoPlanoDaInbox.esperar()
}
