// Botões de redefinir senha do Suporte (Membros) e do CRM (Usuários), pela API real.
//   Suporte: POST /r/portal-suporte/admin/membros/:id/senha
//   CRM:     POST /r/portal-crm/equipe/membro/:id/senha
// Exige banco local chamado cad_teste (o teste apaga tabelas). Sem ele, REPROVA.
//   DATABASE_URL=postgresql://...@127.0.0.1:PORTA/cad_teste npx tsx --test scripts/testes/botoes-senha-real.test.mjs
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
const { loadPortalSuporteRoutes } = await import('../../src/apps/portal-suporte/index.ts');
const { loadPortalCrmRoutes } = await import('../../src/apps/portal-crm/index.ts');
const C = await import('../../src/lib/crypto.ts');
const { limparCacheDeModels } = await import('../../src/lib/models-cache.ts');

const p = new PrismaClient();
const f = Fastify();
before(async () => {
  f.decorate('prisma', p);
  f.decorateRequest('actor', undefined);
  f.decorateRequest('rawBody', undefined);
  await f.register(runtimeRoutes, { prefix: '/r' });
  loadPortalSuporteRoutes();
  loadPortalCrmRoutes();
});
after(async () => { await f.close(); await p.$disconnect(); });

const ANTIGA = 'senha-antiga-1';
const NOVA = 'senha-nova-22';
const SUP = 'app-sup', CRM = 'app-crm';
const hash0 = await C.hashPassword(ANTIGA);
let jwt, chaveSup, chaveCrm;

// quem → [papel global, memberships {app: papel}, Profile do Suporte, Profile do CRM]
const PESSOAS = {
  's-adm': ['user', { [SUP]: 'member' }, 'admin', null],
  's-master': ['user', { [SUP]: 'member' }, 'master', null],
  's-master2': ['user', { [SUP]: 'member' }, 'master', null],
  's-sup': ['user', { [SUP]: 'member' }, 'support', null],
  's-dev': ['user', { [SUP]: 'member' }, 'developer', null],
  's-adm-off': ['user', { [SUP]: 'member' }, 'admin', null],
  's-adm-crm': ['user', { [SUP]: 'member', [CRM]: 'admin' }, 'admin', null],
  'c-adm': ['user', { [CRM]: 'member' }, null, 'admin'],
  'c-adm-sup': ['user', { [CRM]: 'member', [SUP]: 'admin' }, null, 'admin'],
  'c-ger': ['user', { [CRM]: 'member' }, null, 'gerente'],
  'c-vend': ['user', { [CRM]: 'member' }, null, 'vendedor'],
  'c-leit': ['user', { [CRM]: 'member' }, null, 'leitura'],
  'g-admin': ['admin', {}, 'admin', 'admin'],
  'g-admin-sem-perfil': ['admin', {}, null, null],
  't-sup': ['user', { [SUP]: 'member' }, 'support', null],
  't-crm': ['user', { [CRM]: 'member' }, null, 'vendedor'],
  't-sup-crm': ['user', { [SUP]: 'member', [CRM]: 'member' }, 'support', 'vendedor'],
  't-gadm': ['admin', { [SUP]: 'member' }, 'support', null],
  't-sem': ['user', {}, null, null],
};

beforeEach(async () => {
  await p.$executeRawUnsafe('TRUNCATE users, roles, apps CASCADE');
  limparCacheDeModels();
  const papeis = {};
  for (const n of ['user', 'developer', 'admin', 'master']) papeis[n] = await p.role.create({ data: { name: n } });
  await p.user.create({ data: { id: 'u-dono', email: 'u-dono@x.test', passwordHash: hash0 } });
  for (const [id, [papel]] of Object.entries(PESSOAS)) {
    await p.user.create({ data: { id, email: id + '@x.test', passwordHash: hash0, roles: { create: [{ roleId: papeis[papel].id }] } } });
  }
  for (const [id, slug] of [[SUP, 'portal-suporte'], [CRM, 'portal-crm']]) await p.app.create({ data: { id, slug, name: slug, ownerId: 'u-dono' } });
  for (const n of ['Profile', 'Sessao']) await p.modelDef.create({ data: { appId: SUP, name: 'portal-suporte-' + n, schema: {} } });
  await p.modelDef.create({ data: { appId: CRM, name: 'portal-crm-Profile', schema: {} } });
  jwt = {};
  for (const [id, [, ms, perfil, perfilCrm]] of Object.entries(PESSOAS)) {
    for (const [appId, role] of Object.entries(ms)) await p.appMembership.create({ data: { userId: id, appId, role } });
    if (perfil) await p.modelRecord.create({ data: { appId: SUP, modelName: 'portal-suporte-Profile', data: { id, email: id + '@x.test', full_name: id, role: perfil, ...(id === 's-adm-off' ? { active: false } : {}) } } });
    if (perfilCrm) await p.modelRecord.create({ data: { appId: CRM, modelName: 'portal-crm-Profile', data: { id, email: id + '@x.test', fullName: id, role: perfilCrm } } });
    jwt[id] = { authorization: 'Bearer ' + (await C.signAccessToken({ sub: id, email: id + '@x.test', sv: C.seloDaSenha((await p.user.findUnique({ where: { id: id } })).passwordHash) })) };
  }
  for (const [appId, slug] of [[SUP, 'portal-suporte'], [CRM, 'portal-crm']]) {
    const k = C.generateApiKey();
    await p.apiKey.create({ data: { appId, name: 'comum', prefix: k.prefix, keyHash: k.hash, scopes: C.appScopes(slug) } });
    if (appId === SUP) chaveSup = { 'x-api-key': k.raw }; else chaveCrm = { 'x-api-key': k.raw };
  }
  await p.modelRecord.create({ data: { appId: SUP, modelName: 'portal-suporte-Sessao', data: { id: 'ses_s1', user_id: 's-adm', verificador: 'v1', revogada: false } } });
});

const hashDe = async (id) => (await p.user.findUnique({ where: { id } })).passwordHash;
const chamar = async (url, headers, payload) => {
  const r = await f.inject({ method: 'POST', url, headers, payload });
  let b; try { b = r.json(); } catch { b = r.body; }
  return { s: r.statusCode, b };
};
const sup = (alvo, headers, corpo = { senha: NOVA }) => chamar(`/r/portal-suporte/admin/membros/${alvo}/senha`, headers, corpo);
const crm = (alvo, headers, corpo = { senha: NOVA }) => chamar(`/r/portal-crm/equipe/membro/${alvo}/senha`, headers, corpo);
const linhasDoApp = () => p.modelRecord.count();

async function confere(r, alvo, esperado, frase) {
  assert.equal(r.s, esperado, JSON.stringify(r.b));
  if (esperado === 200) {
    assert.deepEqual(r.b, { success: true });
    assert.ok(await C.verifyPassword(NOVA, await hashDe(alvo)), 'gravou a senha');
  } else {
    if (alvo !== 'nao-existe') assert.equal(await hashDe(alvo), hash0, 'não gravou a senha');
    if (frase) assert.match(String(r.b && r.b.error), frase);
  }
}

// ── Suporte: a matriz ──
for (const [quem, alvo, esperado, frase] of [
  ['s-adm', 't-sup', 200],
  ['s-adm', 't-sem', 200],
  ['s-master', 't-sup', 200],
  ['s-adm', 't-sup-crm', 403, /usa outro sistema/],
  ['s-adm-crm', 't-sup-crm', 200], // administra o CRM na plataforma
  ['s-adm', 't-gadm', 403, /usa outro sistema/],
  ['s-adm', 't-crm', 403, /usa outro sistema/],
  ['s-adm', 'nao-existe', 404],
  // Master do portal: só outro master redefine (papel cru, como no POST /admin/membros).
  ['s-adm', 's-master', 403, /Só o master/],
  ['g-admin', 's-master', 403, /Só o master/], // perfil admin no Suporte, como o 490b
  ['s-master2', 's-master', 200],
  ['s-master', 's-master', 200],
  ['s-sup', 't-sem', 403, /Só o administrador/],
  ['s-dev', 't-sem', 403, /Só o administrador/],
  ['s-adm-off', 't-sem', 403, /desativado/],
  ['g-admin', 't-sup-crm', 200],
  ['g-admin', 't-gadm', 200],
  ['g-admin-sem-perfil', 't-sem', 403, /Sem permissão/], // a guarda de sessão recusa antes
  ['c-adm', 't-sem', 403], // sem vínculo com o Suporte: o runtime recusa
]) {
  test(`Suporte: ${quem} → ${alvo} = ${esperado}`, async () => {
    const antes = await linhasDoApp();
    await confere(await sup(alvo, jwt[quem]), alvo, esperado, frase);
    assert.equal(await linhasDoApp(), antes, 'não grava nada no app');
  });
}
test('Suporte: chave do app sem pessoa → 401 sem gravar', async () => {
  await confere(await sup('t-sup', chaveSup), 't-sup', 401);
});
test('Suporte: chave + sessão do admin, sem JWT → 401 sem gravar', async () => {
  await confere(await sup('t-sup', { ...chaveSup, 'x-portal-sessao': 's1.v1' }), 't-sup', 401, /Entre novamente/);
  // contraste: a mesma sessão abre outra rota do Suporte (a sessão vale)
  const r = await f.inject({ method: 'GET', url: '/r/portal-suporte/auth/me', headers: { ...chaveSup, 'x-portal-sessao': 's1.v1' } });
  assert.equal(r.statusCode, 200, r.body);
});
test('Suporte: sem credencial → 401 sem gravar', async () => {
  await confere(await sup('t-sup', {}), 't-sup', 401);
});
test('Suporte: corpo fora da regra → 400 sem gravar; campo extra é ignorado', async () => {
  for (const corpo of [{ senha: '1234567' }, { senha: 12345678 }, { password: NOVA }, { senha: 'ã'.repeat(37) }]) {
    await confere(await sup('t-sup', jwt['s-adm'], corpo), 't-sup', 400);
  }
  const r = await sup('t-sup', jwt['s-adm'], { senha: NOVA, password: 'outra-senha-99' });
  await confere(r, 't-sup', 200);
  assert.equal(await C.verifyPassword('outra-senha-99', await hashDe('t-sup')), false);
});

// ── CRM: a matriz ──
for (const [quem, alvo, esperado, frase] of [
  ['c-adm', 't-crm', 200],
  ['c-adm', 't-sup-crm', 403, /usa outro sistema/],
  ['c-adm-sup', 't-sup-crm', 200],
  ['c-adm', 't-gadm', 403],
  ['c-adm', 'nao-existe', 404],
  ['c-ger', 't-crm', 403, /Só o admin do CRM/],
  ['c-vend', 't-crm', 403, /Só o admin do CRM/],
  ['c-leit', 't-crm', 403],
  ['g-admin', 't-sup-crm', 200],
  ['g-admin-sem-perfil', 't-crm', 403, /Só o admin do CRM/],
  ['s-adm', 't-crm', 403], // sem vínculo com o CRM: o runtime recusa
]) {
  test(`CRM: ${quem} → ${alvo} = ${esperado}`, async () => {
    const antes = await linhasDoApp();
    await confere(await crm(alvo, jwt[quem]), alvo, esperado, frase);
    assert.equal(await linhasDoApp(), antes, 'não grava nada no app');
  });
}
test('CRM: chave do app → recusada sem gravar', async () => {
  const r = await crm('t-crm', chaveCrm);
  assert.ok([401, 403].includes(r.s), JSON.stringify(r));
  assert.equal(await hashDe('t-crm'), hash0);
});
test('CRM: sem credencial → 401 sem gravar', async () => {
  await confere(await crm('t-crm', {}), 't-crm', 401);
});
test('CRM: corpo fora da regra → 400 sem gravar', async () => {
  for (const corpo of [{ senha: '1234567' }, { senha: 12345678 }, { password: NOVA }, { senha: 'ã'.repeat(37) }]) {
    await confere(await crm('t-crm', jwt['c-adm'], corpo), 't-crm', 400);
  }
});
test('CRM: PATCH /equipe/membro/:id não grava senha', async () => {
  const r = await f.inject({ method: 'PATCH', url: '/r/portal-crm/equipe/membro/t-crm', headers: jwt['c-adm'], payload: { password: NOVA, senha: NOVA, passwordHash: 'x' } });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(await hashDe('t-crm'), hash0);
});
