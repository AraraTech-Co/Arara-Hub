// Quem grava ou apaga segredo do app e quem revoga as chaves (revokeOthers), pela API real.
//   POST /v1/apps/:slug/secrets · DELETE /v1/apps/:slug/secrets/:name · POST /v1/apps/:slug/keys
// Exige banco local chamado cad_teste (o teste apaga tabelas). Sem ele, REPROVA.
//   DATABASE_URL=postgresql://...@127.0.0.1:PORTA/cad_teste node --import tsx --test scripts/testes/segredos-e-revoke-real.test.mjs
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
const { appRoutes } = await import('../../src/modules/apps/routes.ts');
const { appSecretRoutes } = await import('../../src/modules/app-secrets/routes.ts');
const C = await import('../../src/lib/crypto.ts');
const S = await import('../../src/lib/app-secrets.ts');

const p = new PrismaClient();
const f = Fastify();
before(async () => {
  f.decorate('prisma', p);
  f.decorateRequest('actor', undefined);
  await f.register(appRoutes, { prefix: '/v1/apps' });
  await f.register(appSecretRoutes, { prefix: '/v1/apps' });
});
after(async () => { await f.close(); await p.$disconnect(); });

const APP = 'app-a', SLUG = 'app-a';
// quem → [papel global, papel da membership no app (null = sem vínculo)]
const PESSOAS = {
  'g-admin': ['admin', null],
  'g-master': ['master', null], // escolha: master global fica fora da regra (mais estrito que a 0.2)
  'g-master-membro': ['master', 'member'],
  'dono': ['user', null],
  'm-admin': ['user', 'admin'],
  'm-owner': ['user', 'owner'],
  'm-member': ['user', 'member'],
  'm-user': ['user', 'user'],
  'sem': ['user', null],
};
let H, k0;

beforeEach(async () => {
  await p.$executeRawUnsafe('TRUNCATE users, roles, apps CASCADE');
  const papeis = {};
  for (const n of ['user', 'admin', 'master']) papeis[n] = await p.role.create({ data: { name: n } });
  for (const [id, [papel]] of Object.entries(PESSOAS)) {
    await p.user.create({ data: { id, email: id + '@x.test', passwordHash: 'x', roles: { create: [{ roleId: papeis[papel].id }] } } });
  }
  await p.app.create({ data: { id: APP, slug: SLUG, name: SLUG, ownerId: 'dono' } });
  H = {};
  for (const [id, [, m]] of Object.entries(PESSOAS)) {
    if (m) await p.appMembership.create({ data: { userId: id, appId: APP, role: m } });
    H[id] = { authorization: 'Bearer ' + (await C.signAccessToken({ sub: id, email: id + '@x.test', sv: C.seloDaSenha((await p.user.findUnique({ where: { id: id } })).passwordHash) })) };
  }
  for (const [nome, scopes] of [['comum', C.appScopes(SLUG)], ['maquina', C.machineAppScopes(SLUG)]]) {
    const k = C.generateApiKey();
    await p.apiKey.create({ data: { appId: APP, name: nome, prefix: k.prefix, keyHash: k.hash, scopes } });
    H['chave-' + nome] = { 'x-api-key': k.raw };
  }
  H['sem-credencial'] = {};
  const e = S.encryptSecret('velho');
  await p.appSecret.create({ data: { appId: APP, name: 'tok', ciphertext: e.ciphertext, iv: e.iv, authTag: e.authTag, serverOnly: true, createdBy: 'dono' } });
  k0 = await chaves();
});

const valorDe = async (name) => {
  const r = await p.appSecret.findUnique({ where: { appId_name: { appId: APP, name } } });
  return r ? S.decryptSecret(r) : null;
};
const chaves = async () => (await p.apiKey.findMany({ where: { appId: APP }, orderBy: { id: 'asc' } })).map((k) => `${k.id}:${k.revokedAt ? 'R' : 'A'}`);
const chamar = async (method, url, headers, payload) => {
  const r = await f.inject({ method, url, headers, payload });
  let b; try { b = r.json(); } catch { b = r.body; }
  return { s: r.statusCode, b };
};

const PODE = ['g-admin', 'dono', 'm-admin', 'm-owner'];
const NAO = [['g-master', 403], ['g-master-membro', 403], ['m-member', 403], ['m-user', 403], ['sem', 403], ['chave-comum', 403], ['chave-maquina', 403], ['sem-credencial', 401]];

for (const quem of PODE) {
  test(`POST /secrets: ${quem} grava`, async () => {
    const r = await chamar('POST', `/v1/apps/${SLUG}/secrets`, H[quem], { name: 'tok', value: 'novo' });
    assert.equal(r.s, 201, JSON.stringify(r.b));
    assert.equal(await valorDe('tok'), 'novo');
  });
  test(`DELETE /secrets: ${quem} apaga`, async () => {
    const r = await chamar('DELETE', `/v1/apps/${SLUG}/secrets/tok`, H[quem]);
    assert.equal(r.s, 204, JSON.stringify(r.b));
    assert.equal(await valorDe('tok'), null);
  });
  test(`POST /keys revokeOthers: ${quem} revoga e cria`, async () => {
    const r = await chamar('POST', `/v1/apps/${SLUG}/keys`, H[quem], { revokeOthers: true });
    assert.equal(r.s, 201, JSON.stringify(r.b));
    const depois = await chaves();
    assert.equal(depois.length, k0.length + 1, 'uma chave nova');
    assert.equal(depois.filter((x) => x.endsWith(':A')).length, 1, 'só a nova ativa');
  });
}
for (const [quem, esperado] of NAO) {
  test(`POST /secrets: ${quem} = ${esperado}, sem gravar`, async () => {
    const r = await chamar('POST', `/v1/apps/${SLUG}/secrets`, H[quem], { name: 'tok', value: 'novo' });
    assert.equal(r.s, esperado, JSON.stringify(r.b));
    assert.equal(await valorDe('tok'), 'velho');
    assert.equal(await p.appSecret.count(), 1, 'nenhum segredo novo');
  });
  test(`DELETE /secrets: ${quem} = ${esperado}, sem apagar`, async () => {
    const r = await chamar('DELETE', `/v1/apps/${SLUG}/secrets/tok`, H[quem]);
    assert.equal(r.s, esperado, JSON.stringify(r.b));
    assert.equal(await valorDe('tok'), 'velho');
  });
  test(`POST /keys revokeOthers: ${quem} = ${esperado}, sem revogar nem criar`, async () => {
    const r = await chamar('POST', `/v1/apps/${SLUG}/keys`, H[quem], { revokeOthers: true });
    assert.equal(r.s, esperado, JSON.stringify(r.b));
    assert.deepEqual(await chaves(), k0);
  });
}
test('recusa do membro traz a frase em português', async () => {
  for (const [m, url, corpo] of [['POST', `/v1/apps/${SLUG}/secrets`, { name: 'tok', value: 'novo' }], ['DELETE', `/v1/apps/${SLUG}/secrets/tok`], ['POST', `/v1/apps/${SLUG}/keys`, { revokeOthers: true }]]) {
    const r = await chamar(m, url, H['m-member'], corpo);
    assert.match(String(r.b.error), /Só quem administra o app/);
  }
});
test('POST /secrets novo nome por membro: 403 e nada criado; por admin: criado', async () => {
  const r = await chamar('POST', `/v1/apps/${SLUG}/secrets`, H['m-member'], { name: 'outro', value: 'v' });
  assert.equal(r.s, 403);
  assert.equal(await valorDe('outro'), null);
  const c = await chamar('POST', `/v1/apps/${SLUG}/secrets`, H['m-admin'], { name: 'outro', value: 'v' });
  assert.equal(c.s, 201);
  assert.equal(await valorDe('outro'), 'v');
});
for (const quem of ['m-member', 'm-user', 'g-master-membro']) {
  test(`login: ${quem} emite chave simples (201) sem revogar as outras`, async () => {
    const r = await chamar('POST', `/v1/apps/${SLUG}/keys`, H[quem], { name: 'ui-client' });
    assert.equal(r.s, 201, JSON.stringify(r.b));
    const depois = await chaves();
    assert.equal(depois.length, k0.length + 1);
    assert.equal(depois.filter((x) => x.endsWith(':A')).length, k0.length + 1, 'as antigas seguem ativas');
  });
}
test('revokeOthers: false por membro é emissão simples', async () => {
  const r = await chamar('POST', `/v1/apps/${SLUG}/keys`, H['m-member'], { revokeOthers: false });
  assert.equal(r.s, 201);
  assert.equal((await chaves()).filter((x) => x.endsWith(':A')).length, k0.length + 1);
});
test('GET /secrets segue para o membro (só nomes)', async () => {
  const r = await chamar('GET', `/v1/apps/${SLUG}/secrets`, H['m-member']);
  assert.equal(r.s, 200, JSON.stringify(r.b));
  assert.deepEqual(r.b.secrets.map((x) => x.name), ['tok']);
  assert.equal(JSON.stringify(r.b).includes('velho'), false);
});
test('machine continua só para admin global ou dono (m-admin recusado)', async () => {
  const r = await chamar('POST', `/v1/apps/${SLUG}/keys`, H['m-admin'], { machine: true });
  assert.equal(r.s, 403);
  assert.deepEqual(await chaves(), k0);
});
