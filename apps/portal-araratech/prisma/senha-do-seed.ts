/**
 * Senha dos usuários de teste do seed (`prisma/seed.ts`).
 *
 * Vem de `SEED_PASSWORD`, forte (12+ caracteres, o que já recusa as comuns, e não de exemplo), e
 * em produção (`NODE_ENV=production`) o seed só roda com
 * `SEED_ALLOW_PRODUCTION=1`. Conferido antes de abrir o banco; a mensagem diz
 * o nome da variável, nunca o valor.
 */

/** As senhas comuns (password123, admin123, 123456…) têm menos que isto. */
const MIN = 12

/** Motivos de recusa do seed, na ordem; vazio quando pode rodar. */
export function motivosParaRecusarSeed(env: NodeJS.ProcessEnv = process.env): string[] {
  const motivos: string[] = []
  const producao = String(env.NODE_ENV ?? "").trim() === "production"
  if (producao && String(env.SEED_ALLOW_PRODUCTION ?? "").trim() !== "1") {
    motivos.push("O seed não roda em produção. Para rodar mesmo assim, defina SEED_ALLOW_PRODUCTION=1.")
  }
  const v = String(env.SEED_PASSWORD ?? "").trim()
  const minusculo = v.toLowerCase()
  if (!v) motivos.push("SEED_PASSWORD é obrigatória para o seed. Gere com: openssl rand -base64 18")
  else if (minusculo.startsWith("change-me") || minusculo.startsWith("replace-with")) {
    motivos.push("SEED_PASSWORD está com um valor de exemplo. Gere outra com: openssl rand -base64 18")
  } else if (v.length < MIN) {
    motivos.push(`SEED_PASSWORD precisa de pelo menos ${MIN} caracteres (tem ${v.length}).`)
  }
  return motivos
}
