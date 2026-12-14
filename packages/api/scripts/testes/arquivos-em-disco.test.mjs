import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

process.env.JWT_SECRET = 'segredo-de-teste-com-mais-de-trinta-e-dois-caracteres'
process.env.PUBLIC_API_URL = 'https://api.exemplo.test'
process.env.ARQUIVOS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'arquivos-'))

const lib = await import('../../src/lib/arquivos-em-disco.ts')
const { comArquivosEmDisco } = await import('../../src/lib/models.ts')

const PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64')
const DATA_URI = `data:image/png;base64,${PNG_B64}`

function bancoEmMemoria() {
  const linhas = new Map()
  let n = 0
  return {
    linhas,
    api: {
      findMany: async () => [...linhas.values()],
      findById: async (id) => linhas.get(id) ?? null,
      create: async (data) => {
        const r = { id: `r${++n}`, ...data }
        linhas.set(r.id, r)
        return r
      },
      update: async (id, data) => {
        const r = { ...linhas.get(id), ...data }
        linhas.set(id, r)
        return r
      },
      delete: async (id) => {
        linhas.delete(id)
        return { ok: true }
      },
    },
  }
}

test('grava o data URI em disco e guarda só o marcador', async () => {
  const { linhas, api } = bancoEmMemoria()
  const modelo = comArquivosEmDisco(api, ['file_url'])
  const criado = await modelo.create({ file_name: 'a.png', file_url: DATA_URI })

  const guardado = linhas.get(criado.id).file_url
  assert.match(guardado, /^arquivo:[0-9a-f-]{36}\.png$/)
  assert.ok(!JSON.stringify([...linhas.values()]).includes(PNG_B64), 'base64 não pode ir para o banco')

  const chave = lib.chaveDoMarcador(guardado)
  assert.deepEqual(fs.readFileSync(lib.caminhoDaChave(chave)), Buffer.from(PNG_B64, 'base64'))
})

test('leitura devolve URL assinada que confere e expira', async () => {
  const { api } = bancoEmMemoria()
  const modelo = comArquivosEmDisco(api, ['file_url'])
  const criado = await modelo.create({ file_url: DATA_URI })
  const lido = await modelo.findById(criado.id)

  assert.match(lido.file_url, /^https:\/\/api\.exemplo\.test\/v1\/files\/[0-9a-f-]{36}\.png\?exp=\d+&sig=/)
  const chave = lib.chaveDeUrlAssinada(lido.file_url)
  assert.ok(chave)
  assert.equal(lib.chaveDeUrlAssinada(lido.file_url, Date.now() + 20 * 3600 * 1000), null)
  assert.equal(lib.chaveDeUrlAssinada(lido.file_url.replace(/sig=./, 'sig=x')), null)
})

test('URL é estável dentro da janela e muda depois dela', () => {
  const chave = lib.criarChave('image/png')
  const agora = Date.now()
  assert.equal(lib.urlAssinada(chave, agora), lib.urlAssinada(chave, agora + 1000))
  assert.notEqual(lib.urlAssinada(chave, agora), lib.urlAssinada(chave, agora + 7 * 3600 * 1000))
})

test('regravar a linha lida com a URL assinada volta ao marcador e não duplica o arquivo', async () => {
  const { linhas, api } = bancoEmMemoria()
  const modelo = comArquivosEmDisco(api, ['file_url'])
  const criado = await modelo.create({ file_url: DATA_URI })
  const antes = linhas.get(criado.id).file_url

  const lido = await modelo.findById(criado.id)
  await modelo.update(criado.id, { ...lido, position: 2 })

  assert.equal(linhas.get(criado.id).file_url, antes)
  assert.equal(linhas.get(criado.id).position, 2)
})

test('marcador vindo do cliente é recusado', async () => {
  const { api } = bancoEmMemoria()
  const modelo = comArquivosEmDisco(api, ['file_url'])
  await assert.rejects(modelo.create({ file_url: `arquivo:${lib.criarChave('image/png')}` }), /marcador/)
})

test('valor que não é arquivo passa intacto (URL externa, vazio, nulo)', async () => {
  const { linhas, api } = bancoEmMemoria()
  const modelo = comArquivosEmDisco(api, ['file_url'])
  for (const valor of ['https://exemplo.com/a.png', '/uploads/x.jpg', '', null]) {
    const r = await modelo.create({ file_url: valor })
    assert.equal(linhas.get(r.id).file_url, valor)
  }
})

test('sem campos configurados o modelo não é embrulhado', () => {
  const { api } = bancoEmMemoria()
  assert.equal(comArquivosEmDisco(api, undefined), api)
})

test('chave inválida nunca vira caminho', () => {
  for (const ruim of ['../../etc/passwd', 'a.png', `${lib.criarChave('image/png')}/../x`, '']) {
    assert.throws(() => lib.caminhoDaChave(ruim))
  }
})

test('tipo vem da extensão da chave; desconhecido vira octet-stream e não abre no navegador', () => {
  assert.equal(lib.tipoDaChave(lib.criarChave('application/pdf')), 'application/pdf')
  const html = lib.criarChave('text/html')
  assert.equal(lib.tipoDaChave(html), 'application/octet-stream')
  assert.equal(lib.abreNoNavegador(lib.tipoDaChave(html)), false)
  assert.equal(lib.abreNoNavegador('image/png'), true)
})

test('data URI com parâmetros (audio/ogg; codecs=opus) é lido', async () => {
  const dados = lib.lerDataUri('data:audio/ogg; codecs=opus;base64,AAEC')
  assert.equal(dados.mime, 'audio/ogg')
  assert.deepEqual([...dados.bytes], [0, 1, 2])
})
