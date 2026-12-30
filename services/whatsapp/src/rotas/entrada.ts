/**
 * POST /whatsapp/inbound (485): o webhook da Avisa.
 *
 * Guardas: NENHUMA, como lá (o segredo da rota a API confere na borda). O que
 * o handler conferia por dentro continua aqui, antes de qualquer gravação:
 * `avisa_webhook_secret` (na URL ou no corpo) e o `?k=` por conta — os dois
 * respondem 403 "Token do webhook inválido".
 *
 * Mudança intencional nº 2: a rota responde ANTES de processar. Ela só
 * entende o payload (`entrada/traduzir.ts`), calcula a chave da conversa e a
 * id da Avisa, e enfileira; o worker roda `processarEntrada`.
 *
 * O que a resposta continua sendo igual: as recusas (403), os "ignorado"
 * (broadcast, grupo desligado, sem texto), `{ reacao: true }` e o 400 "phone
 * required" — tudo isso o antigo decidia sem gravar e sai idêntico. O que
 * mudou: a resposta de uma mensagem aceita. Lá era 201 (conversa nova) ou 200
 * com a conversa e a identificação do cliente, que só existem DEPOIS de
 * processar; aqui é 200 `{ success: true, data: { enfileirada: true } }`
 * (repetida: `{ enfileirada: false, repetida: true }`, mudança nº 1). A Avisa
 * só olha o código de status; nenhum outro chamador lia esse corpo.
 *
 * O desvio `__tarefa: 'sem-resposta'` saiu da rota: o agendador do serviço
 * chama `tarefaSemResposta` direto. Quem mandar esse corpo de fora recebe o
 * mesmo de antes (sem `phone`: 400).
 *
 * Sem `ctx.fila` (o papel não tem fila), processa na hora e devolve a
 * resposta antiga — é o mesmo código do worker.
 */
import { processarEntrada, type DadosEntrada } from '../entrada/processar.js'
import { traduzir } from '../entrada/traduzir.js'
import { agoraIso, ok, resposta } from '../nucleo/contexto.js'
import type { Rota } from '../nucleo/rota.js'
import { NENHUMA } from './_comum.js'

export const rotasDaEntrada: Rota[] = [
  {
    metodo: 'POST', caminho: '/whatsapp/inbound', marca: '485 whatsapp POST /whatsapp/inbound (',
    guardas: NENHUMA,
    async executar(ctx) {
      const d = await traduzir(ctx)
      if (d.tipo === 'responder') return resposta(d.status, d.body)
      const recebidoEm = agoraIso(ctx)
      const dados: DadosEntrada = d.tipo === 'reacao'
        ? { tipo: 'reacao', conta: d.conta, alvoId: d.alvoId, emoji: d.emoji, quemReagiu: d.quemReagiu, recebidoEm }
        : { tipo: 'mensagem', conta: d.conta, corpo: d.corpo, midia: d.midia, recebidoEm }
      if (!ctx.fila) {
        const r = await processarEntrada(ctx, dados)
        return d.tipo === 'reacao' ? ok({ reacao: true }) : r
      }
      // A id da Avisa por conta: a mesma mensagem pode chegar às duas pontas
      // quando duas contas nossas conversam entre si.
      const idUnico = d.idAvisa ? d.conta + '|' + d.idAvisa : undefined
      const situacao = await ctx.fila.enfileirar({ tipo: 'entrada', conversa: d.chave, dados, recebidoEm }, idUnico)
      if (d.tipo === 'reacao') return ok({ reacao: true })
      return ok(situacao === 'repetida' ? { enfileirada: false, repetida: true } : { enfileirada: true })
    },
  },
]
