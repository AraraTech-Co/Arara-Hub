/**
 * Para onde mandar a pessoa depois de entrar: só endereço do próprio portal.
 * Uma regra para as três portas (login, /sso e a guarda das telas).
 *
 * A BARRA FINAL É OBRIGATÓRIA. O portal é exportado com `trailingSlash: true`,
 * então `/admin` não existe como arquivo: o servidor estático cai no
 * `index.html` da raiz e a pessoa aterrissa na página pública, achando que o
 * login falhou. Foi o que aconteceu no primeiro teste, em 28/08.
 */
const ORIGEM = 'https://portal.invalid'

export function destinoInterno(cru: string | null | undefined, padrao: string): string {
  const d = String(cru || '')
  if (!d.startsWith('/')) return padrao
  let u: URL
  try {
    u = new URL(d, ORIGEM)
  } catch {
    return padrao
  }
  // O navegador resolve o endereço do mesmo jeito: se saiu do portal, não serve.
  // O caminho resolvido também não pode começar com `//`.
  if (u.origin !== ORIGEM || u.pathname.startsWith('//')) return padrao
  // Voltar à tela de login depois de entrar seria um laço.
  if (/^\/(auth|sso)(\/|$)/.test(u.pathname)) return padrao
  // Arquivo com extensão não leva barra; rota leva.
  const precisaBarra = !u.pathname.endsWith('/') && !/\.[a-z0-9]+$/i.test(u.pathname)
  return (precisaBarra ? u.pathname + '/' : u.pathname) + u.search + u.hash
}

/** Endereço do login que devolve a pessoa à tela pedida, com a busca (`?id=…`). */
export function loginComRetorno(local: { pathname: string; search: string; hash: string }): string {
  return `/auth/login/?next=${encodeURIComponent(local.pathname + local.search + local.hash)}`
}
