/**
 * Conferência das senhas do seed (`prisma/seed.ts`).
 *
 * O seed só cria usuário com senha vinda do ambiente, forte (12+ caracteres, o
 * que já recusa as senhas comuns) e que não seja a de exemplo do `.env.example`. Em produção (`NODE_ENV=production`) ele só roda
 * com `SEED_ALLOW_PRODUCTION=1`. Tudo é conferido antes de abrir o banco.
 * As mensagens dizem o nome da variável, nunca o valor.
 */

/** As senhas comuns (password123, admin123, 123456…) têm menos que isto. */
export const SENHA_DE_SEED_MIN_CHARS = 12

/** Motivo da recusa da senha `nome`, ou `null` quando ela serve. */
export function motivoSenhaDeSeedFraca(nome: string, valor: string | undefined): string | null {
  if (valor === undefined || valor.trim() === '') {
    return `${nome} é obrigatória para o seed. Gere com: openssl rand -base64 18`
  }
  const v = valor.trim()
  const minusculo = v.toLowerCase()
  if (minusculo.startsWith('change-me') || minusculo.startsWith('replace-with')) {
    return `${nome} está com o valor de exemplo do .env.example. Gere outro com: openssl rand -base64 18`
  }
  if (v.length < SENHA_DE_SEED_MIN_CHARS) {
    return `${nome} precisa de pelo menos ${SENHA_DE_SEED_MIN_CHARS} caracteres (tem ${v.length}).`
  }
  return null
}

/** Motivo da recusa do seed em produção, ou `null`. */
export function motivoSeedEmProducao(env: NodeJS.ProcessEnv = process.env): string | null {
  const producao = String(env.NODE_ENV ?? '').trim() === 'production'
  const liberado = String(env.SEED_ALLOW_PRODUCTION ?? '').trim() === '1'
  if (producao && !liberado) {
    return 'O seed não roda em produção. Para rodar mesmo assim, defina SEED_ALLOW_PRODUCTION=1.'
  }
  return null
}

/** Todos os motivos de recusa do seed, na ordem; vazio quando pode rodar. */
export function motivosParaRecusarSeed(env: NodeJS.ProcessEnv = process.env): string[] {
  return [
    motivoSeedEmProducao(env),
    motivoSenhaDeSeedFraca('SEED_ADMIN_PASSWORD', env.SEED_ADMIN_PASSWORD),
    motivoSenhaDeSeedFraca('SEED_DEV_PASSWORD', env.SEED_DEV_PASSWORD),
  ].filter((m): m is string => m !== null)
}
