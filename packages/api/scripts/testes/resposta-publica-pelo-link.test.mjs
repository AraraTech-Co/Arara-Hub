// Resposta do cliente pelo link do chamado: a mesma porta do acompanhamento.
//
// O QUE ESTE TESTE PROVA:
//   1. No objeto de rota REAL do portal-suporte (importado do routes.generated.ts,
//      não lido como texto), POST /tickets/public/reply e POST /tickets/acompanhar
//      usam `webhook_secret` com o segredo `portal_publico_token`.
//   2. O runtime REAL (`runtimeRoutes`), com esse objeto de rota e um handler
//      espião no lugar do de verdade:
//        - com o token certo e SEM credencial nenhuma, entra no handler, e
//          `ctx.user.type === "webhook"`;
//        - sem token, ou com token errado, responde 401 sem entrar no handler,
//          mesmo levando JWT e chave de app;
//        - JWT e chave de app junto com o token certo não atrapalham.
// O QUE NÃO PROVA: o handler (ver o teste do harness do portal) nem a tela (ver o
// teste de contrato do front); o segredo de produção existe porque a leitura
// pelo link já depende dele.
//
// Roda com: node --import tsx --test scripts/testes/resposta-publica-pelo-link.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.JWT_SECRET ||= crypto.randomBytes(36).toString('base64');
process.env.APP_SECRETS_KEY = crypto.randomBytes(32).toString('base64');

const { default: Fastify } = await import('fastify');
const { PortalSuporteRoutes } = await import('../../src/apps/portal-suporte/routes.generated.ts');
const { runtimeRoutes } = await import('../../src/modules/runtime/routes.ts');
const { registerAppRoutes } = await import('../../src/lib/static-registry.ts');
const { encryptSecret } = await import('../../src/lib/app-secrets.ts');

const SLUG = 'portal-suporte';
const TOKEN = 'token-publico-de-teste';

const rota = (metodo, caminho) => {
  const achadas = PortalSuporteRoutes.filter((r) => r.method === metodo && r.path === caminho);
  assert.equal(achadas.length, 1, `uma rota ${metodo} ${caminho}`);
  return achadas[0];
};

test('rota real: a resposta pelo link usa webhook_secret com portal_publico_token', () => {
  const r = rota('POST', '/tickets/public/reply');
  assert.equal(r.authMode, 'webhook_secret');
  assert.equal(r.webhookSecretName, 'portal_publico_token');
});

test('rota real: a resposta pelo link é da mesma família da leitura pelo link', () => {
  const resposta = rota('POST', '/tickets/public/reply');
  const leitura = rota('POST', '/tickets/acompanhar');
  assert.equal(leitura.authMode, 'webhook_secret');
  assert.equal(resposta.authMode, leitura.authMode);
  assert.equal(resposta.webhookSecretName, leitura.webhookSecretName);
});

/** Prisma falso: o app existe e está ativo; só o segredo `portal_publico_token` está configurado. */
function prismaFalso() {
  const consultas = [];
  const cifrado = encryptSecret(TOKEN);
  const modelos = {
    app: { findUnique: async () => ({ id: 'app-1', slug: SLUG, name: 'Portal', status: 'active' }) },
    appSecret: {
      findUnique: async ({ where }) => {
        consultas.push(where.appId_name.name);
        return where.appId_name.name === 'portal_publico_token' ? { ...cifrado } : null;
      },
    },
  };
  const vazio = new Proxy({}, { get: (_, m) => async () => (m === 'findMany' ? [] : null) });
  return { consultas, prisma: new Proxy({}, { get: (_, nome) => modelos[nome] || vazio }) };
}

async function servidor() {
  const chamadas = [];
  const real = rota('POST', '/tickets/public/reply');
  registerAppRoutes(SLUG, [{
    ...real,
    handler: async (ctx) => { chamadas.push(ctx.user); return ctx.reply.status(201).send({ success: true }); },
  }]);
  const { prisma, consultas } = prismaFalso();
  const app = Fastify({ logger: false });
  app.decorate('prisma', prisma);
  await app.register(runtimeRoutes, { prefix: '/v1/r' });
  await app.ready();
  return { app, chamadas, consultas };
}

const corpo = { numero: 'TCK000100', codigo: 'ABC234', mensagem: 'oi' };
const URL_BASE = `/v1/r/${SLUG}/tickets/public/reply`;
const CREDENCIAIS = { authorization: 'Bearer jwt-qualquer', 'x-api-key': 'sk_live_qualquer' };

test('runtime: token certo e nenhuma credencial entram no handler como webhook', async () => {
  const { app, chamadas, consultas } = await servidor();
  const r = await app.inject({ method: 'POST', url: `${URL_BASE}?token=${TOKEN}`, payload: corpo });
  assert.equal(r.statusCode, 201, r.body);
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].type, 'webhook');
  assert.equal(chamadas[0].secretName, 'portal_publico_token');
  assert.deepEqual(consultas, ['portal_publico_token']);
});

test('runtime: sem token é 401 e o handler não roda, mesmo com JWT e chave de app', async () => {
  const { app, chamadas } = await servidor();
  const r = await app.inject({ method: 'POST', url: URL_BASE, headers: CREDENCIAIS, payload: corpo });
  assert.equal(r.statusCode, 401, r.body);
  assert.equal(chamadas.length, 0);
});

test('runtime: token errado é 401 e o handler não roda', async () => {
  const { app, chamadas } = await servidor();
  const r = await app.inject({ method: 'POST', url: `${URL_BASE}?token=outro`, headers: CREDENCIAIS, payload: corpo });
  assert.equal(r.statusCode, 401, r.body);
  assert.equal(chamadas.length, 0);
});

test('runtime: JWT e chave de app junto com o token certo não atrapalham', async () => {
  const { app, chamadas } = await servidor();
  const r = await app.inject({ method: 'POST', url: `${URL_BASE}?token=${TOKEN}`, headers: CREDENCIAIS, payload: corpo });
  assert.equal(r.statusCode, 201, r.body);
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].type, 'webhook');
});
