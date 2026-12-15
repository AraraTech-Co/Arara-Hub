/** Todas as rotas do serviço. Rota repetida derruba a subida (`Registro.adicionar`). */
import { Registro } from '../nucleo/rota.js'
import { rotasDeCadastros } from './cadastros.js'

export function registroCompleto(): Registro {
  return new Registro().adicionar(...rotasDeCadastros)
}
