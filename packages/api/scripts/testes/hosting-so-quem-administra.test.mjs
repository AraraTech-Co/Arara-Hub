// Hosting embutido: só quem administra o app opera a infraestrutura, e em
// produção o hosting nasce desligado.
//
// O QUE ESTE TESTE PROVA: as rotas REAIS de hosting (registradas num Fastify com
// Prisma falso e o ator já resolvido, como o plugin de auth faz) recusam com 403
// o upload, o start, o stop e a remoção para membro comum e chave de app, e
// deixam passar admin global, dono e membership `admin`. A leitura do estado
// continua aberta a quem acessa o app. Com hosting desligado, as rotas e o proxy
// respondem 410, e produção sem `DISABLE_APP_HOSTING=0` conta como desligado.
// O app falso não tem artefato: quem passa da guarda recebe 404, quem não passa
// recebe 403, e nenhum processo de host é iniciado.
//
// Roda com: node --import tsx --test scripts/testes/hosting-so-quem-administra.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET ||= (await import('node:crypto')).randomBytes(36).toString('base64');

const { default: Fastify } = await import('fastify');
const { default: multipart } = await import('@fastify/multipart');
const hosting = await import('../../src/modules/hosting/routes.ts');

const APP = { id: 'app1', slug: 'portal-x', ownerId: 'dono', status: 'active', hosting: null };

const pessoa = (id, { roles = [], membro = true } = {}) => ({
  type: 'user', user: { id, email: id + '@x.com' }, roles, permissions: [], memberAppIds: membro ? [APP.id] : [],
});
const ATORES = {
  admin_global: pessoa('adm', { roles: ['admin'], membro: false }),
  dono: pessoa('dono'),
  membro_admin: pessoa('ma'),
  membro_user: pessoa('mu'),
  membro_support: pessoa('ms'),
  de_fora: pessoa('fora', { membro: false }),
  chave_do_app: { type: 'apiKey', apiKeyId: 'k1', appId: APP.id, appSlug: APP.slug, ownerId: 'dono', scopes: [`app:${APP.slug}:*`] },
};
const PAPEL = { ma: 'admin', mu: 'user', ms: 'support' };

async function servidor(env = {}) {
  const antes = { NODE_ENV: process.env.NODE_ENV, DISABLE_APP_HOSTING: process.env.DISABLE_APP_HOSTING };
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  const consultas = [];
  const prisma = {
    app: { findUnique: async () => { consultas.push('app.findUnique'); return { ...APP } } },
    appMembership: {
      findUnique: async ({ where }) => {
        consultas.push('appMembership.findUnique');
        const papel = PAPEL[where.userId_appId.userId];
        return papel ? { role: papel } : null;
      },
    },
    appHosting: { delete: async () => { consultas.push('appHosting.delete'); return null } },
  };
  const app = Fastify({ logger: false });
  app.decorate('prisma', prisma);
  await app.register(multipart);
  app.addHook('preHandler', async (request) => {
    const quem = request.headers['x-ator'];
    if (quem) request.actor = ATORES[quem];
  });
  await app.register(hosting.hostingRoutes, { prefix: '/v1/apps' });
  await app.register(hosting.hostingProxyRoutes, { prefix: '/h' });
  await app.ready();
  for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  return { app, consultas };
}

const LIGADO = { NODE_ENV: 'test', DISABLE_APP_HOSTING: undefined };
const OPERACOES = [
  ['POST', '/v1/apps/portal-x/hosting/start'],
  ['POST', '/v1/apps/portal-x/hosting/stop'],
  ['DELETE', '/v1/apps/portal-x/hosting'],
];

async function chamar(app, metodo, url, ator) {
  const headers = ator ? { 'x-ator': ator } : {};
  return app.inject({ method: metodo, url, headers });
}

for (const ator of ['membro_user', 'membro_support', 'chave_do_app', 'de_fora']) {
  test(`${ator}: start, stop e remoção recusados com 403`, async () => {
    const { app } = await servidor(LIGADO);
    for (const [m, u] of OPERACOES) {
      const r = await chamar(app, m, u, ator);
      assert.equal(r.statusCode, 403, `${m} ${u}`);
    }
  });
  test(`${ator}: upload recusado com 403 antes de ler o arquivo`, async () => {
    const { app } = await servidor(LIGADO);
    const r = await app.inject({
      method: 'POST', url: '/v1/apps/portal-x/hosting',
      headers: { 'x-ator': ator, 'content-type': 'multipart/form-data; boundary=XX' },
      payload: '--XX\r\nContent-Disposition: form-data; name="file"; filename="a.zip"\r\nContent-Type: application/zip\r\n\r\nPK\u0003\u0004abc\r\n--XX--\r\n',
    });
    assert.equal(r.statusCode, 403);
  });
}

for (const ator of ['admin_global', 'dono', 'membro_admin']) {
  test(`${ator}: passa da guarda em start, stop e remoção`, async () => {
    const { app } = await servidor(LIGADO);
    for (const [m, u] of OPERACOES) {
      const r = await chamar(app, m, u, ator);
      assert.equal(r.statusCode, 404, `${m} ${u}: ${r.body}`); // sem artefato: passou da guarda
    }
  });
}

test('upload: admin do app passa da guarda (o arquivo vazio é recusado depois)', async () => {
  const { app } = await servidor(LIGADO);
  const r = await app.inject({
    method: 'POST', url: '/v1/apps/portal-x/hosting',
    headers: { 'x-ator': 'membro_admin', 'content-type': 'multipart/form-data; boundary=XX' },
    payload: '--XX\r\nContent-Disposition: form-data; name="file"; filename="a.zip"\r\nContent-Type: application/zip\r\n\r\n\r\n--XX--\r\n',
  });
  assert.equal(r.statusCode, 400);
  assert.match(r.body, /Empty upload/);
});

test('a recusa traz a mensagem de quem administra o app', async () => {
  const { app } = await servidor(LIGADO);
  const r = await chamar(app, 'POST', '/v1/apps/portal-x/hosting/start', 'membro_user');
  assert.match(r.body, /Só quem administra o app/);
});

test('leitura do estado continua com quem acessa o app', async () => {
  const { app } = await servidor(LIGADO);
  assert.equal((await chamar(app, 'GET', '/v1/apps/portal-x/hosting', 'membro_user')).statusCode, 404);
  assert.equal((await chamar(app, 'GET', '/v1/apps/portal-x/hosting', 'de_fora')).statusCode, 403);
});

test('hostingDesligado: as combinações de ambiente', () => {
  const d = hosting.hostingDesligado;
  assert.equal(d({ DISABLE_APP_HOSTING: '1' }), true);
  assert.equal(d({ NODE_ENV: 'production' }), true);
  assert.equal(d({ NODE_ENV: 'production', DISABLE_APP_HOSTING: '' }), true);
  assert.equal(d({ NODE_ENV: 'production', DISABLE_APP_HOSTING: '0' }), false);
  assert.equal(d({ NODE_ENV: 'development' }), false);
  assert.equal(d({}), false);
});

test('produção sem a flag: rotas e proxy respondem 410, sem consultar o banco', async () => {
  const { app, consultas } = await servidor({ NODE_ENV: 'production', DISABLE_APP_HOSTING: undefined });
  for (const [m, u] of [...OPERACOES, ['POST', '/v1/apps/portal-x/hosting'], ['GET', '/v1/apps/portal-x/hosting'], ['GET', '/h/portal-x/']]) {
    const r = await chamar(app, m, u, 'admin_global');
    assert.equal(r.statusCode, 410, `${m} ${u}`);
  }
  assert.deepEqual(consultas, []);
});

test('DISABLE_APP_HOSTING=1 fora de produção também desliga', async () => {
  const { app } = await servidor({ NODE_ENV: 'development', DISABLE_APP_HOSTING: '1' });
  assert.equal((await chamar(app, 'POST', '/v1/apps/portal-x/hosting/start', 'admin_global')).statusCode, 410);
});

test('a restauração de hosts no boot também respeita o hosting desligado', async () => {
  // A restauração roda só no boot, com banco: aqui se confere a condição escrita
  // no server.ts (sem comentários), que é o que decide se ela roda.
  const fs = await import('node:fs');
  const path = await import('node:path');
  const codigo = fs.readFileSync(path.resolve(import.meta.dirname, '../../src/server.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1');
  const linha = codigo.split('\n').filter((l) => l.includes("DISABLE_HOSTING_RESTORE === '1'"));
  assert.equal(linha.length, 1);
  assert.match(linha[0], /\|\|\s*hostingDesligado\(\)/);
});
