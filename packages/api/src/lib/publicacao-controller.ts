/**
 * Publicação de controller no banco (`PUT /v1/apps/:slug/modules/:name/routes`).
 *
 * As rotas vivem no git (`src/apps/<slug>`); a publicação pelo banco é só para
 * ferramenta legada, fora de produção, com `ALLOW_DB_CONTROLLER_PUBLISH=1`.
 * Em produção (`NODE_ENV=production`) a flag ligada impede o boot
 * (`assertPublicacaoDeControllerDesligadaEmProducao`, antes do `listen`), e a
 * rota responde 410 mesmo que a conferência do boot seja contornada.
 */

const ligadaNaFlag = (env: NodeJS.ProcessEnv) => String(env.ALLOW_DB_CONTROLLER_PUBLISH ?? '').trim() === '1'
const emProducao = (env: NodeJS.ProcessEnv) => String(env.NODE_ENV ?? '').trim() === 'production'

/** A rota de publicação só atende fora de produção, com a flag em `1`. */
export function publicacaoDeControllerLigada(env: NodeJS.ProcessEnv = process.env): boolean {
  return ligadaNaFlag(env) && !emProducao(env)
}

/** Motivo da recusa do boot, ou `null` quando a configuração serve. */
export function motivoPublicacaoDeControllerEmProducao(env: NodeJS.ProcessEnv = process.env): string | null {
  if (emProducao(env) && ligadaNaFlag(env)) {
    return 'ALLOW_DB_CONTROLLER_PUBLISH=1 não é aceito em produção: as rotas vivem no git. Use ALLOW_DB_CONTROLLER_PUBLISH=0.'
  }
  return null
}

/** Confere no boot — falha cedo, antes de a API aceitar requisição. */
export function assertPublicacaoDeControllerDesligadaEmProducao(): void {
  const motivo = motivoPublicacaoDeControllerEmProducao()
  if (motivo) throw new Error(motivo)
}
