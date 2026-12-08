// Ficha de administrador geral no CRM, pela API real (runtime + Postgres local).
//   Rotas: PATCH /equipe/membro/:id, POST /equipe/membro, POST/PATCH/PUT/DELETE /Profile.
//   Regra: ficha de admin global só por ele mesmo ou por outro admin global; o `id` do
//   corpo não muda o dono da ficha nos PATCH/PUT genéricos.
// Exige banco local chamado cad_teste (o teste apaga tabelas). Sem ele, REPROVA.
//   DATABASE_URL=postgresql://...@127.0.0.1:PORTA/cad_teste node --import tsx --test scripts/testes/ficha-admin-global-real.test.mjs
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
const { runtimeRoutes } = await import('../../src/modules/runtime/routes.ts');
const { loadPortalCrmRoutes } = await import('../../src/apps/portal-crm/index.ts');
const { fichaDeAdminGlobal } = await import('../../src/apps/portal-crm/guarda-permissoes.ts');
const { ehAdminGlobalParaGuarda } = await import('../../src/lib/pode-agir-sobre.ts');
const C = await import('../../src/lib/crypto.ts');
const { limparCacheDeModels } = await import('../../src/lib/models-cache.ts');

const p = new PrismaClient();
const f = Fastify();
before(async () => {
  f.decorate('prisma', p);
  f.decorateRequest('actor', undefined);
  f.decorateRequest('rawBody', undefined);
  await f.register(runtimeRoutes, { prefix: '/r' });
  loadPortalCrmRoutes();
});
after(async () => { await f.close(); await p.$disconnect(); });

const CRM = 'app-crm', SUP = 'app-sup', MODEL = 'portal-crm-Profile';
// quem → [papel global, memberships {app: papel}, papel na ficha do CRM (null = sem ficha)]
const PESSOAS = {
  G: ['admin', { [CRM]: 'member' }, 'admin'], // admin global com ficha de admin no CRM
  G2: ['admin', { [CRM]: 'member' }, 'admin'], // outro admin global, admin do CRM
  GN: ['admin', {}, null], // admin global sem ficha no CRM
  GM: ['master', { [CRM]: 'member' }, 'vendedor'], // `master` global também é admin global
  A: ['user', { [CRM]: 'member' }, 'admin'], // admin do CRM
  Ger: ['user', { [CRM]: 'member' }, 'gerente'],
  C: ['user', { [CRM]: 'member' }, 'vendedor'],
  S: ['user', { [CRM]: 'member', [SUP]: 'admin' }, 'vendedor'], // usa o Suporte também
  D: ['developer', { [CRM]: 'member' }, 'vendedor'], // `developer` não é admin global
  N: ['user', {}, null], // conta sem ficha
};
let jwt, chave, pk;

beforeEach(async () => {
  await p.$executeRawUnsafe('TRUNCATE users, roles, apps CASCADE');
  limparCacheDeModels();
  const papeis = {};
  for (const n of ['user', 'developer', 'admin', 'master']) papeis[n] = await p.role.create({ data: { name: n } });
  const hash = await C.hashPassword('senha-qualquer-1');
  await p.user.create({ data: { id: 'u-dono', email: 'u-dono@x.test', passwordHash: hash } });
  for (const [id, [papel]] of Object.entries(PESSOAS)) {
    await p.user.create({ data: { id, email: id.toLowerCase() + '@x.test', passwordHash: hash, roles: { create: [{ roleId: papeis[papel].id }] } } });
  }
  for (const [id, slug] of [[CRM, 'portal-crm'], [SUP, 'portal-suporte']]) await p.app.create({ data: { id, slug, name: slug, ownerId: 'u-dono' } });
  await p.modelDef.create({ data: { appId: CRM, name: MODEL, schema: {} } });
  jwt = {}; pk = {};
  for (const [id, [, ms, ficha]] of Object.entries(PESSOAS)) {
    for (const [appId, role] of Object.entries(ms)) await p.appMembership.create({ data: { userId: id, appId, role } });
    if (ficha) pk[id] = (await p.modelRecord.create({ data: { appId: CRM, modelName: MODEL, data: { id, email: id.toLowerCase() + '@x.test', fullName: id, role: ficha } } })).id;
    jwt[id] = { authorization: 'Bearer ' + (await C.signAccessToken({ sub: id, email: id.toLowerCase() + '@x.test', sv: C.seloDaSenha(hash) })) };
  }
  const k = C.generateApiKey();
  await p.apiKey.create({ data: { appId: CRM, name: 'comum', prefix: k.prefix, keyHash: k.hash, scopes: C.appScopes('portal-crm') } });
  chave = { 'x-api-key': k.raw };
});

const chamar = async (method, url, headers, payload) => {
  const r = await f.inject({ method, url: '/r/portal-crm' + url, headers, payload });
  let b; try { b = r.json(); } catch { b = r.body; }
  return { s: r.statusCode, b };
};
const fichas = async () => (await p.modelRecord.findMany({ where: { appId: CRM, modelName: MODEL }, orderBy: { id: 'asc' } }))
  .map((r) => JSON.stringify([r.id, r.data, r.updatedAt.toISOString()]));
const linhasComId = (id) => p.modelRecord.count({ where: { appId: CRM, modelName: MODEL, data: { path: ['id'], equals: id } } });
const papelVisto = async (id) => (await chamar('GET', '/me/profile', jwt[id])).b.role;

/** Recusa: status e frase, e nada mudou — nenhuma ficha, G com uma linha só, e o papel que o CRM lê de G igual. */
async function recusa(r, status, frase, antes) {
  assert.equal(r.s, status, JSON.stringify(r.b));
  if (frase) assert.match(String(r.b && r.b.error), frase);
  assert.deepEqual(await fichas(), antes, 'nenhuma ficha mudou');
  assert.equal(await linhasComId('G'), 1, 'G continua com uma ficha só');
  assert.equal(await papelVisto('G'), 'admin', 'o papel que o CRM lê de G não mudou');
}

// Cada rota, com o alvo dito de um jeito: por data.id (a conta) ou pelo PK da linha.
const ROTAS = {
  'PATCH /equipe/membro/:id': (alvo, h) => chamar('PATCH', `/equipe/membro/${alvo}`, h, { role: 'leitura' }),
  'POST /equipe/membro': (alvo, h) => chamar('POST', '/equipe/membro', h, { id: alvo, role: 'leitura', email: 'x@x.test', name: 'x' }),
  'POST /Profile': (alvo, h) => chamar('POST', '/Profile', h, { id: alvo, role: 'leitura' }),
  'PATCH /Profile/:id': (alvo, h) => chamar('PATCH', `/Profile/${alvo}`, h, { role: 'leitura' }),
  'PUT /Profile/:id': (alvo, h) => chamar('PUT', `/Profile/${alvo}`, h, { role: 'leitura' }),
  'DELETE /Profile/:id': (alvo, h) => chamar('DELETE', `/Profile/${alvo}`, h),
};
const OK = { 'POST /Profile': 201 };
const PELO_PK = new Set(['PATCH /Profile/:id', 'PUT /Profile/:id', 'DELETE /Profile/:id', 'PATCH /equipe/membro/:id', 'POST /equipe/membro']);

// ── A matriz: quem × alvo × rota ──
const MATRIZ = [
  // [quem, alvo, esperado, frase]
  ['A', 'G', 403, /Só um administrador geral/],
  ['A', 'GM', 403, /Só um administrador geral/],
  ['A', 'A', 'ok'],
  ['A', 'C', 'ok'],
  ['A', 'S', 'ok'], // usa outro app: é ficha do CRM, o admin do CRM cuida
  ['A', 'D', 'ok'],
  ['G2', 'G', 'ok'],
  ['G', 'G', 'ok'],
  ['Ger', 'G', 403, /Só o admin do CRM/], // a recusa de sempre, antes da guarda nova
  ['Ger', 'C', 403, /Só o admin do CRM/],
  ['chave', 'G', 403, /não aceita gravação por chave/],
];
for (const [rota, chamarRota] of Object.entries(ROTAS)) {
  for (const [quem, alvo, esperado, frase] of MATRIZ) {
    for (const jeito of PELO_PK.has(rota) ? ['conta', 'pk'] : ['conta']) {
      test(`${rota}: ${quem} → ${alvo} (${jeito}) = ${esperado}`, async () => {
        const h = quem === 'chave' ? chave : jwt[quem];
        const id = jeito === 'pk' ? pk[alvo] : alvo;
        const antes = await fichas();
        const r = await chamarRota(id, h);
        if (esperado === 'ok') {
          assert.equal(r.s, OK[rota] || 200, JSON.stringify(r.b));
          assert.notDeepEqual(await fichas(), antes, 'gravou');
        } else {
          await recusa(r, esperado, frase, antes);
        }
      });
    }
  }
}

// ── Dono da ficha e id do corpo ──
const DONO_DA_FICHA = [
  ['PATCH na própria ficha (pk) com id de G', 'A', 'PATCH', () => `/Profile/${pk.A}`, { id: 'G', role: 'leitura' }, 400, /não muda de dono/],
  ['PUT na própria ficha (pk) com id de G', 'A', 'PUT', () => `/Profile/${pk.A}`, { id: 'G', role: 'leitura' }, 400, /não muda de dono/],
  ['PATCH na própria ficha (conta) com id de G', 'A', 'PATCH', () => '/Profile/A', { id: 'G', role: 'leitura' }, 400, /não muda de dono/],
  ['PATCH na ficha de C com id de G', 'A', 'PATCH', () => `/Profile/${pk.C}`, { id: 'G', role: 'leitura' }, 400, /não muda de dono/],
  ['PUT na ficha de C com id de G', 'A', 'PUT', () => `/Profile/${pk.C}`, { id: 'G', role: 'leitura' }, 400, /não muda de dono/],
  ['PATCH na ficha de C com id de outra pessoa', 'A', 'PATCH', () => '/Profile/C', { id: 'N', role: 'leitura' }, 400, /não muda de dono/],
  ['PATCH na ficha de C com id não-string', 'A', 'PATCH', () => '/Profile/C', { id: 7, role: 'leitura' }, 400, /não muda de dono/],
  ['admin global também não muda o dono', 'G2', 'PATCH', () => `/Profile/${pk.G2}`, { id: 'G', role: 'leitura' }, 400, /não muda de dono/],
  ['POST /Profile com id de G', 'A', 'POST', () => '/Profile', { id: 'G', role: 'leitura' }, 403, /Só um administrador geral/],
  ['POST /equipe/membro com o pk da linha de G', 'A', 'POST', () => '/equipe/membro', () => ({ id: pk.G, role: 'leitura' }), 403, /Só um administrador geral/],
  ['POST /equipe/membro para admin global sem ficha', 'A', 'POST', () => '/equipe/membro', { id: 'GN', role: 'leitura' }, 403, /Só um administrador geral/],
  ['DELETE pelo pk da linha de G', 'A', 'DELETE', () => `/Profile/${pk.G}`, undefined, 403, /Só um administrador geral/],
];
for (const [nome, quem, metodo, url, corpo, status, frase] of DONO_DA_FICHA) {
  test(`dono da ficha: ${nome} → ${status}`, async () => {
    const antes = await fichas();
    await recusa(await chamar(metodo, url(), jwt[quem], typeof corpo === 'function' ? corpo() : corpo), status, frase, antes);
  });
}
test('dono da ficha, contraste: o mesmo id da ficha passa, e conta comum entra pela 51', async () => {
  let r = await chamar('PATCH', `/Profile/${pk.C}`, jwt.A, { id: 'C', role: 'gerente' });
  assert.equal(r.s, 200, JSON.stringify(r.b));
  assert.equal(await papelVisto('C'), 'gerente');
  r = await chamar('POST', '/equipe/membro', jwt.A, { id: 'N', role: 'vendedor', email: 'n@x.test', name: 'N' });
  assert.equal(r.s, 200, JSON.stringify(r.b));
  assert.equal(await linhasComId('N'), 1);
  // contraste: quando a gravação é permitida (admin global), a segunda ficha de fato aparece
  r = await chamar('POST', '/Profile', jwt.G2, { id: 'G', role: 'leitura' });
  assert.equal(r.s, 201, JSON.stringify(r.b));
  assert.equal(await linhasComId('G'), 2, 'a segunda ficha aparece quando a gravação é permitida');
});

// ── ehAdminGlobal ──
test('ehAdminGlobal: admin e master globais sim; user, developer e PK de linha não', async () => {
  assert.equal(await ehAdminGlobalParaGuarda(p, 'G'), true);
  assert.equal(await ehAdminGlobalParaGuarda(p, 'GM'), true);
  assert.equal(await ehAdminGlobalParaGuarda(p, 'A'), false);
  assert.equal(await ehAdminGlobalParaGuarda(p, 'D'), false);
  assert.equal(await ehAdminGlobalParaGuarda(p, pk.G), false, 'o PK da linha não é conta: por isso a guarda carrega a linha');
});
test('ehAdminGlobal: argumento que não é string não vazia conta como protegido', async () => {
  for (const x of ['', null, undefined, {}, 7]) assert.equal(await ehAdminGlobalParaGuarda(p, x), true, String(x));
});
test('ehAdminGlobal: erro de leitura propaga (quem chama recusa)', async () => {
  const quebrado = { userRole: { findMany: async () => { throw new Error('banco fora'); } } };
  await assert.rejects(ehAdminGlobalParaGuarda(quebrado, 'A'), /banco fora/);
});

// ── A guarda sozinha: falha de leitura → 503 sem chamar o handler ──
function ctxFalso({ ehAdmin, findById }) {
  const resp = { status: 200, corpo: undefined };
  const reply = { status(n) { resp.status = n; return reply; }, send(v) { resp.corpo = v; return resp; } };
  return { resp, ctx: { user: { id: 'A' }, params: { id: 'X' }, body: {}, models: { Profile: { findById } }, users: { ehAdminGlobal: ehAdmin }, reply } };
}
test('guarda: erro ao ler user_roles → 503, handler não roda', async () => {
  let rodou = 0;
  const g = fichaDeAdminGlobal('DELETE /Profile/:id', async () => { rodou++; return 'ok'; });
  const { ctx, resp } = ctxFalso({ ehAdmin: async () => { throw new Error('x'); }, findById: async () => ({ id: 'X' }) });
  await g(ctx);
  assert.equal(resp.status, 503);
  assert.equal(rodou, 0);
  // contraste: sem erro, alvo comum → handler roda
  const ok = ctxFalso({ ehAdmin: async () => false, findById: async () => ({ id: 'X' }) });
  assert.equal(await g(ok.ctx), 'ok');
  assert.equal(rodou, 1);
});
test('guarda: erro ao carregar a ficha → 503, handler não roda', async () => {
  let rodou = 0;
  const g = fichaDeAdminGlobal('DELETE /Profile/:id', async () => { rodou++; });
  const { ctx, resp } = ctxFalso({ ehAdmin: async () => false, findById: async () => { throw new Error('x'); } });
  await g(ctx);
  assert.equal(resp.status, 503);
  assert.equal(rodou, 0);
});
test('guarda: sem ctx.users.ehAdminGlobal → 503, handler não roda', async () => {
  let rodou = 0;
  const g = fichaDeAdminGlobal('DELETE /Profile/:id', async () => { rodou++; });
  const { ctx, resp } = ctxFalso({ ehAdmin: undefined, findById: async () => ({ id: 'X' }) });
  await g(ctx);
  assert.equal(resp.status, 503);
  assert.equal(rodou, 0);
  // também quando o alvo é a própria ficha, em que nada mais chamaria o método
  const proprio = ctxFalso({ ehAdmin: undefined, findById: async () => ({ id: 'A' }) });
  proprio.ctx.params = { id: 'A' };
  await g(proprio.ctx);
  assert.equal(proprio.resp.status, 503);
  assert.equal(rodou, 0);
});

// Sentinela: erro na avaliação do arquivo depois de registrar parte dos testes é engolido pelo
// runner (--test-isolation=none) e o resto some sem falha. A mutação exige este teste no total.
test('sentinela: o arquivo foi avaliado até o fim', () => {});
