// registrar.mjs do app `faturamento`, rodado como o Leonardo vai rodar (processo próprio, pela linha
// de comando) contra Postgres real, e a API real lendo o que ele gravou.
// Exige banco local chamado cad_teste (o teste apaga tabelas). Sem ele, REPROVA.
//   DATABASE_URL=postgresql://...@127.0.0.1:PORTA/cad_teste node --import tsx --test --test-isolation=none scripts/faturamento/testes/registrar.test.mjs
import { test, before, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const alvoDb = new URL(process.env.DATABASE_URL || 'postgresql://ausente/x')
if (!['127.0.0.1', 'localhost'].includes(alvoDb.hostname) || alvoDb.pathname !== '/cad_teste' || [...alvoDb.searchParams.keys()].some((k) => k !== 'schema')) {
  throw new Error('DATABASE_URL tem de ser o banco local cad_teste')
}
process.env.APP_SECRETS_KEY ||= (await import('node:crypto')).randomBytes(32).toString('base64') // só deste teste
const { PrismaClient } = await import('@prisma/client')
const { default: Fastify } = await import('fastify')
const { authRoutes } = await import('../../../src/modules/auth/routes.ts')
const { appRoutes } = await import('../../../src/modules/apps/routes.ts')
const C = await import('../../../src/lib/crypto.ts')

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'registrar.mjs')
const p = new PrismaClient()
const f = Fastify()
before(async () => {
  f.decorate('prisma', p)
  f.decorateRequest('actor', undefined)
  f.decorateRequest('rawBody', undefined)
  await f.register(authRoutes, { prefix: '/v1/auth' })
  await f.register(appRoutes, { prefix: '/v1/apps' })
})
after(async () => { await f.close(); await p.$disconnect() })

const EMAIL_LEO = 'Leo.Dono@Exemplo.com' // conta antiga, com maiúsculas
let leo, outro, hash
beforeEach(async () => {
  await p.$executeRawUnsafe('TRUNCATE users, roles, permissions, apps CASCADE')
  hash = await C.hashPassword('senha-boa-123')
  leo = await p.user.create({ data: { email: EMAIL_LEO, name: 'Leo', passwordHash: hash } })
  outro = await p.user.create({ data: { email: 'outro@exemplo.com', name: 'Outro', passwordHash: hash } })
  // Um app que não é o faturamento, para a contagem não partir de zero.
  const crm = await p.app.create({ data: { slug: 'portal-crm', name: 'CRM', ownerId: outro.id } })
  await p.appMembership.create({ data: { userId: leo.id, appId: crm.id, role: 'admin' } })
})

function roda(...args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: process.env, timeout: 60000 })
  return { code: r.status, out: r.stdout + r.stderr }
}
async function contagem() {
  return {
    users: await p.user.count(),
    apps: await p.app.count(),
    memberships: await p.appMembership.count(),
    fat: await p.app.findUnique({ where: { slug: 'faturamento' }, include: { members: true, apiKeys: true, models: true } }),
  }
}
const token = (u) => C.signAccessToken({ sub: u.id, email: u.email, sv: C.seloDaSenha(hash) })
const chama = async (method, url, u, payload) => f.inject({ method, url, headers: { authorization: `Bearer ${await token(u)}` }, payload })

test('simulação sem o app: mostra o plano e não grava nada', async () => {
  const antes = await contagem()
  const r = roda('--dono', 'leo.dono@exemplo.com')
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /app faturamento: faria criar/)
  assert.match(r.out, /membership do dono: faria criar \(admin\)/)
  assert.match(r.out, /SIMULAÇÃO: nada foi gravado/)
  assert.deepEqual(await contagem(), antes)
  assert.equal(antes.fat, null)
})

test('--aplicar: cria o app com o dono certo, membership admin, sem chave nem model', async () => {
  const antes = await contagem()
  const r = roda('--dono', 'leo.dono@exemplo.com', '--aplicar')
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /GRAVADO\./)
  const depois = await contagem()
  assert.equal(depois.apps, antes.apps + 1)
  assert.equal(depois.memberships, antes.memberships + 1)
  assert.equal(depois.users, antes.users)
  assert.equal(depois.fat.name, 'Faturamento')
  assert.equal(depois.fat.status, 'active')
  assert.equal(depois.fat.ownerId, leo.id)
  assert.deepEqual(depois.fat.members.map((m) => [m.userId, m.role]), [[leo.id, 'admin']])
  assert.equal(depois.fat.apiKeys.length, 0)
  assert.equal(depois.fat.models.length, 0)
})

test('duas vezes: não duplica, não troca o dono e não regrava o app', async () => {
  assert.equal(roda('--dono', 'leo.dono@exemplo.com', '--aplicar').code, 0)
  const meio = await contagem()
  const r = roda('--dono', 'leo.dono@exemplo.com', '--aplicar')
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /app faturamento: já existe, dono confere/)
  assert.match(r.out, /membership do dono: já existe \(admin\)/)
  const fim = await contagem()
  assert.equal(fim.apps, meio.apps)
  assert.equal(fim.memberships, meio.memberships)
  assert.equal(fim.fat.ownerId, leo.id)
  assert.equal(fim.fat.updatedAt.getTime(), meio.fat.updatedAt.getTime())
  assert.equal(fim.fat.members[0].updatedAt.getTime(), meio.fat.members[0].updatedAt.getTime())
})

test('simulação depois de aplicado: nada muda', async () => {
  assert.equal(roda('--dono', 'leo.dono@exemplo.com', '--aplicar').code, 0)
  const meio = await contagem()
  const r = roda('--dono', 'leo.dono@exemplo.com')
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /SIMULAÇÃO/)
  assert.deepEqual(await contagem(), meio)
})

test('app já existe sem a membership do dono: a simulação não cria, o --aplicar cria', async () => {
  await p.app.create({ data: { slug: 'faturamento', name: 'Faturamento', ownerId: leo.id } })
  const antes = await contagem()
  const s = roda('--dono', 'leo.dono@exemplo.com')
  assert.equal(s.code, 0, s.out)
  assert.match(s.out, /membership do dono: faria criar \(admin\)/)
  assert.deepEqual(await contagem(), antes)
  assert.equal(roda('--dono', 'leo.dono@exemplo.com', '--aplicar').code, 0)
  assert.deepEqual((await contagem()).fat.members.map((m) => [m.userId, m.role]), [[leo.id, 'admin']])
})

test('app já existe com outro dono: PARADO, dono e memberships intactos', async () => {
  await p.app.create({ data: { slug: 'faturamento', name: 'Faturamento', ownerId: outro.id } })
  const antes = await contagem()
  const r = roda('--dono', 'leo.dono@exemplo.com', '--aplicar')
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /PARADO, nada gravado: o app já existe com outro dono/)
  const depois = await contagem()
  assert.deepEqual(depois, antes)
  assert.equal(depois.fat.ownerId, outro.id)
  assert.equal(depois.fat.members.length, 0)
})

test('app existe arquivado com o mesmo dono: PARADO', async () => {
  await p.app.create({ data: { slug: 'faturamento', name: 'Faturamento', ownerId: leo.id, status: 'archived' } })
  const antes = await contagem()
  const r = roda('--dono', 'leo.dono@exemplo.com', '--aplicar')
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /PARADO, nada gravado: o app existe com status archived/)
  assert.deepEqual(await contagem(), antes)
})

test('e-mail que não existe: PARADO, nada gravado', async () => {
  const antes = await contagem()
  const r = roda('--dono', 'ninguem@exemplo.com', '--aplicar')
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /PARADO, nada gravado: nenhuma conta com esse e-mail/)
  assert.deepEqual(await contagem(), antes)
})

test('conta desativada: PARADO, nada gravado', async () => {
  await p.user.update({ where: { id: leo.id }, data: { status: 'disabled' } })
  const antes = await contagem()
  const r = roda('--dono', 'leo.dono@exemplo.com', '--aplicar')
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /PARADO, nada gravado: a conta do dono está desativada/)
  assert.deepEqual(await contagem(), antes)
})

test('duas contas com o mesmo e-mail em grafias diferentes: PARADO, nada gravado', async () => {
  await p.user.create({ data: { email: 'leo.dono@exemplo.com', name: 'Leo 2', passwordHash: hash } })
  const antes = await contagem()
  const r = roda('--dono', 'leo.dono@exemplo.com', '--aplicar')
  assert.equal(r.code, 1, r.out)
  assert.match(r.out, /PARADO, nada gravado: mais de uma conta/)
  assert.deepEqual(await contagem(), antes)
})

test('o e-mail do argumento com maiúsculas acha a mesma conta', async () => {
  const r = roda('--dono', '  LEO.DONO@EXEMPLO.COM ', '--aplicar')
  assert.equal(r.code, 0, r.out)
  assert.equal((await contagem()).fat.ownerId, leo.id)
})

test('dono já com membership de outro papel: mantida, nada trocado', async () => {
  const app = await p.app.create({ data: { slug: 'faturamento', name: 'Faturamento', ownerId: leo.id } })
  await p.appMembership.create({ data: { userId: leo.id, appId: app.id, role: 'user' } })
  const antes = await contagem()
  const r = roda('--dono', 'leo.dono@exemplo.com', '--aplicar')
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /membership do dono: MANTIDA como user/)
  assert.deepEqual(await contagem(), antes)
})

test('outras memberships do app não são tocadas', async () => {
  const app = await p.app.create({ data: { slug: 'faturamento', name: 'Faturamento', ownerId: leo.id } })
  await p.appMembership.create({ data: { userId: outro.id, appId: app.id, role: 'user' } })
  const r = roda('--dono', 'leo.dono@exemplo.com', '--aplicar')
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /memberships no app: 2/)
  const fim = await contagem()
  assert.deepEqual(fim.fat.members.map((m) => [m.userId, m.role]).sort(), [[leo.id, 'admin'], [outro.id, 'user']].sort())
})

test('argumentos: sem --dono, argumento a mais e e-mail inválido param antes do banco', async () => {
  const antes = await contagem()
  for (const args of [[], ['--aplicar'], ['--dono'], ['--dono', '--aplicar'], ['--dono', 'leo.dono@exemplo.com', '--forcar'], ['--dono', 'nao-e-email', '--aplicar']]) {
    const r = roda(...args)
    assert.equal(r.code, 1, `${JSON.stringify(args)}: ${r.out}`)
    assert.match(r.out, /^PARADO, nada gravado: /, JSON.stringify(args))
  }
  assert.deepEqual(await contagem(), antes)
})

test('a saída não traz e-mail nem id de ninguém', async () => {
  const saidas = [roda('--dono', 'leo.dono@exemplo.com').out, roda('--dono', 'leo.dono@exemplo.com', '--aplicar').out, roda('--dono', 'leo.dono@exemplo.com', '--aplicar').out]
  await p.app.update({ where: { slug: 'faturamento' }, data: { ownerId: outro.id } })
  saidas.push(roda('--dono', 'leo.dono@exemplo.com', '--aplicar').out)
  for (const s of saidas) {
    for (const proibido of [leo.id, outro.id, 'exemplo.com', 'Leo', 'Outro']) assert.ok(!s.includes(proibido), `vazou ${proibido}: ${s}`)
  }
})

test('API real lê o que o script gravou: /me, GET e POST de members', async () => {
  assert.equal(roda('--dono', 'leo.dono@exemplo.com', '--aplicar').code, 0)
  const me = await chama('GET', '/v1/auth/me', leo)
  assert.equal(me.statusCode, 200, me.body)
  assert.ok(me.json().memberships.some((m) => m.app.slug === 'faturamento' && m.role === 'admin'), me.body)

  // Quem administra é o dono; o outro, sem membership admin, recebe 403 e não grava.
  assert.equal((await chama('GET', '/v1/apps/faturamento/members', leo)).statusCode, 200)
  const negado = await chama('POST', '/v1/apps/faturamento/members', outro, { userId: outro.id, role: 'user' })
  assert.equal(negado.statusCode, 403, negado.body)
  assert.equal((await chama('GET', '/v1/apps/faturamento/members', outro)).statusCode, 403)
  assert.equal(await p.appMembership.count({ where: { userId: outro.id, app: { slug: 'faturamento' } } }), 0)

  // O que o seletor do Suporte vai fazer: o dono dá `user` ao outro, e o /me dele passa a ter o app.
  const dado = await chama('POST', '/v1/apps/faturamento/members', leo, { userId: outro.id, role: 'user' })
  assert.equal(dado.statusCode, 200, dado.body)
  const meOutro = await chama('GET', '/v1/auth/me', outro)
  assert.ok(meOutro.json().memberships.some((m) => m.app.slug === 'faturamento' && m.role === 'user'), meOutro.body)
})

test('sentinela: o arquivo chegou ao fim', () => {
  assert.ok(true)
})
