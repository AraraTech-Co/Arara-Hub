// =============================================================================
// Servidores de teste usados no Kanban Dev.
//
// O card grava o slug em `Ticket.environment`. Um servidor fica ocupado enquanto
// algum card Dev estiver em `pronto_para_teste` ou `em_testes` com esse valor.
// =============================================================================

export const SERVIDORES_TESTE = [
  'sgc-hefler',
  'sgc-cris',
  'sgc-mayne',
  'sgc-will',
  'sgc-eron',
] as const

export type ServidorTeste = (typeof SERVIDORES_TESTE)[number]

/** Status em que o servidor do card continua reservado. */
export const STATUS_TRAVAM_TESTE = ['pronto_para_teste', 'em_testes'] as const

export function ehServidorTeste(id: string | null | undefined): id is ServidorTeste {
  return Boolean(id) && (SERVIDORES_TESTE as readonly string[]).includes(String(id))
}

/** Label legível (slug → Title Case com espaços). */
export function labelServidorTeste(id: string): string {
  return String(id)
    .split('-')
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ')
}

/**
 * A troca mudou alguma coisa?
 *
 * A rota responde `mudou: false` quando o valor escolhido é igual ao gravado —
 * ela se recusa a regravar. A tela usa isto para não recarregar o quadro sem
 * motivo.
 */
export function trocaMudouAlgo(resposta: unknown): boolean {
  if (!resposta || typeof resposta !== 'object') return true
  const m = (resposta as { mudou?: unknown }).mudou
  return m !== false
}

export function travaTeste(status: string | null | undefined): boolean {
  return (STATUS_TRAVAM_TESTE as readonly string[]).includes(String(status || ''))
}
