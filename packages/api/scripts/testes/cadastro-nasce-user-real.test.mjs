// Conta nova pelo POST /v1/auth/register nasce com o papel `user`, e só ele.
// Pela API real em Postgres: /v1/auth, /v1/apps, /v1/notifications e o runtime de
// portal-suporte, portal-crm e portal-horas (os três cadastros da equipe).
// Exige banco local chamado cad_teste (o teste apaga tabelas). Sem ele, REPROVA.
//   DATABASE_URL=postgresql://...@127.0.0.1:PORTA/cad_teste node --import tsx --test --test-isolation=none scripts/testes/cadastro-nasce-user-real.test.mjs
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

const alvoDb = new URL(process.env.DATABASE_URL || 'postgresql://ausente/x');
if (!['127.0.0.1', 'localhost'].includes(alvoDb.hostname) || alvoDb.pathname !== '/cad_teste' || [...alvoDb.searchParams.keys()].some((k) => k !== 'schema')) {
  throw new Error('DATABASE_URL tem de ser o banco local cad_teste');
}
process.env.APP_SECRETS_KEY ||= (await import('node:crypto')).randomBytes(32).toString('base64'); // só deste teste
process.env.JWT_SECRET ||= (await import('node:crypto')).randomBytes(36).toString('base64'); // só deste teste: a API não tem segredo padrão
const { PrismaClient } = await import('@prisma/client');
const { default: Fastify } = await import('fastify');
const { authRoutes } = await import('../../src/modules/auth/routes.ts');
const { appRoutes } = await import('../../src/modules/apps/routes.ts');
const { notificationRoutes } = await import('../../src/modules/notifications/routes.ts');
const { runtimeRoutes } = await import('../../src/modules/runtime/routes.ts');
const { loadPortalSuporteRoutes } = await import('../../src/apps/portal-suporte/index.ts');
const { loadPortalCrmRoutes } = await import('../../src/apps/portal-crm/index.ts');
const { loadPortalHorasRoutes } = await import('../../src/apps/portal-horas/index.ts');
const C = await import('../../src/lib/crypto.ts');
const { limparCacheDeModels } = await import('../../src/lib/models-cache.ts');

const p = new PrismaClient();
const f = Fastify();
before(async () => {
  f.decorate('prisma', p);
  f.decorateRequest('actor', undefined);
  f.decorateRequest('rawBody', undefined);
  await f.register(authRoutes, { prefix: '/v1/auth' });
  await f.register(appRoutes, { prefix: '/v1/apps' });
  await f.register(notificationRoutes, { prefix: '/v1/notifications' });
  await f.register(runtimeRoutes, { prefix: '/r' });
  loadPortalSuporteRoutes();
  loadPortalCrmRoutes();
  loadPortalHorasRoutes();
});
after(async () => { await f.close(); await p.$disconnect(); });

const SENHA = 'senha-boa-123';
const hash0 = await C.hashPassword(SENHA);
const SUP = 'app-sup', CRM = 'app-crm', HORAS = 'app-horas';
const MODELS = {
  [SUP]: ['portal-suporte-Profile', 'portal-suporte-Sessao', 'portal-suporte-ActivityLog', 'portal-suporte-Convite'],
  [CRM]: ['portal-crm-Profile', 'portal-crm-ActivityLog'],
  // No banco o Horas é o app `time-management` (APP_SLUG_ALIASES).
  [HORAS]: ['time-management-StaffProfile', 'time-management-ActivityLog'],
};

// Papéis como no seed.ts. `semUser` monta o banco sem o papel `user`.
async function semear({ semUser = false } = {}) {
  await p.$executeRawUnsafe('TRUNCATE users, roles, permissions, apps CASCADE');
  limparCacheDeModels();
  const perms = {};
  for (const n of ['apps:create', 'modules:write', 'models:write']) perms[n] = (await p.permission.create({ data: { name: n } })).id;
  const roles = {};
  const PAPEIS = { user: [], support: [], developer: Object.keys(perms), admin: Object.keys(perms) };
  for (const [nome, ps] of Object.entries(PAPEIS)) {
    if (semUser && nome === 'user') continue;
    roles[nome] = await p.role.create({ data: { name: nome, permissions: { create: ps.map((x) => ({ permissionId: perms[x] })) } } });
  }
  const conta = (id, papel) => p.user.create({ data: { id, email: id + '@x.test', passwordHash: hash0, ...(papel && roles[papel] ? { roles: { create: [{ roleId: roles[papel].id }] } } : {}) } });
  await conta('g-adm', 'admin');      // admin global (dono dos apps; o Horas só olha este papel)
  await conta('dev-velho', 'developer'); // conta antiga, para o contraste
  await conta('s-adm', 'user');       // admin do Suporte pelo Profile
  await conta('c-adm', 'user');       // admin do CRM pelo Profile
  await conta('alvo', 'user');        // destinatário de notificação
  for (const [id, slug] of [[SUP, 'portal-suporte'], [CRM, 'portal-crm'], [HORAS, 'time-management']]) {
    await p.app.create({ data: { id, slug, name: slug, ownerId: 'g-adm' } });
    for (const n of MODELS[id]) await p.modelDef.create({ data: { appId: id, name: n, schema: {} } });
  }
  await p.modelRecord.create({ data: { appId: SUP, modelName: 'portal-suporte-Profile', data: { id: 's-adm', email: 's-adm@x.test', role: 'admin' } } });
  await p.appMembership.create({ data: { userId: 's-adm', appId: SUP, role: 'admin' } });
  await p.modelRecord.create({ data: { appId: CRM, modelName: 'portal-crm-Profile', data: { id: 'c-adm', email: 'c-adm@x.test', role: 'admin' } } });
  await p.appMembership.create({ data: { userId: 'c-adm', appId: CRM, role: 'admin' } });
  return roles;
}
beforeEach(() => semear());

// ── ajudantes ──
const pedir = async (method, url, { token, payload } = {}) => {
  const r = await f.inject({ method, url, payload, headers: token ? { authorization: 'Bearer ' + token } : {} });
  let b; try { b = r.json(); } catch { b = r.body; }
  return { s: r.statusCode, b };
};
const registrar = (email, extra = {}) => pedir('POST', '/v1/auth/register', { payload: { email, password: SENHA, name: 'Nova Pessoa', ...extra } });
const tokenDe = async (id) => { const r = await pedir('POST', '/v1/auth/login', { payload: { email: id + '@x.test', password: SENHA } }); assert.equal(r.s, 200, JSON.stringify(r.b)); return r.b.token; };
const papeisNoBanco = async (email) => {
  const u = await p.user.findUnique({ where: { email }, include: { roles: { include: { role: true } } } });
  return u ? u.roles.map((r) => r.role.name).sort() : null;
};
const SEM_ACESSO = 'API key or user cannot access this app';

// ── a conta nova ──
test('cadastro: 201, papel user e só ele, sem permissão', async () => {
  const r = await registrar('nova@x.test');
  assert.equal(r.s, 201, JSON.stringify(r.b));
  assert.deepEqual(r.b.user.roles, ['user']);
  assert.deepEqual(r.b.user.permissions, []);
  assert.ok(r.b.token && r.b.refreshToken);
  assert.deepEqual(await papeisNoBanco('nova@x.test'), ['user']);
});

test('cadastro: e-mail gravado em minúsculas, como antes', async () => {
  const r = await registrar('Mista@X.test');
  assert.equal(r.s, 201);
  assert.equal(r.b.user.email, 'mista@x.test');
  assert.deepEqual(await papeisNoBanco('mista@x.test'), ['user']);
});

test('cadastro: login logo depois devolve o papel user', async () => {
  assert.equal((await registrar('nova@x.test')).s, 201);
  const l = await pedir('POST', '/v1/auth/login', { payload: { email: 'nova@x.test', password: SENHA } });
  assert.equal(l.s, 200, JSON.stringify(l.b));
  assert.deepEqual(l.b.user.roles, ['user']);
  const me = await pedir('GET', '/v1/auth/me', { token: l.b.token });
  assert.equal(me.s, 200);
  assert.deepEqual(me.b.user?.roles ?? me.b.roles, ['user']);
});

test('cadastro: 409 para e-mail existente, sem mexer nos papéis dele', async () => {
  const r = await registrar('dev-velho@x.test');
  assert.equal(r.s, 409);
  assert.equal(r.b.error, 'Email already registered');
  assert.deepEqual(await papeisNoBanco('dev-velho@x.test'), ['developer']);
});

test('cadastro: 400 para senha curta e e-mail inválido, sem criar conta', async () => {
  assert.equal((await registrar('curta@x.test', { password: '1234567' })).s, 400);
  assert.equal((await registrar('nao-e-email')).s, 400);
  assert.equal(await papeisNoBanco('curta@x.test'), null);
});

test('cadastro: sem o papel user no banco, 500 "Roles not seeded" e nenhuma conta', async () => {
  await semear({ semUser: true });
  const r = await registrar('nova@x.test');
  assert.equal(r.s, 500);
  assert.equal(r.b.error, 'Roles not seeded');
  assert.equal(await papeisNoBanco('nova@x.test'), null);
});

// ── o que o papel deixa de abrir ──
test('conta nova não cria app (403); a conta developer antiga cria (201)', async () => {
  assert.equal((await registrar('nova@x.test')).s, 201);
  const nova = await pedir('POST', '/v1/apps', { token: await tokenDe('nova'), payload: { name: 'App da Nova' } });
  assert.equal(nova.s, 403, JSON.stringify(nova.b));
  assert.equal(await p.app.count({ where: { name: 'App da Nova' } }), 0);
  const velho = await pedir('POST', '/v1/apps', { token: await tokenDe('dev-velho'), payload: { name: 'App do Velho' } });
  assert.equal(velho.s, 201, JSON.stringify(velho.b));
  assert.equal(await p.app.count({ where: { name: 'App do Velho' } }), 1);
});

test('conta nova não manda notificação a outra pessoa (403); a developer antiga manda (201)', async () => {
  assert.equal((await registrar('nova@x.test')).s, 201);
  const corpo = { userId: 'alvo', title: 'Oi', body: 'Mensagem' };
  const nova = await pedir('POST', '/v1/notifications', { token: await tokenDe('nova'), payload: corpo });
  assert.equal(nova.s, 403, JSON.stringify(nova.b));
  assert.equal(await p.notification.count({ where: { userId: 'alvo' } }), 0);
  const velho = await pedir('POST', '/v1/notifications', { token: await tokenDe('dev-velho'), payload: corpo });
  assert.equal(velho.s, 201, JSON.stringify(velho.b));
  assert.equal(await p.notification.count({ where: { userId: 'alvo' } }), 1);
});

// ── os três cadastros da equipe, pelo corpo que as telas mandam hoje ──
for (const papel of ['support', 'developer', 'admin']) {
  test(`Suporte, Adicionar membro (${papel}): conta, Profile, membership com o mesmo papel, e o runtime aceita o JWT novo`, async () => {
    const reg = await registrar('op@x.test');
    assert.equal(reg.s, 201, JSON.stringify(reg.b));
    const adm = await tokenDe('s-adm');
    const perfil = await pedir('POST', '/r/portal-suporte/admin/membros', { token: adm, payload: { email: 'op@x.test', nome: 'Operador', role: papel } });
    assert.ok(perfil.s >= 200 && perfil.s < 300, JSON.stringify(perfil));
    const uid = String(perfil.b.data?.user_id || '');
    assert.equal(uid, reg.b.user.id);
    const mem = await pedir('POST', '/v1/apps/portal-suporte/members', { token: adm, payload: { userId: uid, role: papel } });
    assert.ok(mem.s >= 200 && mem.s < 300, JSON.stringify(mem));
    assert.equal((await p.appMembership.findUnique({ where: { userId_appId: { userId: uid, appId: SUP } } }))?.role, papel);
    const ficha = (await p.modelRecord.findMany({ where: { appId: SUP, modelName: 'portal-suporte-Profile' } })).find((r) => r.data.id === uid);
    assert.equal(ficha?.data.role, papel);
    const eu = await pedir('GET', '/r/portal-suporte/auth/me', { token: await tokenDe('op') });
    assert.notEqual(eu.b?.error, SEM_ACESSO, JSON.stringify(eu));
    assert.equal(eu.s, 200, JSON.stringify(eu));
    assert.deepEqual(await papeisNoBanco('op@x.test'), ['user']);
  });
}

test('CRM, Usuários do CRM: conta, Profile, membership (user), e o runtime aceita o JWT novo', async () => {
  const reg = await registrar('vend@x.test');
  assert.equal(reg.s, 201, JSON.stringify(reg.b));
  const uid = reg.b.user.id;
  const adm = await tokenDe('c-adm');
  const perfil = await pedir('POST', '/r/portal-crm/equipe/membro', { token: adm, payload: { id: uid, email: 'vend@x.test', name: 'Vendedor', role: 'vendedor', phone: '', active: true } });
  assert.ok(perfil.s >= 200 && perfil.s < 300, JSON.stringify(perfil));
  const mem = await pedir('POST', '/v1/apps/portal-crm/members', { token: adm, payload: { userId: uid, role: 'user' } });
  assert.ok(mem.s >= 200 && mem.s < 300, JSON.stringify(mem));
  assert.equal((await p.appMembership.findUnique({ where: { userId_appId: { userId: uid, appId: CRM } } }))?.role, 'user');
  const lista = await pedir('GET', '/r/portal-crm/profiles', { token: await tokenDe('vend') });
  assert.notEqual(lista.b?.error, SEM_ACESSO, JSON.stringify(lista));
  assert.equal(lista.s, 200, JSON.stringify(lista));
});

test('Horas, Usuários: conta, StaffProfile, membership com o papel do Horas, e o runtime aceita o JWT novo', async () => {
  const reg = await registrar('colab@x.test');
  assert.equal(reg.s, 201, JSON.stringify(reg.b));
  const uid = reg.b.user.id;
  const adm = await tokenDe('g-adm');
  const perfil = await pedir('POST', '/r/portal-horas/users', { token: adm, payload: { email: 'colab@x.test', fullName: 'Colaborador', role: 'user', active: true, canLogProject: true, trocar_senha: false } });
  assert.ok(perfil.s >= 200 && perfil.s < 300, JSON.stringify(perfil));
  const mem = await pedir('POST', '/v1/apps/portal-horas/members', { token: adm, payload: { userId: uid, role: 'user' } });
  assert.ok(mem.s >= 200 && mem.s < 300, JSON.stringify(mem));
  assert.equal((await p.appMembership.findUnique({ where: { userId_appId: { userId: uid, appId: HORAS } } }))?.role, 'user');
  const eu = await pedir('GET', '/r/portal-horas/users/me', { token: await tokenDe('colab') });
  assert.notEqual(eu.b?.error, SEM_ACESSO, JSON.stringify(eu));
  assert.equal(eu.s, 200, JSON.stringify(eu));
});

// ── a tela pública, sem membership: igual antes e depois ──
test('tela pública: conta nova sem membership recebe 403 no runtime, como a developer antiga sem membership', async () => {
  assert.equal((await registrar('pub@x.test')).s, 201);
  const corpo = { code: 'ABCD1234', phone: '11999990000' };
  const nova = await pedir('POST', '/r/portal-suporte/auth/convite/resgatar', { token: await tokenDe('pub'), payload: corpo });
  assert.equal(nova.s, 403, JSON.stringify(nova));
  assert.equal(nova.b.error, SEM_ACESSO);
  const velho = await pedir('POST', '/r/portal-suporte/auth/convite/resgatar', { token: await tokenDe('dev-velho'), payload: corpo });
  assert.equal(velho.s, 403, JSON.stringify(velho));
  assert.equal(velho.b.error, SEM_ACESSO);
});

test('sentinela: o arquivo foi avaliado até o fim', () => {
  assert.ok(true);
});
