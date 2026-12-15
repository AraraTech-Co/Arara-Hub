/**
 * `_enfileirarPush` (468 e 485, idênticos): põe um push na fila da plataforma
 * para quem tem inscrição e não desligou aquele tipo. Push é extra: qualquer
 * falha é engolida e o sino continua funcionando.
 */
import type { Contexto } from '../nucleo/contexto.js'
import { agoraIso } from '../nucleo/contexto.js'

type Obj = Record<string, any>

export async function enfileirarPush(
  ctx: Pick<Contexto, 'plat' | 'relogio'>,
  userId: unknown,
  tipo: string,
  titulo: unknown,
  corpo: unknown,
  url: unknown,
): Promise<void> {
  try {
    const Fila = ctx.plat.models.PushNaFila
    const Ins = ctx.plat.models.PushInscricao
    if (!Fila || !Ins || !userId) return

    let inscricoes: Obj[] = []
    try {
      inscricoes = ((await Ins.findMany({ user_id: String(userId) })) || []) as Obj[]
    } catch {
      inscricoes = []
    }
    if (!inscricoes.length) return

    const Pref = ctx.plat.models.PushPreferencia
    if (Pref) {
      let pref: Obj | null = null
      try {
        const minhas = ((await Pref.findMany({ user_id: String(userId) })) || []) as Obj[]
        pref = minhas[0] || null
      } catch {
        /* sem preferência: padrão ligado */
      }
      // Sem linha gravada, o padrão é ligado: quem se inscreveu quer receber.
      if (pref && pref[tipo] === false) return
    }

    const agora = agoraIso(ctx)
    await Fila.create({
      id: 'pfila_' + ctx.relogio.agora().toString(36) + Math.random().toString(36).slice(2, 8),
      user_id: String(userId),
      titulo: String(titulo || 'Portal de Suporte').slice(0, 120),
      corpo: String(corpo || '').slice(0, 300),
      url: String(url || '/inbox'),
      tipo: String(tipo),
      status: 'pendente',
      created_at: agora,
    })
  } catch {
    /* o sino continua funcionando; push é extra */
  }
}
