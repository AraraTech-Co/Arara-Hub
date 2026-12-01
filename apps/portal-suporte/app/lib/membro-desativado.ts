// O que a tela diz depois de desativar um membro.

export interface ResultadoDaDesativacao {
  chamados_liberados?: number
  /** Chamados que o servidor não conseguiu soltar. */
  chamados_nao_liberados?: number
  /** A leitura dos chamados parou no meio: pode haver mais com a pessoa. */
  liberacao_incompleta?: boolean
}

const contar = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

export function avisoDaDesativacao(r: ResultadoDaDesativacao | null | undefined): { texto: string; alerta: boolean } {
  const n = r?.chamados_liberados ?? 0
  const presos = r?.chamados_nao_liberados ?? 0
  const alerta = presos > 0 || r?.liberacao_incompleta === true
  const partes: string[] = []
  if (n) partes.push(`${contar(n, 'chamado voltou', 'chamados voltaram')} para a fila sem responsável.`)
  if (presos) partes.push(`${contar(presos, 'chamado continua', 'chamados continuam')} com essa pessoa.`)
  if (r?.liberacao_incompleta) partes.push('A liberação parou no meio: confira os chamados dessa pessoa.')
  if (!partes.length) partes.push('Não havia chamado atribuído a essa pessoa.')
  return { texto: partes.join(' '), alerta }
}
