// Troca da própria senha (POST /auth/change-password do portal).
// A senha nova invalida o JWT anterior; o servidor devolve um novo em `token`, que é
// gravado ANTES de devolver, para nenhum pedido seguinte sair com o JWT velho.
import { araraApiFetch } from './arara-api-fetch'
import { getRefreshToken, setJwt } from './auth-storage'

export async function trocarMinhaSenha(atual: string, nova: string): Promise<Record<string, unknown>> {
  const res = await araraApiFetch('/api/auth/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ current_password: atual, new_password: nova, refresh_token: getRefreshToken() ?? undefined }),
  })
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) throw new Error(typeof json.error === 'string' ? json.error : `HTTP ${res.status}`)
  if (typeof json.token === 'string' && json.token) setJwt(json.token)
  return json
}
