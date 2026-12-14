import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { jwtSecret } from './jwt-secret.js'

export const PREFIXO_ARQUIVO = 'arquivo:'
export const MAX_BYTES_ARQUIVO = 100 * 1024 * 1024
export const ROTA_ARQUIVOS = '/v1/files'

const JANELA_URL_SEGUNDOS = 6 * 3600
const JANELAS_DE_VALIDADE = 3
const CHAVE_VALIDA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,5}$/

/** Campos que guardam arquivo: o banco recebe só `arquivo:<chave>`, o conteúdo vai para disco. */
export const CAMPOS_EM_DISCO: Record<string, readonly string[]> = {
  'portal-suporte-Attachment': ['file_url'],
  'portal-suporte-WhatsAppMessage': ['media_data'],
}

const EXTENSAO_POR_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/3gpp': '3gp',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/webm': 'weba',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'application/msword': 'doc',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/csv': 'csv',
  'text/plain': 'txt',
  'text/xml': 'xml',
  'application/xml': 'xml',
}

const MIME_POR_EXTENSAO: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  '3gp': 'video/3gpp',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  weba: 'audio/webm',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  pdf: 'application/pdf',
  zip: 'application/zip',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  csv: 'text/csv',
  txt: 'text/plain',
  xml: 'text/xml',
  bin: 'application/octet-stream',
}

const EXIBIVEL_NO_NAVEGADOR = /^(image\/(jpeg|png|gif|webp)|video\/(mp4|webm|quicktime)|audio\/|application\/pdf$)/

export type DadosDoDataUri = { mime: string; bytes: Buffer }

export function pastaDeArquivos(): string {
  return path.resolve(process.env.ARQUIVOS_DIR || '/data/arquivos')
}

export function baseDaApi(): string {
  const configurada = (process.env.PUBLIC_API_URL || '').trim().replace(/\/+$/, '')
  if (configurada) return configurada
  return `http://localhost:${process.env.PORT ?? 4100}`
}

export function chaveValida(chave: unknown): chave is string {
  return typeof chave === 'string' && CHAVE_VALIDA.test(chave)
}

export function tipoDaChave(chave: string): string {
  const extensao = chave.slice(chave.lastIndexOf('.') + 1)
  return MIME_POR_EXTENSAO[extensao] ?? 'application/octet-stream'
}

export function abreNoNavegador(mime: string): boolean {
  return EXIBIVEL_NO_NAVEGADOR.test(mime)
}

export function caminhoDaChave(chave: string): string {
  if (!chaveValida(chave)) throw new Error('arquivos: chave inválida')
  const raiz = pastaDeArquivos()
  const caminho = path.join(raiz, chave.slice(0, 2), chave)
  if (!caminho.startsWith(raiz + path.sep)) throw new Error('arquivos: caminho fora da pasta')
  return caminho
}

export function lerDataUri(valor: string): DadosDoDataUri | null {
  const m = /^data:([^;,]*)((?:;[^;,]*)*),(.*)$/s.exec(valor)
  if (!m) return null
  const mime = (m[1] || 'application/octet-stream').trim().toLowerCase()
  const ehBase64 = /;base64$/i.test(m[2] || '')
  const corpo = m[3] ?? ''
  const bytes = ehBase64 ? Buffer.from(corpo, 'base64') : Buffer.from(decodeURIComponent(corpo), 'binary')
  return { mime, bytes }
}

export function criarChave(mime: string): string {
  const extensao = EXTENSAO_POR_MIME[mime] ?? 'bin'
  return `${randomUUID()}.${extensao}`
}

export function marcadorDaChave(chave: string): string {
  return `${PREFIXO_ARQUIVO}${chave}`
}

export function chaveDoMarcador(valor: unknown): string | null {
  if (typeof valor !== 'string' || !valor.startsWith(PREFIXO_ARQUIVO)) return null
  const chave = valor.slice(PREFIXO_ARQUIVO.length)
  return chaveValida(chave) ? chave : null
}

export type ArquivoGravado = { chave: string; bytes: number; sha256: string }

export async function gravarArquivo(conteudo: Buffer, mime: string): Promise<ArquivoGravado> {
  if (conteudo.length === 0) throw new Error('arquivos: conteúdo vazio')
  if (conteudo.length > MAX_BYTES_ARQUIVO) {
    throw new Error(`arquivos: acima de ${Math.floor(MAX_BYTES_ARQUIVO / (1024 * 1024))} MB`)
  }
  const chave = criarChave(mime)
  const destino = caminhoDaChave(chave)
  const temporario = `${destino}.${randomUUID()}.tmp`
  await fs.mkdir(path.dirname(destino), { recursive: true })
  try {
    await fs.writeFile(temporario, conteudo, { mode: 0o640 })
    await fs.rename(temporario, destino)
  } catch (erro) {
    await fs.rm(temporario, { force: true })
    throw erro
  }
  return { chave, bytes: conteudo.length, sha256: createHash('sha256').update(conteudo).digest('hex') }
}

export async function gravarDataUri(valor: string): Promise<ArquivoGravado> {
  const dados = lerDataUri(valor)
  if (!dados) throw new Error('arquivos: data URI inválido')
  return gravarArquivo(dados.bytes, dados.mime)
}

export async function lerArquivo(chave: string): Promise<Buffer> {
  return fs.readFile(caminhoDaChave(chave))
}

export async function removerArquivo(chave: string): Promise<void> {
  await fs.rm(caminhoDaChave(chave), { force: true })
}

function chaveDeAssinatura(): Buffer {
  return createHmac('sha256', Buffer.from(jwtSecret())).update('arara-arquivos-v1').digest()
}

function assinar(chave: string, expira: number): string {
  return createHmac('sha256', chaveDeAssinatura()).update(`${chave}.${expira}`).digest('base64url')
}

export function urlAssinada(chave: string, agora: number = Date.now()): string {
  const janela = Math.floor(agora / 1000 / JANELA_URL_SEGUNDOS)
  const expira = (janela + JANELAS_DE_VALIDADE) * JANELA_URL_SEGUNDOS
  return `${baseDaApi()}${ROTA_ARQUIVOS}/${chave}?exp=${expira}&sig=${assinar(chave, expira)}`
}

export function assinaturaConfere(chave: string, expira: number, assinatura: string, agora: number = Date.now()): boolean {
  if (!chaveValida(chave) || !Number.isFinite(expira) || expira * 1000 <= agora) return false
  const esperada = Buffer.from(assinar(chave, expira))
  const recebida = Buffer.from(String(assinatura))
  return esperada.length === recebida.length && timingSafeEqual(esperada, recebida)
}

/** Chave de uma URL que a própria API assinou e que ainda vale; qualquer outra coisa dá `null`. */
export function chaveDeUrlAssinada(valor: string, agora: number = Date.now()): string | null {
  let url: URL
  try {
    url = new URL(valor)
  } catch {
    return null
  }
  const m = new RegExp(`^${ROTA_ARQUIVOS}/([^/]+)$`).exec(url.pathname)
  if (!m || !m[1]) return null
  const expira = Number(url.searchParams.get('exp'))
  const assinatura = url.searchParams.get('sig') ?? ''
  return assinaturaConfere(m[1], expira, assinatura, agora) ? m[1] : null
}

/** Troca, em cada campo de arquivo, o conteúdo recebido pelo marcador do arquivo gravado em disco. */
export async function dadosParaGravar(
  data: Record<string, unknown>,
  campos: readonly string[],
): Promise<Record<string, unknown>> {
  const saida = { ...data }
  for (const campo of campos) {
    const valor = saida[campo]
    if (typeof valor !== 'string') continue
    if (valor.startsWith(PREFIXO_ARQUIVO)) {
      throw new Error(`arquivos: "${campo}" não aceita o marcador "${PREFIXO_ARQUIVO}"`)
    }
    if (valor.startsWith('data:')) {
      saida[campo] = marcadorDaChave((await gravarDataUri(valor)).chave)
      continue
    }
    const chave = chaveDeUrlAssinada(valor)
    if (chave) saida[campo] = marcadorDaChave(chave)
  }
  return saida
}

/** Troca, em cada campo de arquivo, o marcador gravado no banco por uma URL assinada. */
export function dadosParaLer<T>(registro: T, campos: readonly string[]): T {
  if (!registro || typeof registro !== 'object') return registro
  let saida = registro as Record<string, unknown>
  for (const campo of campos) {
    const chave = chaveDoMarcador(saida[campo])
    if (!chave) continue
    if (saida === registro) saida = { ...(registro as Record<string, unknown>) }
    saida[campo] = urlAssinada(chave)
  }
  return saida as T
}
