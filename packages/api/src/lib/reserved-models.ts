/** Prefixo de model de uso interno da plataforma: fora de `ctx.models` e das rotas de models. */
export const PREFIXO_RESERVADO = '_nucleo_'

/** Vale para o nome puro e para o prefixado pelo slug de qualquer app (`{slug}-_nucleo_…`). */
export function nomeDeModelReservado(nome: unknown): boolean {
  return (
    typeof nome === 'string' &&
    (nome.startsWith(PREFIXO_RESERVADO) || nome.includes(`-${PREFIXO_RESERVADO}`))
  )
}
