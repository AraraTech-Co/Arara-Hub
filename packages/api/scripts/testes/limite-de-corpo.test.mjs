// Limite do corpo da requisição: 1 MiB por padrão, o limite grande só nas rotas
// dos apps (`/v1/r`), que recebem anexo em base64 no JSON.
//
// O QUE ESTE TESTE PROVA: as rotas REAIS de login/cadastro e do runtime,
// registradas num Fastify com as opções LIDAS do server.ts e o plugin raw-body
// real, recusam (413) ou aceitam o corpo conforme o limite da rota, e a recusa
// acontece antes do handler (nenhuma consulta ao banco). O corpo enviado em
// fluxo, sem Content-Length, também é recusado pelo plugin.
// O QUE NÃO PROVA: o servidor de produção; a medição na ponta é depois do deploy.
//
// Roda com: node --import tsx --test scripts/testes/limite-de-corpo.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

process.env.JWT_SECRET ||= (await import('node:crypto')).randomBytes(36).toString('base64');
// Teto das rotas dos apps reduzido para o teste caber na memória: 4 MiB.
process.env.BODY_LIMIT_BYTES = String(4 * 1024 * 1024);

const MiB = 1024 * 1024;
const RAIZ = path.resolve(import.meta.dirname, '../..');
const SERVER_TS = fs.readFileSync(path.join(RAIZ, 'src/server.ts'), 'utf8');

const { default: Fastify } = await import('fastify');
const { default: formbody } = await import('@fastify/formbody');
const raw = await import('../../src/plugins/raw-body.ts');
const { authRoutes } = await import('../../src/modules/auth/routes.ts');
const { runtimeRoutes } = await import('../../src/modules/runtime/routes.ts');

/** As opções do `Fastify({...})` LIDAS do server.ts, com as constantes reais. */
function opcoesDoServidor() {
  const m = /Fastify\((\{[\s\S]*?\n {2}\})\)/.exec(SERVER_TS);
  if (!m) throw new Error('não achei Fastify({...}) no server.ts');
  return new Function('DEFAULT_BODY_LIMIT_BYTES', 'BODY_LIMIT_BYTES', 'return (' + m[1] + ')')(
    raw.DEFAULT_BODY_LIMIT_BYTES, raw.BODY_LIMIT_BYTES);
}

/** Prisma falso: conta as consultas e não acha nada. */
function prismaFalso() {
  const chamadas = [];
  const modelo = (nome) => new Proxy({}, {
    get: (_, metodo) => async () => { chamadas.push(nome + '.' + String(metodo)); return metodo === 'findMany' ? [] : null; },
  });
  return { chamadas, prisma: new Proxy({}, { get: (_, nome) => modelo(String(nome)) }) };
}

async function servidor() {
  const { chamadas, prisma } = prismaFalso();
  const opcoes = { ...opcoesDoServidor(), logger: false };
  const app = Fastify(opcoes);
  app.decorate('prisma', prisma);
  await app.register(raw.rawBodyPlugin);
  await app.register(formbody);
  await app.register(authRoutes, { prefix: '/v1/auth' });
  await app.register(runtimeRoutes, { prefix: '/v1/r' });
  app.post('/eco', async (request) => ({ tamanho: (request.rawBody || '').length }));
  await app.ready();
  return { app, chamadas, opcoes };
}

const jsonDe = (bytes) => JSON.stringify({ email: 'a@b.com', password: 'x', preenchimento: 'a'.repeat(Math.max(0, bytes - 60)) });

function fluxo(bytes) {
  let enviado = 0;
  return new Readable({
    read() {
      if (enviado >= bytes) return this.push(null);
      const n = Math.min(64 * 1024, bytes - enviado);
      enviado += n;
      this.push(Buffer.alloc(n, 97));
    },
  });
}

test('o servidor nasce com 1 MiB de limite', async () => {
  const { opcoes } = await servidor();
  assert.equal(opcoes.bodyLimit, MiB);
  assert.equal(raw.DEFAULT_BODY_LIMIT_BYTES, MiB);
});

test('login: 2 MiB é recusado com 413 antes do handler', async () => {
  const { app, chamadas } = await servidor();
  const r = await app.inject({ method: 'POST', url: '/v1/auth/login', headers: { 'content-type': 'application/json' }, payload: jsonDe(2 * MiB) });
  assert.equal(r.statusCode, 413);
  assert.deepEqual(chamadas, []);
  assert.match(r.body, /max 1MB/);
});

test('login: contraste, 900 KiB chega ao handler', async () => {
  const { app, chamadas } = await servidor();
  const r = await app.inject({ method: 'POST', url: '/v1/auth/login', headers: { 'content-type': 'application/json' }, payload: jsonDe(900 * 1024) });
  assert.equal(r.statusCode, 401);
  assert.ok(chamadas.length > 0, 'o handler consultou o banco');
});

test('login: 2 MiB em fluxo, sem Content-Length, é recusado pelo plugin', async () => {
  const { app, chamadas } = await servidor();
  // Tipo sem parser: só o plugin pode recusar pelo tamanho (o Fastify daria 415).
  const r = await app.inject({ method: 'POST', url: '/v1/auth/login', headers: { 'content-type': 'application/x-sem-parser' }, payload: fluxo(2 * MiB) });
  assert.equal(r.statusCode, 413);
  assert.deepEqual(chamadas, []);
});

test('login: formulário urlencoded de 2 MiB é recusado', async () => {
  const { app, chamadas } = await servidor();
  const r = await app.inject({ method: 'POST', url: '/v1/auth/login', headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: 'email=a%40b.com&p=' + 'a'.repeat(2 * MiB) });
  assert.equal(r.statusCode, 413);
  assert.deepEqual(chamadas, []);
});

test('cadastro: 2 MiB é recusado com 413 antes do handler', async () => {
  const { app, chamadas } = await servidor();
  const r = await app.inject({ method: 'POST', url: '/v1/auth/register', headers: { 'content-type': 'application/json' }, payload: jsonDe(2 * MiB) });
  assert.equal(r.statusCode, 413);
  assert.deepEqual(chamadas, []);
});

test('rotas dos apps: 3 MiB de JSON (anexo) passa e chega ao handler', async () => {
  const { app, chamadas } = await servidor();
  const r = await app.inject({ method: 'POST', url: '/v1/r/portal-suporte/attachments', headers: { 'content-type': 'application/json' }, payload: jsonDe(3 * MiB) });
  assert.equal(r.statusCode, 404); // o banco falso não tem o app
  assert.deepEqual(chamadas, ['app.findUnique']);
});

test('rotas dos apps: 3 MiB em fluxo também passa pelo plugin', async () => {
  const { app } = await servidor();
  const r = await app.inject({ method: 'POST', url: '/v1/r/portal-suporte/attachments', headers: { 'content-type': 'application/x-sem-parser' }, payload: fluxo(3 * MiB) });
  assert.notEqual(r.statusCode, 413);
});

test('rotas dos apps: acima do teto configurado (4 MiB) é recusado', async () => {
  const { app, chamadas } = await servidor();
  const r = await app.inject({ method: 'POST', url: '/v1/r/portal-suporte/attachments', headers: { 'content-type': 'application/x-sem-parser' }, payload: fluxo(5 * MiB) });
  assert.equal(r.statusCode, 413);
  assert.deepEqual(chamadas, []);
  assert.match(r.body, /max 4MB/);
});

test('o corpo cru continua guardado para as rotas dentro do limite', async () => {
  const { app } = await servidor();
  const corpo = jsonDe(512 * 1024);
  const r = await app.inject({ method: 'POST', url: '/eco', headers: { 'content-type': 'application/json' }, payload: corpo });
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().tamanho, corpo.length);
});
