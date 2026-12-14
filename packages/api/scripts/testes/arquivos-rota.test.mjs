import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Fastify from 'fastify'

process.env.JWT_SECRET = 'segredo-de-teste-com-mais-de-trinta-e-dois-caracteres'
process.env.PUBLIC_API_URL = 'https://api.exemplo.test'
process.env.ARQUIVOS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'arquivos-rota-'))

const lib = await import('../../src/lib/arquivos-em-disco.ts')
const { arquivosRoutes } = await import('../../src/modules/arquivos/routes.ts')

const app = Fastify()
await app.register(arquivosRoutes, { prefix: '/v1/files' })

const CONTEUDO = Buffer.from('0123456789abcdef')
const caminhoLocal = (url) => url.replace('https://api.exemplo.test', '')

async function arquivo(mime) {
  const { chave } = await lib.gravarArquivo(CONTEUDO, mime)
  return { chave, url: caminhoLocal(lib.urlAssinada(chave)) }
}

test('serve o arquivo com o tipo da extensão, nosniff e Accept-Ranges', async () => {
  const { url } = await arquivo('image/png')
  const r = await app.inject({ method: 'GET', url })
  assert.equal(r.statusCode, 200)
  assert.equal(r.headers['content-type'], 'image/png')
  assert.equal(r.headers['x-content-type-options'], 'nosniff')
  assert.equal(r.headers['accept-ranges'], 'bytes')
  assert.match(r.headers['content-disposition'], /^inline;/)
  assert.deepEqual(r.rawPayload, CONTEUDO)
})

test('Range devolve 206 só com o pedaço pedido', async () => {
  const { url } = await arquivo('video/mp4')
  const r = await app.inject({ method: 'GET', url, headers: { range: 'bytes=2-5' } })
  assert.equal(r.statusCode, 206)
  assert.equal(r.headers['content-range'], 'bytes 2-5/16')
  assert.equal(r.body, '2345')
  const fora = await app.inject({ method: 'GET', url, headers: { range: 'bytes=99-100' } })
  assert.equal(fora.statusCode, 416)
})

test('assinatura errada ou ausente dá 403 e não revela se o arquivo existe', async () => {
  const { chave, url } = await arquivo('image/png')
  const adulterada = url.replace(/sig=./, 'sig=z')
  assert.equal((await app.inject({ method: 'GET', url: adulterada })).statusCode, 403)
  assert.equal((await app.inject({ method: 'GET', url: `/v1/files/${chave}` })).statusCode, 403)
  const inexistente = caminhoLocal(lib.urlAssinada(lib.criarChave('image/png')))
  assert.equal((await app.inject({ method: 'GET', url: inexistente })).statusCode, 404)
})

test('link vencido dá 403', async () => {
  const { chave } = await arquivo('image/png')
  const longeNoPassado = Date.now() - 48 * 3600 * 1000
  const url = caminhoLocal(lib.urlAssinada(chave, longeNoPassado))
  assert.equal((await app.inject({ method: 'GET', url })).statusCode, 403)
})

test('tipo que não é de exibição baixa como attachment, e dl=1 força download', async () => {
  const html = await arquivo('text/html')
  const r = await app.inject({ method: 'GET', url: html.url })
  assert.equal(r.headers['content-type'], 'application/octet-stream')
  assert.match(r.headers['content-disposition'], /^attachment;/)

  const img = await arquivo('image/png')
  const dl = await app.inject({ method: 'GET', url: `${img.url}&dl=1&n=${encodeURIComponent('relatório "x".png')}` })
  assert.match(dl.headers['content-disposition'], /^attachment; filename\*=UTF-8''relat%C3%B3rio%20x\.png$/)
})

test('chave com travessia de caminho não chega ao disco', async () => {
  const r = await app.inject({ method: 'GET', url: '/v1/files/..%2F..%2Fetc%2Fpasswd?exp=9999999999&sig=x' })
  assert.equal(r.statusCode, 403)
})
