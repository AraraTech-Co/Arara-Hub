// Quem dá e tira acesso a um app na plataforma, pela API real.
//   GET    /v1/apps/:slug/members
//   POST   /v1/apps/:slug/members          { userId, role }
//   DELETE /v1/apps/:slug/members/:userId
// É o caminho do campo "Faturamento" em Membros → Editar membro do Suporte
// (app `faturamento`, papel `user`). Só o dono do app ou quem tem membership
// `admin` nele administra; papel global e papel em outro app não contam.
// Exige banco local chamado cad_teste (o teste apaga tabelas). Sem ele, REPROVA.
//   DATABASE_URL=postgresql://...@127.0.0.1:PORTA/cad_teste node --import tsx --test scripts/testes/membros-do-app-real.test.mjs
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
const C = await import('../../src/lib/crypto.ts');

const p = new PrismaClient();
const f = Fastify();
before(async () => {
  f.decorate('prisma', p);
  f.decorateRequest('actor', undefined);
  await f.register(appRoutes, { prefix: '/v1/apps' });
});
after(async () => { await f.close(); await p.$disconnect(); });

const FAT = 'app-fat', SUP = 'app-sup';
const hash0 = await C.hashPassword('senha-qualquer-1');

// quem → [papel global, memberships {app: papel}]
const PESSOAS = {
  'u-dono': ['user', {}], // dono do app faturamento
  'u-adm-fat': ['user', { [FAT]: 'admin' }],
  'u-user-fat': ['user', { [FAT]: 'user' }],
  'u-dev-fat': ['user', { [FAT]: 'developer' }],
  'g-admin': ['admin', {}], // admin global, sem nada no app
  's-master': ['user', { [SUP]: 'admin' }], // administra o Suporte, não o Faturamento
  'alvo': ['user', { [SUP]: 'member' }],
  'ja-admin': ['user', { [FAT]: 'admin' }], // já é admin do Faturamento
};
let jwt, chaveFat, chaveSup;

beforeEach(async () => {
  await p.$executeRawUnsafe('TRUNCATE users, roles, apps CASCADE');
  const papeis = {};
  for (const n of ['user', 'developer', 'admin', 'master']) papeis[n] = await p.role.create({ data: { name: n } });
  for (const [id, [papel]] of Object.entries(PESSOAS)) {
    await p.user.create({ data: { id, email: id + '@x.test', name: id, passwordHash: hash0, roles: { create: [{ roleId: papeis[papel].id }] } } });
  }
  await p.app.create({ data: { id: FAT, slug: 'faturamento', name: 'Faturamento', ownerId: 'u-dono' } });
  await p.app.create({ data: { id: SUP, slug: 'portal-suporte', name: 'Suporte', ownerId: 's-master' } });
  jwt = {};
  for (const [id, [, ms]] of Object.entries(PESSOAS)) {
    for (const [appId, role] of Object.entries(ms)) await p.appMembership.create({ data: { userId: id, appId, role } });
    jwt[id] = { authorization: 'Bearer ' + (await C.signAccessToken({ sub: id, email: id + '@x.test', sv: C.seloDaSenha(hash0) })) };
  }
  for (const [appId, slug] of [[FAT, 'faturamento'], [SUP, 'portal-suporte']]) {
    const k = C.generateApiKey();
    await p.apiKey.create({ data: { appId, name: 'comum', prefix: k.prefix, keyHash: k.hash, scopes: C.appScopes(slug) } });
    if (appId === FAT) chaveFat = { 'x-api-key': k.raw }; else chaveSup = { 'x-api-key': k.raw };
  }
});

const chamar = async (method, url, headers, payload) => {
  const r = await f.inject({ method, url, headers, ...(payload !== undefined ? { payload } : {}) });
  let b; try { b = r.json(); } catch { b = r.body; }
  return { s: r.statusCode, b };
};
const ler = (h, slug = 'faturamento') => chamar('GET', `/v1/apps/${slug}/members`, h);
const dar = (h, userId = 'alvo', role = 'user', slug = 'faturamento') => chamar('POST', `/v1/apps/${slug}/members`, h, { userId, role });
const tirar = (h, userId = 'ja-admin', slug = 'faturamento') => chamar('DELETE', `/v1/apps/${slug}/members/${userId}`, h);
// Todas as memberships, de todos os apps, como texto: "não gravou" compara isto inteiro.
const foto = async () => JSON.stringify(
  (await p.appMembership.findMany({ select: { userId: true, appId: true, role: true } }))
    .map((m) => `${m.appId}|${m.userId}|${m.role}`).sort(),
);
const papelNoFat = async (userId) => (await p.appMembership.findUnique({ where: { userId_appId: { userId, appId: FAT } } }))?.role ?? null;

// ── Sem pessoa: 401, nada gravado ──
const SEM_PESSOA = [
  ['sem credencial', () => ({}), 401],
  ['token inválido', () => ({ authorization: 'Bearer nao.e.um.token' }), 401],
  ['chave do app Faturamento', () => chaveFat, 403],
  ['chave do app Suporte', () => chaveSup, 403],
];
for (const [nome, h, esperado] of SEM_PESSOA) {
  test(`sem pessoa (${nome}): GET, POST e DELETE recusados sem gravar`, async () => {
    const antes = await foto();
    for (const r of [await ler(h()), await dar(h()), await tirar(h())]) {
      assert.equal(r.s, esperado, JSON.stringify(r.b));
      assert.equal(r.b && r.b.members, undefined, 'não devolve a lista');
      if (esperado === 403) assert.match(String(r.b.error), /Only user JWT/);
    }
    assert.equal(await foto(), antes, 'nada gravado');
  });
}

// ── Quem não administra o Faturamento: 403, nada gravado ──
for (const quem of ['u-user-fat', 'u-dev-fat', 'g-admin', 's-master', 'alvo']) {
  test(`${quem} não administra o Faturamento: 403 sem gravar`, async () => {
    const antes = await foto();
    for (const r of [await ler(jwt[quem]), await dar(jwt[quem]), await dar(jwt[quem], quem, 'admin'), await tirar(jwt[quem])]) {
      assert.equal(r.s, 403, JSON.stringify(r.b));
      assert.match(String(r.b.error), /app owner or admin membership/);
    }
    assert.equal(await foto(), antes, 'nada gravado');
    assert.equal(await papelNoFat('alvo'), null);
    assert.equal(await papelNoFat('ja-admin'), 'admin', 'quem já era membro continua igual');
  });
}

test('administrar outro app não vale aqui: s-master grava no Suporte, não no Faturamento', async () => {
  const noSup = await dar(jwt['s-master'], 'u-dono', 'user', 'portal-suporte');
  assert.equal(noSup.s, 200, JSON.stringify(noSup.b)); // a credencial funciona
  const antes = await foto();
  assert.equal((await dar(jwt['s-master'])).s, 403);
  assert.equal(await foto(), antes);
});

// ── Contraste: quem administra grava ──
for (const quem of ['u-dono', 'u-adm-fat']) {
  test(`${quem} dá acesso com papel user, lê e tira`, async () => {
    const d = await dar(jwt[quem]);
    assert.equal(d.s, 200, JSON.stringify(d.b));
    assert.deepEqual(d.b, { member: { userId: 'alvo', email: 'alvo@x.test', name: 'alvo', role: 'user' } });
    assert.equal(await papelNoFat('alvo'), 'user', 'gravou');
    const l = await ler(jwt[quem]);
    assert.equal(l.s, 200);
    assert.deepEqual(l.b.members.map((m) => `${m.userId}:${m.role}`).sort(), ['alvo:user', 'ja-admin:admin', 'u-adm-fat:admin', 'u-dev-fat:developer', 'u-user-fat:user']);
    const t = await tirar(jwt[quem], 'alvo');
    assert.equal(t.s, 200, JSON.stringify(t.b));
    assert.equal(await papelNoFat('alvo'), null, 'tirou');
    assert.equal(await papelNoFat('ja-admin'), 'admin', 'não mexeu em outro membro');
    assert.equal(await papelNoFat('u-dono'), null, 'o dono não vira membro');
  });
}

test('o POST é upsert: regravar com user rebaixa um admin (por isso a tela nunca regrava quem já é membro)', async () => {
  const r = await dar(jwt['u-dono'], 'ja-admin', 'user');
  assert.equal(r.s, 200);
  assert.equal(await papelNoFat('ja-admin'), 'user');
});

test('tirar quem não é membro: 404, nada gravado', async () => {
  const antes = await foto();
  const r = await tirar(jwt['u-dono'], 'alvo');
  assert.equal(r.s, 404);
  assert.match(String(r.b.error), /Membership not found/);
  assert.equal(await foto(), antes);
});

test('app que não existe: 404 nas três, nada gravado', async () => {
  const antes = await foto();
  for (const r of [await ler(jwt['u-dono'], 'nao-existe'), await dar(jwt['u-dono'], 'alvo', 'user', 'nao-existe'), await tirar(jwt['u-dono'], 'ja-admin', 'nao-existe')]) {
    assert.equal(r.s, 404);
    assert.match(String(r.b.error), /App not found/);
  }
  assert.equal(await foto(), antes);
});

test('sentinela: a suíte inteira rodou', () => {});
