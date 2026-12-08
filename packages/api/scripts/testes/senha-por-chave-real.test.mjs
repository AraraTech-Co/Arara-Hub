// Troca de senha de conta: rota da plataforma e recuperação por código do Suporte, na API real.
// Exige banco local chamado cad_teste (o teste apaga tabelas). Sem ele, REPROVA.
//   DATABASE_URL=postgresql://...@127.0.0.1:PORTA/cad_teste npx tsx scripts/testes/senha-por-chave-real.test.mjs
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const alvoDb = new URL(process.env.DATABASE_URL || 'postgresql://ausente/x');
if (!['127.0.0.1', 'localhost'].includes(alvoDb.hostname) || alvoDb.pathname !== '/cad_teste' || [...alvoDb.searchParams.keys()].some((k) => k !== 'schema')) {
  throw new Error('DATABASE_URL tem de ser o banco local cad_teste');
}
process.env.APP_SECRETS_KEY ||= (await import('node:crypto')).randomBytes(32).toString('base64'); // só deste teste
process.env.JWT_SECRET ||= (await import('node:crypto')).randomBytes(36).toString('base64'); // só deste teste: a API não tem segredo padrão
const { PrismaClient } = await import('@prisma/client');
const { default: Fastify } = await import('fastify');
const { userRoutes } = await import('../../src/modules/users/routes.ts');
const { runtimeRoutes } = await import('../../src/modules/runtime/routes.ts');
const { loadPortalSuporteRoutes } = await import('../../src/apps/portal-suporte/index.ts');
const { loadPortalHorasRoutes } = await import('../../src/apps/portal-horas/index.ts');
const C = await import('../../src/lib/crypto.ts');
const { limparCacheDeModels } = await import('../../src/lib/models-cache.ts');

const p = new PrismaClient();
const f = Fastify();
let h, chaves;
before(async () => {
  f.decorate('prisma', p);
  f.decorateRequest('actor', undefined);
  f.decorateRequest('rawBody', undefined);
  await f.register(userRoutes, { prefix: '/users' });
  await f.register(runtimeRoutes, { prefix: '/r' });
  loadPortalSuporteRoutes();
  loadPortalHorasRoutes();
});
after(async () => { await f.close(); await p.$disconnect(); });

const ANTIGA = 'senha-antiga-1';
const NOVA = 'senha-nova-22';
const TOKEN = 'token-publico-do-teste';
const hash0 = await C.hashPassword(ANTIGA);
beforeEach(async () => {
  await p.$executeRawUnsafe('DROP TRIGGER IF EXISTS cg_q ON users');
  await p.$executeRawUnsafe('DROP TRIGGER IF EXISTS cg_q ON model_records');
  await p.$executeRawUnsafe('TRUNCATE users, roles, apps CASCADE');
  limparCacheDeModels();
  const papeis = {};
  for (const n of ['user', 'developer', 'admin']) papeis[n] = await p.role.create({ data: { name: n } });
  const conta = (id, papel) => p.user.create({ data: { id, email: id + '@x.test', passwordHash: hash0, roles: { create: [{ roleId: papeis[papel].id }] } } });
  await conta('u-admin', 'admin'); await conta('u-comum', 'user'); await conta('u-dev', 'developer');
  h = {};
  for (const id of ['u-admin', 'u-comum', 'u-dev']) h[id] = { authorization: 'Bearer ' + (await C.signAccessToken({ sub: id, email: id + '@x.test', sv: C.seloDaSenha((await p.user.findUnique({ where: { id: id } })).passwordHash) })) };
  chaves = {};
  for (const slug of ['portal-suporte', 'time-management', 'app-x']) {
    const app = await p.app.create({ data: { id: 'app-' + slug, slug, name: slug, ownerId: 'u-dev' } });
    for (const [tipo, scopes] of [['comum', C.appScopes(slug)], ['maquina', C.machineAppScopes(slug)], ['sistema', ['system:*', `app:${slug}:*`]], ['vazia', []]]) {
      const k = C.generateApiKey();
      await p.apiKey.create({ data: { appId: app.id, name: tipo, prefix: k.prefix, keyHash: k.hash, scopes } });
      chaves[slug + ' ' + tipo] = { 'x-api-key': k.raw };
    }
  }
  const seg = (await import('../../src/lib/app-secrets.ts')).encryptSecret(TOKEN);
  await p.appSecret.create({ data: { appId: 'app-portal-suporte', name: 'portal_publico_token', ...seg } });
  for (const n of ['Profile', 'SenhaReset']) await p.modelDef.create({ data: { appId: 'app-portal-suporte', name: 'portal-suporte-' + n, schema: {} } });
  await p.modelDef.create({ data: { appId: 'app-time-management', name: 'time-management-StaffProfile', schema: {} } });
});
const troca = async (id, headers, payload = { password: NOVA }) => (await f.inject({ method: 'POST', url: `/users/${id}/password`, headers, payload })).statusCode;
const vale = async (id, senha) => C.verifyPassword(senha, (await p.user.findUnique({ where: { id } })).passwordHash);

test('toda chave é recusada, para qualquer alvo, sem gravar', async () => {
  for (const [nome, k] of Object.entries(chaves)) {
    for (const alvo of ['u-admin', 'u-comum', 'u-dev']) {
      assert.equal(await troca(alvo, k), 403, nome + ' → ' + alvo);
      assert.equal(await vale(alvo, ANTIGA), true);
    }
  }
});
test('chave junto de JWT de admin também é recusada', async () => {
  assert.equal(await troca('u-comum', { ...h['u-admin'], ...chaves['app-x comum'] }), 403);
  assert.equal(await vale('u-comum', ANTIGA), true);
});
test('chave não descobre se o id existe nem valida o corpo', async () => {
  const k = chaves['app-x comum'];
  assert.equal(await troca('nao-existe', k), 403);
  assert.equal(await troca('u-comum', k, { password: 'x' }), 403);
});
test('JWT: a própria pessoa e o admin global trocam; alheio não', async () => {
  assert.equal(await troca('u-comum', h['u-dev']), 403);
  assert.equal(await troca('u-admin', h['u-dev']), 403);
  assert.equal(await vale('u-comum', ANTIGA), true);
  assert.equal(await troca('u-comum', h['u-comum']), 200);
  assert.equal(await vale('u-comum', NOVA), true);
  assert.equal(await troca('u-dev', h['u-admin']), 200);
  assert.equal(await vale('u-dev', NOVA), true);
  assert.equal(await troca('nao-existe', h['u-admin']), 404);
  // A troca acima mudou o selo: o JWT de u-comum é emitido de novo, com a senha atual.
  const comumAgora = { authorization: 'Bearer ' + (await C.signAccessToken({ sub: 'u-comum', email: 'u-comum@x.test', sv: C.seloDaSenha((await p.user.findUnique({ where: { id: 'u-comum' } })).passwordHash) })) };
  assert.equal(await troca('u-comum', comumAgora, { password: 'curta' }), 400);
  assert.equal(await vale('u-comum', NOVA), true);
});
test('sem credencial ou com credencial inválida: 401', async () => {
  for (const x of [{}, { 'x-api-key': 'nao' }, { authorization: 'Bearer nao' }]) assert.equal(await troca('u-comum', x), 401);
  assert.equal(await vale('u-comum', ANTIGA), true);
});

// ── Recuperação por código (Suporte), pelo runtime de verdade, sem portal_api_key e sem allowlist ──
const { pedirCodigo } = await import('../../src/lib/recuperacao-senha.ts');
const SUP = { id: 'app-portal-suporte', slug: 'portal-suporte' };
const ID = 'nucleo_senha_u-comum';
let CODIGO;
/** Semente pelo caminho real (pedirCodigo); `campos` ajusta pontualmente a linha já gravada. */
async function pedido(campos = {}) {
  await p.modelDef.create({ data: { appId: SUP.id, name: 'portal-suporte-Sessao', schema: {} } });
  await p.modelRecord.create({ data: { appId: SUP.id, modelName: 'portal-suporte-Profile', data: { id: 'u-comum', email: 'u-comum@x.test', role: 'user' } } });
  do {
    await p.modelRecord.deleteMany({ where: { id: ID } });
    CODIGO = (await pedirCodigo(p, SUP, { email: 'u-comum@x.test' })).codigo;
  } while (CODIGO === '654321');
  await p.modelRecord.update({ where: { id: ID }, data: { data: { ...(await linha()), ...campos } } });
}
const linha = async () => (await p.modelRecord.findUnique({ where: { id: ID } })).data;
async function redefine(corpo = {}) {
  delete process.env.SANDBOX_FETCH_ALLOWLIST; delete process.env.SANDBOX_FETCH_ALLOWLIST_BY_APP;
  const r = await f.inject({ method: 'POST', url: '/r/portal-suporte/auth/senha/redefinir?token=' + TOKEN, payload: { email: 'u-comum@x.test', codigo: CODIGO, senha: NOVA, ...corpo } });
  return { s: r.statusCode, b: r.json() };
}
test('código certo troca a senha e só serve uma vez', async () => {
  await pedido();
  const r = await redefine();
  assert.deepEqual([r.s, r.b.success], [200, true]);
  assert.equal(await vale('u-comum', NOVA), true);
  assert.equal((await linha()).u, true);
  assert.equal((await redefine({ senha: 'outra-senha-3' })).s, 400);
  assert.equal(await vale('u-comum', NOVA), true);
});
test('token público errado ou ausente não chega ao handler', async () => {
  await pedido();
  const antes = await linha();
  for (const q of ['', '?token=errado']) {
    const r = await f.inject({ method: 'POST', url: '/r/portal-suporte/auth/senha/redefinir' + q, payload: { email: 'u-comum@x.test', codigo: CODIGO, senha: NOVA } });
    assert.equal(r.statusCode, 401);
  }
  assert.deepEqual([await vale('u-comum', ANTIGA), (await linha()).u], [true, false]);
  assert.deepEqual(await linha(), antes);
});
for (const [nome, linhaX, corpo] of [
  ['errado', {}, { codigo: '654321' }], ['vencido', { x: Date.now() - 1e3 }, {}],
  ['já usado', { u: true }, {}], ['com 5 tentativas', { e: 5 }, {}], ['de outro e-mail', {}, { email: 'u-dev@x.test' }],
  ['com senha curta', {}, { senha: 'curta' }], ['incompleto', {}, { codigo: '123' }],
]) {
  test(`código ${nome} não troca`, async () => {
    await pedido(linhaX);
    const antes = await linha();
    assert.equal((await redefine(corpo)).s, 400);
    for (const id of ['u-comum', 'u-dev']) assert.equal(await vale(id, ANTIGA), true);
    if (nome === 'errado') assert.deepEqual([(await linha()).e, (await linha()).h.length], [1, 1]);
    else assert.deepEqual(await linha(), antes, 'não gasta tentativa');
  });
}
test('contraste: a mesma semente, sem ajuste, troca', async () => {
  await pedido({});
  assert.equal((await redefine()).s, 200);
  assert.equal(await vale('u-comum', NOVA), true);
});
async function quebrar(tabela, quando = '') {
  await p.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION cg_q() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'segredo-interno'; END $$ LANGUAGE plpgsql`);
  await p.$executeRawUnsafe(`CREATE TRIGGER cg_q BEFORE UPDATE ON ${tabela} FOR EACH ROW ${quando} EXECUTE FUNCTION cg_q()`);
}
const consertar = (tabela) => p.$executeRawUnsafe(`DROP TRIGGER cg_q ON ${tabela}`);
const abertos = async () => [await p.refreshToken.count({ where: { userId: 'u-comum', revokedAt: null } }), await p.modelRecord.count({ where: { modelName: 'portal-suporte-Sessao' } })];
async function comSessoes() {
  await C.issueRefreshToken(p, 'u-comum');
  await p.modelRecord.create({ data: { appId: SUP.id, modelName: 'portal-suporte-Sessao', data: { id: 'ses_a', user_id: 'u-comum', revogada: false } } });
}
test('falha ao gravar a senha: nada gravado, código não consumido, mensagem manda pedir outro', async () => {
  await pedido();
  await comSessoes();
  await quebrar('users');
  const r = await redefine();
  await consertar('users');
  assert.equal(r.s, 502);
  assert.match(r.b.error, /peça outro código/);
  assert.doesNotMatch(JSON.stringify(r.b), /segredo-interno|Controller runtime/);
  assert.deepEqual([(await linha()).u, (await linha()).e, (await linha()).h.length], [false, 1, 1]);
  assert.equal(await vale('u-comum', ANTIGA), true);
  assert.deepEqual(await abertos(), [1, 1]);
  assert.equal((await redefine()).s, 200);
  assert.equal(await vale('u-comum', NOVA), true);
  assert.deepEqual(await abertos(), [0, 0]);
});
test('falha na reserva da tentativa: senha e linha não mudam', async () => {
  await pedido();
  const antes = await linha();
  await quebrar('model_records');
  const r = await redefine();
  await consertar('model_records');
  assert.equal(r.s, 502);
  assert.match(r.b.error, /Não foi possível confirmar a troca/);
  assert.doesNotMatch(JSON.stringify(r.b), /segredo-interno|Controller runtime/);
  assert.equal(await vale('u-comum', ANTIGA), true);
  assert.deepEqual(await linha(), antes);
  assert.equal((await redefine()).s, 200);
});
test('falha ao consumir o código: senha não muda, e o código serve depois', async () => {
  await pedido();
  await comSessoes();
  await quebrar('model_records', `WHEN (NEW.data->>'u' = 'true')`);
  const r = await redefine();
  await consertar('model_records');
  assert.equal(r.s, 502);
  assert.match(r.b.error, /Não foi possível confirmar a troca/);
  assert.doesNotMatch(JSON.stringify(r.b), /segredo-interno|Controller runtime/);
  assert.equal(await vale('u-comum', ANTIGA), true);
  assert.deepEqual([(await linha()).u, (await linha()).e, (await linha()).h.length], [false, 1, 1]);
  assert.deepEqual(await abertos(), [1, 1]);
  assert.equal((await redefine()).s, 200);
  assert.equal(await vale('u-comum', NOVA), true);
});
test('sem o recurso de senha no runtime: 502 sem consumir o código', async () => {
  const { PortalSuporteRoutes } = await import('../../src/apps/portal-suporte/index.ts');
  const rota = PortalSuporteRoutes.find((x) => x.method === 'POST' && x.path === '/auth/senha/redefinir');
  await pedido();
  const antes = await linha();
  for (const users of [undefined, {}, { setPassword: async () => { ups.push('setPassword'); } }]) {
    const escreve = (n) => async (...a) => ups.push([n, ...a]);
    const model = { findMany: async () => [{ id: 'u-comum', email: 'u-comum@x.test' }], findById: async () => ({}), create: escreve('create'), update: escreve('update'), delete: escreve('delete') };
    const r = await rota.handler({ ...(users ? { users } : {}), models: { Profile: model, SenhaReset: model }, body: { email: 'u-comum@x.test', codigo: CODIGO, senha: NOVA }, headers: {} });
    assert.equal(r.status, 502);
    assert.match(r.body.error, /A troca de senha está indisponível/);
  }
  assert.deepEqual(ups, []);
  assert.deepEqual(await linha(), antes);
});
const ups = [];

test('nenhum status do redefinir é o que a tela mostra como "equipe avisada"', () => {
  const ler = (x) => fs.readFileSync(new URL(x, import.meta.url), 'utf8');
  const tela = ler('../../../../apps/portal-suporte/app/(auth)/auth/forgot-password/page.tsx').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const bloco = tela.match(/const redefinir = async[\s\S]*?catch \(err\) \{([\s\S]*?)setErro\(/);
  assert.ok(bloco, 'achou o catch do redefinir');
  const encaminhados = [...bloco[1].matchAll(/status\s*===\s*(\d{3})/g)].map((m) => m[1]);
  assert.deepEqual(encaminhados, ['503'], 'a tela mudou: releia o tratamento de status');
  const linhas = ler('../../src/apps/portal-suporte/routes.generated.ts').split('\n');
  const i = linhas.findIndex((l) => / POST \/auth\/senha\/redefinir /.test(l));
  const lit = linhas.slice(i).find((l) => l.startsWith('    handler: compileController('));
  const codigo = JSON.parse(lit.slice(lit.indexOf('"'), lit.lastIndexOf('"') + 1));
  const usados = [...codigo.matchAll(/status\((\d{3})\)/g)].map((m) => m[1]);
  assert.equal(usados.filter((x) => x === '502').length, 2);
  assert.equal([...codigo.matchAll(/status\(/g)].length, usados.length, 'todo status( é seguido de número');
  assert.doesNotMatch(codigo, /status\s*(?!\()[\[=:]|\['?"?status/, 'sem status calculado ou indireto');
  assert.deepEqual([...new Set(usados)].sort(), ['400', '502']);
  for (const x of encaminhados) assert.ok(!usados.includes(x), x);
});

// ── Horas: sem reserva por HTTP ──
for (const [m, rota] of [['POST', '/users'], ['PATCH', '/users/:id']]) {
  test(`Horas ${m} ${rota}: sem ctx.users não chama HTTP nem repassa credencial`, async () => {
    const { PortalHorasRoutes } = await import('../../src/apps/portal-horas/index.ts');
    const r = PortalHorasRoutes.find((x) => x.method === m && x.path === rota);
    let chamou = 0;
    const perfil = { id: 'u-comum', email: 'u-comum@x.test', role: 'user', full_name: 'X' };
    const SP = { findById: async (id) => (id === 'u-admin' ? { id, role: 'admin' } : m === 'POST' ? null : perfil), findMany: async () => (m === 'POST' ? [] : [perfil]), create: async (d) => d, update: async (_, d) => d };
    const out = await r.handler({ method: m, params: m === 'PATCH' ? { id: 'u-comum' } : {}, query: {}, headers: { 'x-api-key': 'k', authorization: 'Bearer x' }, body: { email: 'u-comum@x.test', fullName: 'X', password: NOVA, trocar_senha: true, platform_user_id: 'u-comum' }, user: { id: 'u-admin', roles: ['admin'] }, models: { StaffProfile: SP }, users: { findByEmail: async () => ({ id: 'u-comum' }) }, fetch: async () => { chamou += 1; return { status: 200, body: '{}' }; } });
    assert.equal(chamou, 0);
    assert.match(JSON.stringify(out.body), /bridge unavailable/);
  });
}
