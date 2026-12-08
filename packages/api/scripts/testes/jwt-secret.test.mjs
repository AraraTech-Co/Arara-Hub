// O segredo do JWT é obrigatório e forte: sem valor padrão, conferido no boot
// antes do `listen` e a cada assinatura e conferência de token.
//
// O QUE SE PROVA:
//   - a regra (src/lib/jwt-secret.ts): ausente, vazio, valores de exemplo e menos
//     de 32 caracteres são recusados, e a mensagem nunca traz o valor;
//   - crypto.ts assina e confere só com o segredo do ambiente: sem ele, lança;
//     um token assinado com um segredo de exemplo não passa;
//   - o boot (src/server.ts) sai com código 1 e a mensagem do JWT_SECRET ANTES de
//     carregar plugins; com segredo forte, passa da conferência.
//
//   node --import tsx --test scripts/testes/jwt-secret.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
// A regra é carregada dentro dos casos dela: no master de antes o arquivo não existe,
// e os outros casos (crypto, boot) têm de rodar e reprovar lá por asserção.
const regra = () => import('../../src/lib/jwt-secret.ts')
const C = await import('../../src/lib/crypto.ts')
const { SignJWT } = await import('jose')

const FORTE = randomBytes(36).toString('base64') // 48 caracteres
const comSegredo = async (valor, fn) => {
  const antes = process.env.JWT_SECRET
  if (valor === undefined) delete process.env.JWT_SECRET
  else process.env.JWT_SECRET = valor
  try { return await fn() } finally {
    if (antes === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = antes
  }
}

test('regra: recusa ausente, vazio, exemplos e curto; aceita 32+', async () => {
  const S = await regra()
  const recusados = [undefined, '', '   ', 'dev-secret', 'DEV-SECRET', 'secret', 'changeme', 'change-me',
    'change-me-to-a-long-random-secret', 'CHANGE-ME-TO-A-LONG-RANDOM-SECRET-XYZ', 'replace-with-openssl-rand-base64-32',
    'a'.repeat(31), ' ' + 'a'.repeat(30) + ' ']
  for (const v of recusados) assert.ok(S.motivoJwtSecretInvalido(v), `devia recusar ${JSON.stringify(v)}`)
  for (const v of ['a'.repeat(32), FORTE]) assert.equal(S.motivoJwtSecretInvalido(v), null)
})

test('regra: cada recusa diz o motivo certo', async () => {
  const S = await regra()
  for (const v of [undefined, '', '   ']) assert.match(S.motivoJwtSecretInvalido(v), /é obrigatório/, JSON.stringify(v))
  for (const v of ['change-me-to-a-long-random-secret', 'Replace-With-openssl-rand-base64-32-bytes']) assert.match(S.motivoJwtSecretInvalido(v), /valor de exemplo/, v)
  for (const v of ['dev-secret', 'a'.repeat(31)]) assert.match(S.motivoJwtSecretInvalido(v), /pelo menos 32 caracteres/, v)
})

test('regra: a mensagem nunca traz o valor', async () => {
  const S = await regra()
  const valor = 'x9Q-curto'
  const m = S.motivoJwtSecretInvalido(valor)
  assert.ok(m && !m.includes(valor), m)
  const longoDeExemplo = 'change-me-segredo-de-exemplo-bem-comprido'
  const m2 = S.motivoJwtSecretInvalido(longoDeExemplo)
  assert.ok(m2 && !m2.includes(longoDeExemplo), m2)
})

test('crypto: sem JWT_SECRET, assinar e conferir lançam', async () => {
  await comSegredo(undefined, async () => {
    await assert.rejects(C.signAccessToken({ sub: 'u1', email: 'a@x', sv: 's' }), /JWT_SECRET é obrigatório/)
    await assert.rejects(C.verifyAccessToken('a.b.c'), /JWT_SECRET é obrigatório/)
    assert.throws(() => C.seloDaSenha('hash'), /JWT_SECRET é obrigatório/)
  })
})

test('crypto: com segredo forte, assina e confere', async () => {
  await comSegredo(FORTE, async () => {
    const t = await C.signAccessToken({ sub: 'u1', email: 'a@x', sv: 's' })
    const p = await C.verifyAccessToken(t)
    assert.equal(p.sub, 'u1')
  })
})

test('crypto: token assinado com o segredo de exemplo não passa', async () => {
  const forjado = await new SignJWT({ email: 'adm@x' }).setProtectedHeader({ alg: 'HS256' }).setSubject('adm')
    .setIssuedAt().setExpirationTime('1h').sign(new TextEncoder().encode('dev-secret'))
  await comSegredo(FORTE, async () => {
    await assert.rejects(C.verifyAccessToken(forjado))
  })
})

function boot(jwt) {
  const env = { ...process.env, APP_SECRETS_KEY: randomBytes(32).toString('base64'),
    DATABASE_URL: 'postgresql://ninguem@127.0.0.1:1/ninguem', PORT: '0', HOST: '127.0.0.1' }
  delete env.JWT_SECRET
  if (jwt !== undefined) env.JWT_SECRET = jwt
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], { cwd: API, env })
    let saida = ''
    p.stdout.on('data', (d) => { saida += d })
    p.stderr.on('data', (d) => { saida += d })
    const t = setTimeout(() => { p.kill(); resolve({ codigo: 'rodando', saida }) }, 15_000)
    p.on('exit', (codigo) => { clearTimeout(t); resolve({ codigo, saida }) })
  })
}

test('boot: sem segredo, ou com segredo fraco, sai com 1 antes dos plugins', async () => {
  for (const v of [undefined, 'dev-secret', 'curto123']) {
    const r = await boot(v)
    assert.equal(r.codigo, 1, `${JSON.stringify(v)}: ${r.saida}`)
    assert.match(r.saida, /JWT_SECRET/, r.saida)
    assert.doesNotMatch(r.saida, /avvio|PrismaClient|ECONNREFUSED|plugin/i, `parou depois dos plugins: ${r.saida}`)
  }
})

test('boot: com segredo forte, passa da conferência', async () => {
  const r = await boot(FORTE)
  assert.doesNotMatch(r.saida, /JWT_SECRET/, r.saida)
  assert.ok(!r.saida.includes(FORTE), 'o segredo apareceu na saída')
})
