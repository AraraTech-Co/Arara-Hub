/**
 * Repasse das rotas do WhatsApp para o WhatsApp Service.
 *
 * DESLIGADO por padrão: só vale com `WA_SERVICO=1` no ambiente da API. Sem
 * isso, nada aqui roda e os handlers de sempre atendem.
 *
 * Ligado, a API continua sendo a porta: casa a rota, autentica (JWT, chave,
 * segredo do webhook) e monta o `ctx.user` exatamente como antes. A diferença
 * é só quem executa: em vez de chamar o handler, ela manda a rota casada num
 * envelope para `WA_SERVICO_URL/executar` (rede interna do Docker, com o
 * token `WA_INTERNAL_TOKEN`) e devolve status, cabeçalhos e corpo do mesmo
 * jeito que devolveria os do handler.
 *
 * Rota que o serviço responde não ter (`naoTenho`) cai no handler de sempre:
 * ligar a chave nunca deixa uma rota sem dono.
 */

export type ConfigDoRepasse = { url: string; token: string; timeoutMs: number }

/** O app e o caminho que vão para o serviço: só o WhatsApp do portal de suporte. */
export function ehRotaDoServico(storageSlug: string, caminhoDaRota: string): boolean {
  return storageSlug === 'portal-suporte' && (caminhoDaRota === '/whatsapp' || caminhoDaRota.startsWith('/whatsapp/'))
}

/** `null` quando o repasse está desligado ou incompleto (aí os handlers atendem). */
export function configDoRepasse(env: NodeJS.ProcessEnv = process.env): ConfigDoRepasse | null {
  if ((env.WA_SERVICO ?? '').trim() !== '1') return null
  const url = (env.WA_SERVICO_URL ?? '').trim().replace(/\/+$/, '')
  const token = (env.WA_INTERNAL_TOKEN ?? '').trim()
  if (!url || token.length < 32) return null
  const t = Number(env.WA_SERVICO_TIMEOUT_MS)
  return { url, token, timeoutMs: Number.isFinite(t) && t >= 1000 ? t : 30_000 }
}

export type PedidoRepassado = {
  method: string
  caminhoDaRota: string
  params: Record<string, string>
  query: Record<string, unknown>
  body: unknown
  rawBody: string | null
  files: unknown
  filesTruncated: boolean
  headers: Record<string, string>
  user: unknown
}

export type RespostaRepassada =
  | { tipo: 'resposta'; status: number; headers: Record<string, string>; body: unknown }
  | { tipo: 'naoTenho' }
  | { tipo: 'falhou'; motivo: string }

/** O único cabeçalho que as rotas do WhatsApp leem. */
function cabecalhosRepassados(h: Record<string, string>): Record<string, string> {
  const s = h['x-portal-sessao'] ?? h['X-Portal-Sessao']
  return s ? { 'x-portal-sessao': String(s) } : {}
}

export async function repassar(
  cfg: ConfigDoRepasse,
  p: PedidoRepassado,
  fetchFn: typeof fetch = fetch,
): Promise<RespostaRepassada> {
  let r: Response
  try {
    r = await fetchFn(`${cfg.url}/executar`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-wa-token': cfg.token },
      body: JSON.stringify({
        chave: `${p.method.toUpperCase()} ${p.caminhoDaRota}`,
        params: p.params,
        query: p.query ?? {},
        body: p.body ?? null,
        rawBody: p.rawBody,
        files: p.files ?? null,
        filesTruncated: p.filesTruncated,
        headers: cabecalhosRepassados(p.headers ?? {}),
        user: p.user ?? null,
      }),
      signal: AbortSignal.timeout(cfg.timeoutMs),
    })
  } catch (e) {
    return { tipo: 'falhou', motivo: (e as Error)?.name === 'TimeoutError' ? 'tempo esgotado' : 'sem conexão' }
  }
  if (r.status !== 200) return { tipo: 'falhou', motivo: `HTTP ${r.status}` }
  let env: { status?: unknown; headers?: unknown; body?: unknown; naoTenho?: unknown }
  try {
    env = (await r.json()) as typeof env
  } catch {
    return { tipo: 'falhou', motivo: 'resposta ilegível' }
  }
  if (env.naoTenho === true) return { tipo: 'naoTenho' }
  const status = Number(env.status)
  if (!Number.isInteger(status) || status < 100 || status > 599) return { tipo: 'falhou', motivo: 'status inválido' }
  const headers: Record<string, string> = {}
  if (env.headers && typeof env.headers === 'object') {
    for (const [k, v] of Object.entries(env.headers as Record<string, unknown>)) {
      if (typeof v === 'string') headers[k] = v
    }
  }
  return { tipo: 'resposta', status, headers, body: env.body ?? null }
}
