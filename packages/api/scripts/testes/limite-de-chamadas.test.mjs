// Limite de chamadas no login, no cadastro, na renovação e nas rotas abertas dos apps.
//
// O QUE ESTE TESTE PROVA:
//   - o módulo (src/lib/limite-de-chamadas.ts): janela, reserva antes de conferir (rajada
//     simultânea), devolução, LRU com a tabela cheia, IPv6 por /64 e de onde vem o endereço;
//   - as rotas REAIS `POST /v1/auth/login|register|refresh` com Prisma falso: o 429 chega
//     antes do banco (o falso conta as chamadas); login conta só falhas; cadastro com
//     credencial fica fora do limite por endereço;
//   - o runtime REAL `/v1/r`: rota webhook_secret da tabela recebe 429 antes do segredo;
//     `/whatsapp/inbound` não é limitado;
//   - toda rota webhook_secret de todos os apps está na tabela (limitada ou fora, com motivo).
//
//   node --import tsx --test scripts/testes/limite-de-chamadas.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'

process.env.JWT_SECRET ||= crypto.randomBytes(36).toString('base64')

const L = await import('../../src/lib/limite-de-chamadas.ts').catch(() => null)
const exige = () => { if (!L) assert.fail('módulo limite-de-chamadas ausente'); return L }

const { default: Fastify } = await import('fastify')
const { default: fp } = await import('fastify-plugin')
const { default: bcrypt } = await import('bcryptjs')
const { authRoutes } = await import('../../src/modules/auth/routes.ts')
const { authPlugin } = await import('../../src/plugins/auth.ts')
const { runtimeRoutes } = await import('../../src/modules/runtime/routes.ts')
const { registerAppRoutes, getAppRoutes, listRegisteredSlugs } = await import('../../src/lib/static-registry.ts')
const { registerAllStaticApps } = await import('../../src/apps/register-all.ts')
const { resolveStorageSlug } = await import('../../src/lib/app-slugs.ts')

const SENHA = 'senha-certa-123'
const HASH = bcrypt.hashSync(SENHA, 4)

function zerarTudo() {
  if (!L) return
  for (const l of [L.LOGIN_POR_ENDERECO, L.LOGIN_POR_EMAIL, L.REGISTRO_POR_ENDERECO, L.REFRESH_POR_ENDERECO, ...Object.values(L.ROTAS_PUBLICAS_LIMITADAS)]) l.limpar()
}

function banco() {
  const n = { userFind: 0, userCreate: 0, refreshFind: 0, appFind: 0, segredo: 0 }
  const usuarios = new Map([['pessoa@x.com', { id: 'u1', email: 'pessoa@x.com', name: 'P', status: 'active', passwordHash: HASH }]])
  const prisma = {
    user: {
      findUnique: async ({ where }) => { n.userFind++; return where.id ? [...usuarios.values()].find((u) => u.id === where.id) ?? null : usuarios.get(where.email) ?? null },
      create: async ({ data }) => { n.userCreate++; const u = { id: 'u-' + n.userCreate, email: data.email, name: data.name, status: 'active', passwordHash: data.passwordHash }; usuarios.set(u.email, u); return u },
    },
    role: { findUnique: async () => ({ id: 'r-user', name: 'user' }) },
    userRole: { findMany: async () => [{ role: { name: 'user', permissions: [] } }] },
    appMembership: { findMany: async () => [] },
    refreshToken: {
      create: async () => ({}),
      findUnique: async () => { n.refreshFind++; return null },
    },
    $transaction: async (fn) => fn(prisma),
    $queryRaw: async () => [{ password_hash: HASH, status: 'active' }],
    app: { findUnique: async ({ where }) => { n.appFind++; return { id: 'app-' + where.slug, slug: where.slug, status: 'active', ownerId: 'x' } } },
    appSecret: { findUnique: async () => { n.segredo++; return null } },
  }
  return { prisma, n }
}

async function montar() {
  const { prisma, n } = banco()
  const app = Fastify({ logger: false })
  await app.register(fp(async (a) => { a.decorate('prisma', prisma) }, { name: 'prisma' }))
  await app.register(authPlugin)
  await app.register(authRoutes, { prefix: '/v1/auth' })
  await app.register(runtimeRoutes, { prefix: '/v1/r' })
  await app.ready()
  return { app, n }
}

const login = (app, email, password, remoteAddress = '203.0.113.7') =>
  app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email, password }, remoteAddress })

// ── Módulo ──────────────────────────────────────────────────────────────────

test('módulo: janela deslizante e Retry-After', () => {
  const { LimiteDeChamadas } = exige()
  const l = new LimiteDeChamadas({ maximo: 3, janelaMs: 1000 })
  const r = [0, 100, 200, 300].map((t) => l.reservar('k', t))
  assert.deepEqual(r.map((x) => x.ok), [true, true, true, false], 'módulo: o 4º na janela é recusado')
  assert.equal(r[3].esperarS, 1, 'módulo: Retry-After em segundos')
  assert.equal(l.reservar('k', 1001).ok, true, 'módulo: depois da janela volta a passar')
})

test('módulo: devolver libera a vaga; zerar limpa a chave', () => {
  const { LimiteDeChamadas } = exige()
  const l = new LimiteDeChamadas({ maximo: 2, janelaMs: 1000 })
  // As duas no mesmo milissegundo: devolver duas vezes não pode levar a vaga da outra.
  const a = l.reservar('k', 0); l.reservar('k', 0)
  assert.equal(l.reservar('k', 2).ok, false, 'módulo: cheio')
  a.devolver(); a.devolver()
  assert.equal(l.reservar('k', 3).ok, true, 'módulo: devolver abre uma vaga')
  assert.equal(l.reservar('k', 4).ok, false, 'módulo: devolver duas vezes não abre duas vagas')
  l.zerar('k')
  assert.equal(l.reservar('k', 5).ok, true, 'módulo: zerar limpa')
})

test('módulo: tabela cheia, a chave nova entra e a mais antiga sai', () => {
  const { LimiteDeChamadas } = exige()
  const l = new LimiteDeChamadas({ maximo: 1, janelaMs: 60_000 }, 3)
  for (const k of ['a', 'b', 'c']) l.reservar(k, 0)
  assert.equal(l.reservar('d', 1).ok, true, 'LRU: a chave nova entra')
  assert.deepEqual(l.chavesGuardadas, ['b', 'c', 'd'], 'LRU: a mais antiga saiu')
  l.reservar('b', 2)
  l.reservar('e', 3)
  assert.deepEqual(l.chavesGuardadas, ['d', 'b', 'e'], 'LRU: usar a chave a renova')
})

test('endereço: IPv6 por /64 e IPv4 embutido', () => {
  const { chaveDoEndereco } = exige()
  assert.equal(chaveDoEndereco('2001:db8:1:2:aaaa::1'), chaveDoEndereco('2001:db8:1:2:bbbb:cccc:dddd:eeee'), 'endereço: mesmo /64, mesma chave')
  assert.notEqual(chaveDoEndereco('2001:db8:1:2::1'), chaveDoEndereco('2001:db8:1:3::1'), 'endereço: /64 diferente, chave diferente')
  assert.equal(chaveDoEndereco('2001:0db8:0001:0002::1'), chaveDoEndereco('2001:db8:1:2::9'), 'endereço: zeros à esquerda não mudam a chave')
  assert.equal(chaveDoEndereco('::ffff:198.51.100.4'), '198.51.100.4', 'endereço: ::ffff: vira IPv4')
})

test('endereço: X-Real-IP só vale vindo da rede interna', () => {
  const { enderecoDaChamada } = exige()
  const req = (remoteAddress, headers = {}) => ({ raw: { socket: { remoteAddress } }, headers })
  assert.equal(enderecoDaChamada(req('203.0.113.9', { 'x-real-ip': '1.1.1.1' })), '203.0.113.9', 'endereço: de fora, o cabeçalho é ignorado')
  assert.equal(enderecoDaChamada(req('203.0.113.9', { 'x-forwarded-for': '1.1.1.1' })), '203.0.113.9', 'endereço: de fora, XFF é ignorado')
  assert.equal(enderecoDaChamada(req('172.18.0.1', { 'x-real-ip': '198.51.100.4' })), '198.51.100.4', 'endereço: do nginx (172.x), vale o X-Real-IP')
  assert.equal(enderecoDaChamada(req('::ffff:127.0.0.1', { 'x-forwarded-for': '9.9.9.9, 198.51.100.5' })), '198.51.100.5', 'endereço: do nginx sem X-Real-IP, vale o último do XFF')
  assert.equal(enderecoDaChamada(req('172.18.0.1', { 'x-real-ip': 'lixo' })), '172.18.0.1', 'endereço: cabeçalho que não é IP é ignorado')
})

// ── Login ───────────────────────────────────────────────────────────────────

test('login: 30 falhas simultâneas no mesmo e-mail, só 5 chegam ao banco', async () => {
  zerarTudo()
  const { app, n } = await montar()
  const r = await Promise.all(Array.from({ length: 30 }, (_, i) => login(app, 'pessoa@x.com', 'errada', `198.51.100.${i + 1}`)))
  const codigos = r.map((x) => x.statusCode)
  assert.equal(codigos.filter((c) => c === 401).length, 5, 'login concorrente: 5 falhas conferidas')
  assert.equal(codigos.filter((c) => c === 429).length, 25, 'login concorrente: 25 recusadas')
  assert.equal(n.userFind, 5, 'login concorrente: só 5 chegaram ao banco')
  assert.ok(r.find((x) => x.statusCode === 429).headers['retry-after'], 'login concorrente: Retry-After')
  await app.close()
})

test('login: o acerto zera o contador do e-mail', async () => {
  zerarTudo()
  const { app } = await montar()
  for (let i = 0; i < 4; i++) await login(app, 'pessoa@x.com', 'errada')
  assert.equal((await login(app, 'pessoa@x.com', SENHA)).statusCode, 200, 'login: acerto depois de 4 falhas')
  for (let i = 0; i < 5; i++) assert.equal((await login(app, 'pessoa@x.com', 'errada')).statusCode, 401, `login: depois do acerto, falha ${i + 1} ainda é conferida`)
  assert.equal((await login(app, 'pessoa@x.com', SENHA)).statusCode, 429, 'login: a 6ª depois do acerto é recusada')
  await app.close()
})

test('login: acertos não contam no limite por endereço', async () => {
  zerarTudo()
  const { app } = await montar()
  for (let i = 0; i < 25; i++) assert.equal((await login(app, 'pessoa@x.com', SENHA)).statusCode, 200, `login: acerto ${i + 1} do mesmo endereço`)
  await app.close()
})

test('login: 20 falhas por endereço, com e-mails diferentes', async () => {
  zerarTudo()
  const { app, n } = await montar()
  for (let i = 0; i < 20; i++) assert.equal((await login(app, `ninguem${i}@x.com`, 'x')).statusCode, 401)
  assert.equal((await login(app, 'outro@x.com', 'x')).statusCode, 429, 'login: a 21ª falha do endereço é recusada')
  assert.equal(n.userFind, 20, 'login: a recusada não chegou ao banco')
  assert.equal((await login(app, 'outro@x.com', 'x', '198.51.100.200')).statusCode, 401, 'login: contraste, outro endereço passa')
  await app.close()
})

test('login: recusa pelo e-mail não gasta a vaga do endereço', async () => {
  zerarTudo()
  const { app } = await montar()
  for (let i = 0; i < 5; i++) assert.equal((await login(app, 'pessoa@x.com', 'errada')).statusCode, 401)
  for (let i = 0; i < 10; i++) assert.equal((await login(app, 'pessoa@x.com', 'errada')).statusCode, 429, `login: e-mail travado ${i + 1}`)
  // O endereço tem 5 falhas conferidas; as 10 recusadas pelo e-mail não contam.
  for (let i = 0; i < 15; i++) assert.equal((await login(app, `outro${i}@x.com`, 'x')).statusCode, 401, `login: endereço ainda tem vaga (${i + 1})`)
  assert.equal((await login(app, 'mais@x.com', 'x')).statusCode, 429, 'login: a 21ª falha conferida do endereço é recusada')
  await app.close()
})

// ── Cadastro e renovação ────────────────────────────────────────────────────

test('register: anônimo recebe 429 no 6º; com credencial fica fora do limite', async () => {
  zerarTudo()
  const { app, n } = await montar()
  const reg = (i, headers = {}) => app.inject({ method: 'POST', url: '/v1/auth/register', payload: { email: `novo${i}@x.com`, password: 'senha-forte-1' }, headers, remoteAddress: '203.0.113.50' })
  for (let i = 0; i < 5; i++) assert.notEqual((await reg(i)).statusCode, 429, `register: anônimo ${i + 1} passa do limite`)
  const antes = n.userFind
  const sexto = await reg(5)
  assert.equal(sexto.statusCode, 429, 'register: 6º anônimo recusado')
  assert.equal(n.userFind, antes, 'register: o recusado não chegou ao banco')
  for (let i = 0; i < 6; i++) {
    const r = await reg(100 + i, { authorization: 'Bearer token-do-admin' })
    assert.notEqual(r.statusCode, 429, `register: com credencial, ${i + 1}º não é limitado por endereço`)
  }
  await app.close()
})

test('refresh: 429 acima de 60 em 5 min, antes do banco', async () => {
  zerarTudo()
  const { app, n } = await montar()
  const rf = () => app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: 'x' }, remoteAddress: '203.0.113.60' })
  for (let i = 0; i < 60; i++) assert.equal((await rf()).statusCode, 401)
  assert.equal((await rf()).statusCode, 429, 'refresh: a 61ª é recusada')
  assert.equal(n.refreshFind, 60, 'refresh: a recusada não chegou ao banco')
  await app.close()
})

// ── Rotas abertas dos apps ──────────────────────────────────────────────────

test('runtime: rota webhook_secret da tabela recebe 429 antes do segredo; inbound não é limitado', async () => {
  zerarTudo()
  const rota = (path) => ({ module: 't', method: 'POST', path, authMode: 'webhook_secret', webhookSecretName: 'x', requiredPermissions: [], source: 'teste', handler: async () => ({ ok: true }) })
  registerAppRoutes('portal-suporte', [rota('/tickets/acompanhar'), rota('/whatsapp/inbound')])
  const { app, n } = await montar()
  const chama = (p) => app.inject({ method: 'POST', url: '/v1/r/portal-suporte' + p + '?token=qualquer', payload: {}, remoteAddress: '203.0.113.70' })
  for (let i = 0; i < 30; i++) assert.equal((await chama('/tickets/acompanhar')).statusCode, 401)
  assert.equal((await chama('/tickets/acompanhar')).statusCode, 429, 'runtime: a 31ª do acompanhar é recusada')
  assert.equal(n.segredo, 30, 'runtime: a recusada não chegou ao segredo')
  for (let i = 0; i < 40; i++) assert.equal((await chama('/whatsapp/inbound')).statusCode, 401, `runtime: inbound ${i + 1} não é limitado`)
  await app.close()
})

test('tabela: toda rota webhook_secret dos apps está listada', () => {
  const { ROTAS_PUBLICAS_LIMITADAS, ROTAS_PUBLICAS_FORA_DO_LIMITE } = exige()
  registerAllStaticApps()
  const abertas = []
  for (const slug of listRegisteredSlugs()) {
    for (const r of getAppRoutes(slug)) {
      if (r.authMode === 'webhook_secret') abertas.push(`${resolveStorageSlug(slug)} ${r.method.toUpperCase()} ${r.path}`)
    }
  }
  assert.ok(abertas.length >= 5, `tabela: achou as rotas abertas (${abertas.length})`)
  const fora = abertas.filter((k) => !(k in ROTAS_PUBLICAS_LIMITADAS) && !(k in ROTAS_PUBLICAS_FORA_DO_LIMITE))
  assert.deepEqual(fora, [], 'tabela: rota webhook_secret sem decisão de limite')
  for (const [k, motivo] of Object.entries(ROTAS_PUBLICAS_FORA_DO_LIMITE)) assert.ok(motivo.length > 10, `tabela: ${k} fora tem motivo`)
})
