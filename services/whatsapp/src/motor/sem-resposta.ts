/**
 * A tarefa "sem resposta" (o `__tarefa: 'sem-resposta'` de 485): a cada
 * minuto, segue a saída `timeout` das conversas paradas num card que espera
 * resposta e cujo prazo venceu.
 *
 * Lá ela era um desvio dentro do webhook, protegido por `ctx.agendadorInterno`
 * comparado com o token do processo; chamada de fora caía no caminho normal
 * (sem `phone`: 400). Aqui ela não passa por rota nenhuma: o agendador do
 * serviço chama `executar` direto. A rota de entrada não tem mais esse desvio,
 * e chamada de fora continua recebendo o mesmo 400.
 *
 * Mudança nº 3: lá a leitura das abertas era uma só (até 500); aqui, todas.
 */
import type { Tarefa } from '../agendador/agendador.js'
import { T } from '../db/esquema.js'
import { ok, type Contexto, type Resposta } from '../nucleo/contexto.js'
import { triagem, type Dormir } from './triagem.js'

type Obj = Record<string, any>

export async function rodarSemResposta(ctx: Contexto, dormir?: Dormir): Promise<Resposta> {
  const agoraMs = ctx.relogio.agora()
  let abertas: Obj[] = []
  try {
    abertas = await T.conversas.buscar(ctx.db, { status: 'open' })
  } catch {
    abertas = []
  }
  const seguidas: Obj[] = []
  let erros = 0
  for (const c of abertas) {
    // Sem dono, parada num card e com a espera carimbada; o prazo, o motor confere.
    if (c.assigned_to_id || c.assignedToId) continue
    if (!c.menu_node) continue
    if (!c.fluxo_esperando_desde) continue
    if (isNaN(new Date(String(c.fluxo_esperando_desde)).getTime())) continue
    let r
    try {
      r = await triagem(ctx, c, '', { seguirPorta: 'timeout', agoraMs, dormir })
    } catch {
      erros++
      continue
    }
    if (r && r.seguiu) seguidas.push({ conversa: c.id, de: r.de, para: r.para })
  }
  return ok({ tarefa: 'sem-resposta', seguidas: seguidas.length, detalhe: seguidas, erros })
}

export const tarefaSemResposta: Tarefa = {
  nome: 'sem-resposta',
  intervaloMs: 60_000,
  executar: (ctx) => rodarSemResposta(ctx),
}
