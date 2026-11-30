// Troca de responsável do chamado: regras únicas das telas que atribuem.

export const AVISO_SEM_HISTORICO = 'Responsável alterado, mas o histórico não foi gravado.'

/** O servidor salvou a troca, mas avisou que o registro no histórico falhou. */
export function historicoFalhou(resposta: unknown): boolean {
  return !!resposta && typeof resposta === 'object'
    && (resposta as { historico_gravado?: unknown }).historico_gravado === false
}

/** 409 = já há outro responsável: a pessoa confirma e o pedido volta com `force`. */
export function pedeConfirmacao(erro: unknown): boolean {
  return !!erro && typeof erro === 'object' && (erro as { status?: unknown }).status === 409
}

export interface Troca { ticketId: string; novoId: string | null; nomeAtual: string | null }

export type Desfecho =
  | { tipo: 'feito'; semHistorico: boolean }
  | { tipo: 'confirmar' }
  | { tipo: 'erro'; mensagem: string }

/** Pede a troca. Só a tentativa sem confirmação pode resultar em "confirmar". */
export async function tentarTroca(
  assign: (id: string, novoId: string | null, opts?: { force?: boolean }) => Promise<unknown>,
  troca: Troca,
  confirmado: boolean,
): Promise<Desfecho> {
  try {
    const r = await assign(troca.ticketId, troca.novoId, confirmado ? { force: true } : undefined)
    return { tipo: 'feito', semHistorico: historicoFalhou(r) }
  } catch (e) {
    if (!confirmado && pedeConfirmacao(e)) return { tipo: 'confirmar' }
    return { tipo: 'erro', mensagem: e instanceof Error && e.message ? e.message : 'Tente novamente.' }
  }
}

/** A pergunta do diálogo. Sem o nome (responsável fora da lista), não inventa um. */
export function perguntaDaTroca(nomeAtual: string | null | undefined): string {
  return `${nomeAtual || 'Outra pessoa'} já é o responsável. Trocar?`
}
