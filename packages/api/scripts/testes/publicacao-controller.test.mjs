// Publicação de controller pelo banco: nunca em produção.
//
// O QUE SE GARANTE:
//   - a regra: só fora de produção e com ALLOW_DB_CONTROLLER_PUBLISH=1;
//   - o boot (src/server.ts) com NODE_ENV=production e a flag em 1 sai com 1 e a
//     mensagem, ANTES dos plugins; com a flag em 0, ou fora de produção, passa
//     da conferência;
//   - a rota real PUT /:slug/modules/:name/routes responde 410 em produção mesmo
//     com a flag em 1 (sem consultar o banco), e fora de produção com a flag em 1
//     passa para a autenticação.
//
// Roda com: node --import tsx --test scripts/testes/publicacao-controller.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';

process.env.JWT_SECRET ||= randomBytes(36).toString('base64');
const API = path.resolve(import.meta.dirname, '../..');
// Carga tolerante: sem o módulo, os casos de regra falham por asserção e os de
// boot e rota rodam do mesmo jeito.
const P = await import('../../src/lib/publicacao-controller.ts').catch(() => null);

test('regra: a rota só atende fora de produção com a flag em 1', () => {
  assert.ok(P, 'src/lib/publicacao-controller.ts existe');
  const l = P.publicacaoDeControllerLigada;
  assert.equal(l({ ALLOW_DB_CONTROLLER_PUBLISH: '1', NODE_ENV: 'development' }), true);
  assert.equal(l({ ALLOW_DB_CONTROLLER_PUBLISH: ' 1 ' }), true);
  assert.equal(l({ ALLOW_DB_CONTROLLER_PUBLISH: '1', NODE_ENV: 'production' }), false);
  assert.equal(l({ ALLOW_DB_CONTROLLER_PUBLISH: '1', NODE_ENV: ' production ' }), false);
  assert.equal(l({ ALLOW_DB_CONTROLLER_PUBLISH: '0', NODE_ENV: 'development' }), false);
  assert.equal(l({ ALLOW_DB_CONTROLLER_PUBLISH: 'true' }), false);
  assert.equal(l({}), false);
});

test('regra: o boot recusa só produção com a flag em 1', () => {
  assert.ok(P, 'src/lib/publicacao-controller.ts existe');
  const m = P.motivoPublicacaoDeControllerEmProducao;
  assert.match(m({ ALLOW_DB_CONTROLLER_PUBLISH: '1', NODE_ENV: 'production' }) || '', /não é aceito em produção/);
  assert.match(m({ ALLOW_DB_CONTROLLER_PUBLISH: ' 1', NODE_ENV: 'production' }) || '', /não é aceito em produção/);
  assert.equal(m({ ALLOW_DB_CONTROLLER_PUBLISH: '0', NODE_ENV: 'production' }), null);
  assert.equal(m({ NODE_ENV: 'production' }), null);
  assert.equal(m({ ALLOW_DB_CONTROLLER_PUBLISH: '1', NODE_ENV: 'development' }), null);
});

function boot(extra) {
  const env = { ...process.env, APP_SECRETS_KEY: randomBytes(32).toString('base64'),
    DATABASE_URL: 'postgresql://ninguem@127.0.0.1:1/ninguem', PORT: '0', HOST: '127.0.0.1', ...extra };
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], { cwd: API, env });
    let saida = '';
    p.stdout.on('data', (d) => { saida += d; });
    p.stderr.on('data', (d) => { saida += d; });
    const t = setTimeout(() => { p.kill(); resolve({ codigo: 'rodando', saida }); }, 15_000);
    p.on('exit', (codigo) => { clearTimeout(t); resolve({ codigo, saida }); });
  });
}

test('boot: produção com a flag em 1 sai com 1 antes dos plugins', async () => {
  const r = await boot({ NODE_ENV: 'production', ALLOW_DB_CONTROLLER_PUBLISH: '1' });
  assert.equal(r.codigo, 1, r.saida);
  assert.match(r.saida, /ALLOW_DB_CONTROLLER_PUBLISH=1 não é aceito em produção/);
  assert.doesNotMatch(r.saida, /PrismaClient|ECONNREFUSED|plugin|Server listening/i, `parou depois dos plugins: ${r.saida}`);
});

test('boot: contraste, produção com a flag em 0 passa da conferência', async () => {
  const r = await boot({ NODE_ENV: 'production', ALLOW_DB_CONTROLLER_PUBLISH: '0' });
  assert.doesNotMatch(r.saida, /ALLOW_DB_CONTROLLER_PUBLISH/, r.saida);
  // Chegou aos plugins (banco inexistente na porta 1): passou da conferência.
  assert.match(r.saida, /prisma|ECONNREFUSED|plugin|listening/i, r.saida);
});

test('boot: contraste, desenvolvimento com a flag em 1 passa da conferência', async () => {
  const r = await boot({ NODE_ENV: 'development', ALLOW_DB_CONTROLLER_PUBLISH: '1' });
  assert.doesNotMatch(r.saida, /ALLOW_DB_CONTROLLER_PUBLISH/, r.saida);
  // Chegou aos plugins (banco inexistente na porta 1): passou da conferência.
  assert.match(r.saida, /prisma|ECONNREFUSED|plugin|listening/i, r.saida);
});

async function chamarRota(env) {
  const antes = { NODE_ENV: process.env.NODE_ENV, ALLOW_DB_CONTROLLER_PUBLISH: process.env.ALLOW_DB_CONTROLLER_PUBLISH };
  Object.assign(process.env, env);
  try {
    const { default: Fastify } = await import('fastify');
    const { moduleRoutes } = await import('../../src/modules/modules/routes.ts');
    const consultas = [];
    const prisma = new Proxy({}, { get: (_, m) => new Proxy({}, { get: (_, f) => async () => { consultas.push(`${String(m)}.${String(f)}`); return null; } }) });
    const app = Fastify({ logger: false });
    app.decorate('prisma', prisma);
    await app.register(moduleRoutes, { prefix: '/v1/apps' });
    const r = await app.inject({ method: 'PUT', url: '/v1/apps/portal-x/modules/tickets/routes', payload: { routes: [] } });
    return { st: r.statusCode, corpo: r.body, consultas };
  } finally {
    for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

test('rota: produção com a flag em 1 responde 410 sem consultar o banco', async () => {
  const r = await chamarRota({ NODE_ENV: 'production', ALLOW_DB_CONTROLLER_PUBLISH: '1' });
  assert.equal(r.st, 410, r.corpo);
  assert.deepEqual(r.consultas, []);
});

test('rota: contraste, fora de produção com a flag em 1 segue para a autenticação', async () => {
  const r = await chamarRota({ NODE_ENV: 'development', ALLOW_DB_CONTROLLER_PUBLISH: '1' });
  assert.equal(r.st, 401, r.corpo);
});

test('rota: flag em 0 responde 410', async () => {
  const r = await chamarRota({ NODE_ENV: 'development', ALLOW_DB_CONTROLLER_PUBLISH: '0' });
  assert.equal(r.st, 410, r.corpo);
});
