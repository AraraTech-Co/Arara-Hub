import { lookup as dnsLookup } from 'node:dns'
import { BlockList, isIP } from 'node:net'
import { Agent, request as undiciRequest } from 'undici'

const MAX_BODY_BYTES = 2 * 1024 * 1024
/** Binary responses (responseType 'base64'): WhatsApp media ceiling. */
const MAX_BINARY_BODY_BYTES = 16 * 1024 * 1024

export type SandboxFetchInit = {
  method?: string
  headers?: Record<string, string>
  body?: string
  /**
   * 'text' (default) decodes the body as UTF-8 and truncates at 2 MB.
   * 'base64' returns the raw bytes base64-encoded (up to 16 MB; larger bodies
   * come back as an empty string with `truncated: true`) — for media downloads,
   * which UTF-8 decoding would corrupt.
   */
  responseType?: 'text' | 'base64'
}

export type SandboxFetchResult = {
  status: number
  headers: Record<string, string>
  body: string
  /** Set when the body exceeded the ceiling for its responseType. */
  truncated?: boolean
}

export type SandboxFetchOpts = {
  appSlug?: string
}

function parseAllowlist(): Set<string> {
  const raw = process.env.SANDBOX_FETCH_ALLOWLIST ?? ''
  return new Set(
    raw
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  )
}

/**
 * SANDBOX_FETCH_ALLOWLIST_BY_APP=portal-suporte:www.avisaapi.com.br,portal-suporte:openrouter.ai
 * Entries are slug:hostname (exact hostname, lowercased).
 */
function parseAllowlistByApp(): Map<string, Set<string>> {
  const raw = process.env.SANDBOX_FETCH_ALLOWLIST_BY_APP ?? ''
  const map = new Map<string, Set<string>>()
  for (const entry of raw.split(',')) {
    const trimmed = entry.trim()
    if (!trimmed) continue
    const colon = trimmed.indexOf(':')
    if (colon <= 0) continue
    const slug = trimmed.slice(0, colon).trim().toLowerCase()
    const host = trimmed.slice(colon + 1).trim().toLowerCase()
    if (!slug || !host) continue
    let set = map.get(slug)
    if (!set) {
      set = new Set()
      map.set(slug, set)
    }
    set.add(host)
  }
  return map
}

/**
 * Endereços para onde o fetch dos handlers não sai: rede interna, loopback, link-local
 * (inclui o 169.254.169.254 de metadados), CGNAT, faixas reservadas e multicast.
 * O BlockList confere o IPv4 embutido em `::ffff:…` (nas duas grafias) contra as regras IPv4.
 */
const NAO_PUBLICO = new BlockList()
for (const [rede, prefixo] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) NAO_PUBLICO.addSubnet(rede, prefixo, 'ipv4')
for (const [rede, prefixo] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 32],
  ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const) NAO_PUBLICO.addSubnet(rede, prefixo, 'ipv6')

/** true só para um IP literal público. Texto que não é IP não é público. */
export function enderecoPublico(ip: string): boolean {
  const familia = isIP(ip)
  if (familia === 0) return false
  return !NAO_PUBLICO.check(ip, familia === 4 ? 'ipv4' : 'ipv6')
}

const MSG_NAO_PUBLICO = 'fetch: destination address is not public'
const CODIGO_NAO_PUBLICO = 'ERR_SANDBOX_FETCH_NAO_PUBLICO'

export type EnderecoResolvido = { address: string; family: number }
export type Resolvedor = (host: string) => Promise<EnderecoResolvido[]>

const resolvedorDoSistema: Resolvedor = (host) =>
  new Promise((resolve, reject) => {
    dnsLookup(host, { all: true, verbatim: true }, (erro, lista) => (erro ? reject(erro) : resolve(lista)))
  })

type LookupCallback = (erro: Error | null, endereco?: string | EnderecoResolvido[], familia?: number) => void

/**
 * `lookup` para o `net.connect`: resolve, recusa se QUALQUER endereço não for público e
 * entrega à conexão só endereços conferidos. Atende às duas formas que o Node usa:
 * `{ all: true }` (array, com autoSelectFamily) e a forma única `(erro, endereço, família)`.
 */
export function criarLookupConferido(resolvedor: Resolvedor, ehPublico: (ip: string) => boolean) {
  return (hostname: string, opcoes: unknown, callback?: LookupCallback): void => {
    let cb = callback as LookupCallback
    let op = (opcoes ?? {}) as { all?: boolean; family?: number | string }
    if (typeof opcoes === 'function') {
      cb = opcoes as LookupCallback
      op = {}
    }
    const familiaPedida = op.family === 'IPv4' ? 4 : op.family === 'IPv6' ? 6 : Number(op.family) || 0
    resolvedor(hostname).then(
      (lista) => {
        if (lista.length === 0 || lista.some((e) => !ehPublico(e.address))) {
          const erro = Object.assign(new Error(MSG_NAO_PUBLICO), { code: CODIGO_NAO_PUBLICO })
          return cb(erro)
        }
        const servem = familiaPedida ? lista.filter((e) => e.family === familiaPedida) : lista
        if (servem.length === 0) {
          return cb(Object.assign(new Error(`fetch: no address for ${hostname}`), { code: 'ENOTFOUND' }))
        }
        if (op.all) return cb(null, servem.map((e) => ({ address: e.address, family: e.family })))
        return cb(null, servem[0].address, servem[0].family)
      },
      (erro: Error) => cb(erro),
    )
  }
}

/** Host da própria API: por ele, só as rotas de app (`/v1/r/`). */
function hostDaApi(): string {
  return (process.env.PUBLIC_API_HOST ?? '').trim().toLowerCase() || 'api.arara-tech.com'
}

function hostAllowed(host: string, appSlug?: string): boolean {
  const global = parseAllowlist()
  if (global.has(host)) return true
  if (appSlug) {
    const byApp = parseAllowlistByApp().get(appSlug.toLowerCase())
    if (byApp?.has(host)) return true
  }
  return false
}

export type DependenciasDoFetch = {
  resolvedor: Resolvedor
  ehPublico: (ip: string) => boolean
  /** Só a porta padrão do protocolo (`url.port` vazio). Injetável apenas para o teste de ponta a ponta. */
  portaAceita?: (url: URL) => boolean
}

/**
 * Monta o fetch dos handlers. O `sandboxFetch` exportado abaixo usa o DNS do sistema e a lista
 * real; esta fábrica existe para o teste injetar o resolvedor.
 * Allowlist: SANDBOX_FETCH_ALLOWLIST (global) + SANDBOX_FETCH_ALLOWLIST_BY_APP (slug:host).
 * Empty global and no per-app entry for host = deny.
 */
export function criarSandboxFetch(dep: DependenciasDoFetch) {
  const portaAceita = dep.portaAceita ?? ((url: URL) => url.port === '')
  const agente = new Agent({ connect: { lookup: criarLookupConferido(dep.resolvedor, dep.ehPublico) as any } })

  return async function fetchDoHandler(
    urlStr: string,
    init: SandboxFetchInit = {},
    opts: SandboxFetchOpts = {},
  ): Promise<SandboxFetchResult> {
    let url: URL
    try {
      url = new URL(urlStr)
    } catch {
      throw new Error('fetch: invalid URL')
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('fetch: only http/https allowed')
    }

    const host = url.hostname.toLowerCase()
    const literal = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
    // IP escrito na URL não passa pelo lookup: confere aqui.
    if (isIP(literal) && !dep.ehPublico(literal)) {
      throw new Error(MSG_NAO_PUBLICO)
    }

    const global = parseAllowlist()
    const byApp = opts.appSlug
      ? parseAllowlistByApp().get(opts.appSlug.toLowerCase())
      : undefined
    if (global.size === 0 && (!byApp || byApp.size === 0)) {
      throw new Error('fetch: SANDBOX_FETCH_ALLOWLIST is empty (all hosts denied)')
    }
    if (!hostAllowed(host, opts.appSlug)) {
      throw new Error(`fetch: host not allowlisted: ${host}`)
    }
    if (!portaAceita(url)) {
      throw new Error('fetch: only the default port is allowed')
    }
    // `pathname` já vem normalizado pelo URL (`..` e `%2e%2e` resolvidos).
    if (host === hostDaApi() && !url.pathname.startsWith('/v1/r/')) {
      throw new Error('fetch: only /v1/r/ paths are allowed on the platform API')
    }

    const timeoutMs = Number(process.env.SANDBOX_FETCH_TIMEOUT_MS ?? 8000)
    const method = (init.method ?? 'GET').toUpperCase()
    const headers: Record<string, string> = { ...(init.headers ?? {}) }

    // A recusa do lookup chega ao handler como o próprio erro dele (MSG_NAO_PUBLICO), sem o IP.
    const res = await undiciRequest(url, {
      dispatcher: agente,
      method,
      headers,
      body: init.body,
      headersTimeout: timeoutMs,
      bodyTimeout: timeoutMs,
    })

    const buf = Buffer.from(await res.body.arrayBuffer())
    let body: string
    let truncated = false
    if (init.responseType === 'base64') {
      truncated = buf.length > MAX_BINARY_BODY_BYTES
      body = truncated ? '' : buf.toString('base64')
    } else {
      truncated = buf.length > MAX_BODY_BYTES
      body = truncated
        ? buf.subarray(0, MAX_BODY_BYTES).toString('utf8')
        : buf.toString('utf8')
    }

    const outHeaders: Record<string, string> = {}
    for (const [k, v] of Object.entries(res.headers)) {
      if (v == null) continue
      outHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v)
    }

    return truncated
      ? { status: res.statusCode, headers: outHeaders, body, truncated }
      : { status: res.statusCode, headers: outHeaders, body }
  }
}

/** O fetch que os handlers recebem: DNS do sistema, lista real, só porta padrão. */
export const sandboxFetch = criarSandboxFetch({ resolvedor: resolvedorDoSistema, ehPublico: enderecoPublico })
