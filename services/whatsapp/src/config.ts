/**
 * Configuração do WhatsApp Service, lida uma vez do ambiente.
 *
 * Nenhum valor tem padrão inseguro: o que é segredo (token interno, URLs de
 * banco) tem de vir do ambiente, e a ausência derruba a subida com a lista do
 * que falta — o contêiner antigo continua no ar (ver o workflow de deploy).
 */

export type Papel = 'api' | 'worker' | 'migrate'

export type Config = {
  porta: number
  host: string
  /** Banco próprio do WhatsApp (database `whatsapp` no cluster atual). */
  waDatabaseUrl: string
  /** Banco da plataforma: perfis, escala, chamados, segredos. */
  plataformaDatabaseUrl: string
  redisUrl: string
  /** Credencial que a API usa para chamar o serviço. */
  tokenInterno: string
  /** Quantas filas por conversa existem. Mudar exige drenar as filas antes. */
  particoes: number
  /** Slug do app na plataforma. */
  appSlug: string
  arquivosDir: string
  avisaBaseUrl: string
  avisaTimeoutMs: number
}

function inteiro(nome: string, valor: string | undefined, padrao: number, min: number, max: number): number {
  if (valor === undefined || valor === '') return padrao
  const n = Number(valor)
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${nome} precisa ser inteiro entre ${min} e ${max}`)
  }
  return n
}

export function lerConfig(env: NodeJS.ProcessEnv = process.env, papel: Papel = 'api'): Config {
  const faltando: string[] = []
  const exigir = (nome: string): string => {
    const v = (env[nome] ?? '').trim()
    if (!v) faltando.push(nome)
    return v
  }

  const waDatabaseUrl = exigir('WA_DATABASE_URL')
  // A migração só precisa do banco próprio.
  const plataformaDatabaseUrl = papel === 'migrate' ? (env.DATABASE_URL ?? '').trim() : exigir('DATABASE_URL')
  const redisUrl = papel === 'migrate' ? (env.REDIS_URL ?? '').trim() : exigir('REDIS_URL')
  const tokenInterno = papel === 'migrate' ? (env.WA_INTERNAL_TOKEN ?? '').trim() : exigir('WA_INTERNAL_TOKEN')

  if (papel !== 'migrate' && tokenInterno && tokenInterno.length < 32) {
    faltando.push('WA_INTERNAL_TOKEN(menos-de-32-caracteres)')
  }
  if (faltando.length) {
    throw new Error(`Configuração incompleta do WhatsApp Service: ${faltando.join(', ')}`)
  }

  return {
    porta: inteiro('WA_PORT', env.WA_PORT, 4200, 1, 65535),
    host: (env.WA_HOST ?? '0.0.0.0').trim() || '0.0.0.0',
    waDatabaseUrl,
    plataformaDatabaseUrl,
    redisUrl,
    tokenInterno,
    particoes: inteiro('WA_PARTICOES', env.WA_PARTICOES, 8, 1, 256),
    appSlug: (env.WA_APP_SLUG ?? 'portal-suporte').trim() || 'portal-suporte',
    arquivosDir: (env.ARQUIVOS_DIR ?? '/data/arquivos').trim() || '/data/arquivos',
    avisaBaseUrl: (env.AVISA_BASE_URL ?? 'https://www.avisaapi.com.br/api').trim().replace(/\/+$/, ''),
    avisaTimeoutMs: inteiro('AVISA_TIMEOUT_MS', env.AVISA_TIMEOUT_MS, 15000, 1000, 120000),
  }
}
