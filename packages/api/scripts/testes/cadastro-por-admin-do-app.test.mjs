// Cadastro de conta na plataforma feito por quem administra o app.
//
// O QUE ESTE TESTE PROVA: a rota REAL `POST /v1/auth/register`, com o plugin de
// autenticação REAL e um Prisma falso, quando a chamada traz credencial
// (`Authorization` ou `x-api-key`):
//   - quem administra o app (admin global, dono, membership admin) cria a conta e
//     recebe 201 só com o `user`, sem os tokens da conta nova;
//   - a presença da credencial decide o caminho: JWT vencido ou inválido → 401;
//     chave de app → 403; sem `appSlug` → 400; app inexistente → 404; membro
//     comum ou admin de outro app → 403. Em nenhum desses casos a conta é criada,
//     e a resposta nunca traz token;
//   - `role`/`roles` no corpo são ignorados: a conta nasce só com `user`;
//   - conta que já existe → 409 para o admin.
// Sem credencial, o comportamento continua o de hoje (201 com tokens; 409).
// O QUE NÃO PROVA: banco de verdade (ver cadastro-nasce-user-real.test.mjs).
//
// Roda com: node --import tsx --test scripts/testes/cadastro-por-admin-do-app.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.JWT_SECRET ||= crypto.randomBytes(36).toString('base64');

const { default: Fastify } = await import('fastify');
const { default: fp } = await import('fastify-plugin');
const { authRoutes } = await import('../../src/modules/auth/routes.ts');
const { authPlugin } = await import('../../src/plugins/auth.ts');
const cr = await import('../../src/lib/crypto.ts');

const APP = { id: 'app-suporte', slug: 'portal-suporte', ownerId: 'u-dono', status: 'active', name: 'Suporte' };
const OUTRO_APP = { id: 'app-outro', slug: 'outro', ownerId: 'u-x', status: 'active', name: 'Outro' };
const CHAVE = 'sk_test_chave_do_app';

/** Pessoas que já existem. `papeis` = papéis da plataforma; `membro` = papel no app. */
const PESSOAS = {
  'u-adm': { papeis: ['admin'] },
  'u-dono': { papeis: ['user'] },
  'u-ma': { papeis: ['user'], membro: { [APP.id]: 'admin' } },
  'u-mu': { papeis: ['user'], membro: { [APP.id]: 'user' } },
  'u-ms': { papeis: ['user'], membro: { [APP.id]: 'support' } },
  'u-outro-adm': { papeis: ['user'], membro: { [OUTRO_APP.id]: 'admin' } },
};

function banco() {
  const chamadas = [];
  const usuarios = new Map(Object.keys(PESSOAS).map((id) => [id, { id, email: id + '@x.com', name: id, status: 'active', passwordHash: 'hash-' + id }]));
  usuarios.set('u-existente', { id: 'u-existente', email: 'existente@x.com', name: 'Já existe', status: 'active', passwordHash: 'hash-e' });
  const papelDe = new Map(Object.entries(PESSOAS).map(([id, p]) => [id, p.papeis]));
  const criados = [];
  const reg = (n) => chamadas.push(n);
  const prisma = {
    user: {
      findUnique: async ({ where }) => {
        reg('user.findUnique');
        if (where.id) return usuarios.get(where.id) || null;
        return [...usuarios.values()].find((u) => u.email === where.email) || null;
      },
      create: async ({ data }) => {
        reg('user.create');
        const id = 'u-novo-' + (criados.length + 1);
        const u = { id, email: data.email, name: data.name, status: 'active', passwordHash: data.passwordHash };
        criados.push({ ...data, id });
        usuarios.set(id, u);
        papelDe.set(id, (data.roles?.create || []).map((r) => r.roleId === 'r-user' ? 'user' : 'OUTRO:' + r.roleId));
        return u;
      },
    },
    role: { findUnique: async ({ where }) => { reg('role.findUnique'); return where.name === 'user' ? { id: 'r-user', name: 'user' } : null } },
    userRole: {
      findMany: async ({ where }) => {
        reg('userRole.findMany');
        return (papelDe.get(where.userId) || []).map((name) => ({ role: { name, permissions: [] } }));
      },
    },
    appMembership: {
      findMany: async ({ where }) => {
        reg('appMembership.findMany');
        return Object.keys(PESSOAS[where.userId]?.membro || {}).map((appId) => ({ appId }));
      },
      findUnique: async ({ where }) => {
        reg('appMembership.findUnique');
        const papel = PESSOAS[where.userId_appId.userId]?.membro?.[where.userId_appId.appId];
        return papel ? { role: papel } : null;
      },
    },
    app: {
      findUnique: async ({ where }) => {
        reg('app.findUnique');
        return [APP, OUTRO_APP].find((a) => a.slug === where.slug) || null;
      },
    },
    apiKey: {
      findFirst: async ({ where }) => {
        reg('apiKey.findFirst');
        return where.keyHash === cr.hashApiKey(CHAVE) ? { id: 'k1', appId: APP.id, app: { ...APP }, scopes: ['app:portal-suporte:*'] } : null;
      },
      update: async () => { reg('apiKey.update'); return null },
    },
    refreshToken: { create: async () => { reg('refreshToken.create'); return {} } },
  };
  return { prisma, chamadas, criados };
}

async function servidor() {
  const b = banco();
  const app = Fastify({ logger: false });
  // O plugin de auth depende do plugin 'prisma': o falso tem o mesmo nome.
  await app.register(fp(async (f) => { f.decorate('prisma', b.prisma) }, { name: 'prisma' }));
  await app.register(authPlugin);
  await app.register(authRoutes, { prefix: '/v1/auth' });
  await app.ready();
  return { app, ...b };
}

const jwtDe = async (id, exp) => cr.signAccessToken({ sub: id, email: id + '@x.com', sv: cr.seloDaSenha('hash-' + id) }, exp);
const corpo = (extra = {}) => ({ email: 'novo@x.com', password: 'senha-boa-123', name: 'Pessoa Nova', ...extra });

async function cadastrar(headers, payload) {
  const { app, criados, chamadas } = await servidor();
  const r = await app.inject({ method: 'POST', url: '/v1/auth/register', headers, payload });
  let json = null;
  try { json = r.json(); } catch {}
  return { status: r.statusCode, json, criados, chamadas, texto: r.body };
}

const semToken = (r) => !/"token"|"refreshToken"/.test(r.texto);

for (const [quem, id] of [['admin global', 'u-adm'], ['dono do app', 'u-dono'], ['membership admin', 'u-ma']]) {
  test(`${quem} cria a conta: 201 só com o user, sem tokens da conta nova`, async () => {
    const r = await cadastrar({ authorization: 'Bearer ' + (await jwtDe(id)) }, corpo({ appSlug: APP.slug }));
    assert.equal(r.status, 201, r.texto);
    assert.equal(r.criados.length, 1);
    assert.deepEqual(Object.keys(r.json).sort(), ['user']);
    assert.equal(r.json.user.email, 'novo@x.com');
    assert.ok(r.json.user.id);
    assert.ok(semToken(r), r.texto);
    assert.equal(r.chamadas.filter((c) => c === 'refreshToken.create').length, 0);
  });
}

for (const [quem, id] of [['membro user', 'u-mu'], ['membro support', 'u-ms'], ['admin de outro app', 'u-outro-adm']]) {
  test(`${quem}: 403 sem criar`, async () => {
    const r = await cadastrar({ authorization: 'Bearer ' + (await jwtDe(id)) }, corpo({ appSlug: APP.slug }));
    assert.equal(r.status, 403, r.texto);
    assert.equal(r.criados.length, 0);
    assert.ok(semToken(r));
  });
}

test('JWT vencido: 401, sem criar e sem token na resposta', async () => {
  const vencido = await jwtDe('u-adm', Math.floor(Date.now() / 1000) - 60);
  const r = await cadastrar({ authorization: 'Bearer ' + vencido }, corpo({ appSlug: APP.slug }));
  assert.equal(r.status, 401, r.texto);
  assert.equal(r.criados.length, 0);
  assert.ok(semToken(r), r.texto);
});

test('JWT inválido: 401, sem criar e sem token na resposta', async () => {
  const r = await cadastrar({ authorization: 'Bearer isto-nao-e-jwt' }, corpo({ appSlug: APP.slug }));
  assert.equal(r.status, 401, r.texto);
  assert.equal(r.criados.length, 0);
  assert.ok(semToken(r), r.texto);
});

test('JWT vencido SEM appSlug: continua 401 (não cai no caminho anônimo)', async () => {
  const vencido = await jwtDe('u-adm', Math.floor(Date.now() / 1000) - 60);
  const r = await cadastrar({ authorization: 'Bearer ' + vencido }, corpo());
  assert.equal(r.status, 401, r.texto);
  assert.equal(r.criados.length, 0);
  assert.ok(semToken(r), r.texto);
});

test('chave de app inválida: 401 sem criar', async () => {
  const r = await cadastrar({ 'x-api-key': 'sk_test_outra' }, corpo({ appSlug: APP.slug }));
  assert.equal(r.status, 401, r.texto);
  assert.equal(r.criados.length, 0);
  assert.ok(semToken(r));
});

test('chave de app válida: 403 sem criar', async () => {
  const r = await cadastrar({ 'x-api-key': CHAVE }, corpo({ appSlug: APP.slug }));
  assert.equal(r.status, 403, r.texto);
  assert.equal(r.criados.length, 0);
  assert.ok(semToken(r));
});

test('admin sem appSlug: 400 sem criar', async () => {
  const r = await cadastrar({ authorization: 'Bearer ' + (await jwtDe('u-adm')) }, corpo());
  assert.equal(r.status, 400, r.texto);
  assert.equal(r.criados.length, 0);
  assert.ok(semToken(r));
});

test('admin com app inexistente: 404 sem criar', async () => {
  const r = await cadastrar({ authorization: 'Bearer ' + (await jwtDe('u-adm')) }, corpo({ appSlug: 'nao-existe' }));
  assert.equal(r.status, 404, r.texto);
  assert.equal(r.criados.length, 0);
  assert.ok(semToken(r));
});

test('role/roles no corpo do admin são ignorados: a conta nasce só com user', async () => {
  const r = await cadastrar({ authorization: 'Bearer ' + (await jwtDe('u-adm')) },
    corpo({ appSlug: APP.slug, role: 'admin', roles: [{ roleId: 'r-admin' }, 'admin'] }));
  assert.equal(r.status, 201, r.texto);
  assert.equal(r.criados.length, 1);
  assert.deepEqual(r.criados[0].roles, { create: [{ roleId: 'r-user' }] });
  assert.equal('role' in r.criados[0], false);
});

test('conta que já existe: 409 para o admin, sem criar', async () => {
  const r = await cadastrar({ authorization: 'Bearer ' + (await jwtDe('u-adm')) }, corpo({ appSlug: APP.slug, email: 'existente@x.com' }));
  assert.equal(r.status, 409, r.texto);
  assert.equal(r.criados.length, 0);
});

test('contraste: sem credencial continua como hoje (201 com tokens)', async () => {
  const r = await cadastrar({}, corpo());
  assert.equal(r.status, 201, r.texto);
  assert.equal(r.criados.length, 1);
  assert.ok(typeof r.json.token === 'string' && r.json.token.length > 0);
  assert.ok(typeof r.json.refreshToken === 'string');
});

test('contraste: sem credencial e e-mail existente continua 409', async () => {
  const r = await cadastrar({}, corpo({ email: 'existente@x.com' }));
  assert.equal(r.status, 409, r.texto);
  assert.equal(r.criados.length, 0);
});
