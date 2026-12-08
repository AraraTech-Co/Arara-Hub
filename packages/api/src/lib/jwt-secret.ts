/**
 * Segredo que assina e confere os JWT da plataforma.
 *
 * É obrigatório em todo ambiente: não há valor padrão. A API confere no boot
 * (`assertJwtSecretConfigured`, antes do `listen`) e não sobe sem um segredo
 * forte; quem assina ou confere token lê pelo mesmo `jwtSecret`, que lança em
 * vez de cair num valor conhecido.
 *
 * Gerar: openssl rand -base64 48
 */

export const JWT_SECRET_MIN_CHARS = 32

/** Devolve o motivo da recusa, ou `null` quando o segredo serve. Nunca devolve o valor. */
export function motivoJwtSecretInvalido(raw: string | undefined): string | null {
  if (raw === undefined || raw.trim() === '') {
    return 'JWT_SECRET é obrigatório. Gere com: openssl rand -base64 48'
  }
  const v = raw.trim()
  // Os valores de exemplo dos .env.example são longos: o mínimo de tamanho não os pega.
  const minusculo = v.toLowerCase()
  if (minusculo.startsWith('change-me') || minusculo.startsWith('replace-with')) {
    return 'JWT_SECRET está com um valor de exemplo. Gere um novo com: openssl rand -base64 48'
  }
  if (v.length < JWT_SECRET_MIN_CHARS) {
    return `JWT_SECRET precisa de pelo menos ${JWT_SECRET_MIN_CHARS} caracteres (tem ${v.length}). Gere com: openssl rand -base64 48`
  }
  return null
}

/** O segredo em bytes, conferido a cada leitura. Lança se não servir. */
export function jwtSecret(): Uint8Array {
  const raw = process.env.JWT_SECRET
  const motivo = motivoJwtSecretInvalido(raw)
  if (motivo) throw new Error(motivo)
  return new TextEncoder().encode(raw as string)
}

/** Confere no boot — falha cedo, antes de a API aceitar requisição. */
export function assertJwtSecretConfigured(): void {
  jwtSecret()
}
