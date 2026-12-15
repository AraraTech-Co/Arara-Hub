/**
 * `_enfileirarPushFila` e `_gravarFilaEmLote` (só em 485): avisa a EQUIPE de
 * que uma conversa entrou na fila. São tabelas da plataforma (inscrições,
 * preferências e a fila de push), lidas e gravadas como lá, inclusive a
 * trava do teto de 500 da plataforma nas preferências (essa leitura continua
 * sendo da plataforma, então o teto continua existindo do lado dela).
 */
import type { Contexto } from '../nucleo/contexto.js'
import { agoraIso } from '../nucleo/contexto.js'

type Obj = Record<string, any>

/** Teto de destinatários de um aviso de FILA (`_TETO_FILA_PUSH`). */
export const TETO_FILA_PUSH = 20

export async function enfileirarPushFila(ctx: Pick<Contexto, 'plat' | 'relogio'>, titulo: unknown, corpo: unknown, url: unknown): Promise<void> {
  try {
    const Ins = ctx.plat.models.PushInscricao
    if (!Ins) return
    let inscricoes: Obj[] = []
    try {
      inscricoes = ((await Ins.findMany({})) || []) as Obj[]
    } catch {
      return
    }
    const vistos: Record<string, 1> = {}
    const destinatarios: string[] = []
    for (let i = 0; i < inscricoes.length && destinatarios.length < TETO_FILA_PUSH; i++) {
      const u = String((inscricoes[i] || {}).user_id || '')
      if (!u || vistos[u]) continue
      vistos[u] = 1
      destinatarios.push(u)
    }
    await gravarFilaEmLote(ctx, destinatarios, 'fila', titulo, corpo, url)
  } catch {
    /* o sino continua; push é extra */
  }
}

export async function gravarFilaEmLote(
  ctx: Pick<Contexto, 'plat' | 'relogio'>,
  userIds: string[],
  tipo: string,
  titulo: unknown,
  corpo: unknown,
  url: unknown,
): Promise<void> {
  try {
    const Fila = ctx.plat.models.PushNaFila
    if (!Fila || !userIds || !userIds.length) return
    const Pref = ctx.plat.models.PushPreferencia
    let querem = userIds
    if (Pref) {
      const TETO_LEITURA = 500
      let todas: Obj[] | null = null
      try {
        todas = ((await Pref.findMany({})) || []) as Obj[]
      } catch {
        todas = null
      }
      if (todas && todas.length < TETO_LEITURA) {
        const porPessoa: Record<string, Obj> = {}
        for (const linha of todas) {
          const dono = String((linha || {}).user_id || '')
          if (dono && porPessoa[dono] === undefined) porPessoa[dono] = linha
        }
        querem = []
        for (const u of userIds) {
          const linha = porPessoa[String(u)]
          if (linha && linha[tipo] === false) continue
          querem.push(u)
        }
      } else {
        // Índice inservível (falhou ou veio no teto): pergunta por pessoa.
        const umPorUm = await Promise.all(userIds.map(async (u) => {
          try {
            const minhas = ((await Pref.findMany({ user_id: String(u) })) || []) as Obj[]
            const pref = minhas[0] || null
            return pref && pref[tipo] === false ? null : u
          } catch {
            return u
          }
        }))
        querem = umPorUm.filter((x): x is string => !!x)
      }
    }
    if (!querem.length) return
    const agora = agoraIso(ctx)
    await Promise.allSettled(querem.map((u) => Fila.create({
      id: 'pfila_' + ctx.relogio.agora().toString(36) + Math.random().toString(36).slice(2, 8),
      user_id: String(u),
      titulo: String(titulo || 'Portal de Suporte').slice(0, 120),
      corpo: String(corpo || '').slice(0, 300),
      url: String(url || '/inbox'),
      tipo: String(tipo),
      status: 'pendente',
      created_at: agora,
    })))
  } catch {
    /* o sino continua; push é extra */
  }
}
