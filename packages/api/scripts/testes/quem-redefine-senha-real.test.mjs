// Quem redefine a senha e o telefone de quem (podeAgirSobre), pela API real.
// Exige banco local chamado cad_teste (o teste apaga tabelas). Sem ele, REPROVA.
//   DATABASE_URL=postgresql://...@127.0.0.1:PORTA/cad_teste npx tsx --test scripts/testes/quem-redefine-senha-real.test.mjs
// O alvo do teste (núcleo) pode ser trocado por QRS_ALVO, para o runner de mutação.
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
const { loadPortalHorasRoutes } = await import('../../src/apps/portal-horas/index.ts');
const { buildHandlerCtx } = await import('../../src/lib/build-handler-ctx.ts');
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
  loadPortalHorasRoutes();
});
after(async () => { await f.close(); await p.$disconnect(); });

const ANTIGA = 'senha-antiga-1';
const NOVA = 'senha-nova-22';
const SUP = 'app-sup', HOR = 'app-hor', CRM = 'app-crm';
const hash0 = await C.hashPassword(ANTIGA);
const FONE0 = '19990000000';
const FONE1 = '11988887777';
let jwt, chaveSup;

// quem → [papel global, memberships {app: papel}, dono de, Profile do Suporte, StaffProfile do Horas]
const PESSOAS = {
  'a-sup': ['user', { [SUP]: 'member' }, null, 'admin', null],
  'a-hor': ['user', { [HOR]: 'member' }, null, null, 'admin'],
  'a-hor-crm': ['user', { [HOR]: 'member', [CRM]: 'gerente' }, null, null, 'admin'],
  'a-hor-crm-owner': ['user', { [HOR]: 'member', [CRM]: 'owner' }, null, null, 'admin'],
  'a-hor-crm-member': ['user', { [HOR]: 'member', [CRM]: 'member' }, null, null, 'admin'],
  'a-hor-dono-crm': ['user', { [HOR]: 'member' }, CRM, null, 'admin'],
  'g-admin': ['admin', {}, null, 'admin', 'admin'],
  // Só `admin` global entra em qualquer app pelo runtime; o master precisa do vínculo.
  'g-master': ['master', { [HOR]: 'member', [SUP]: 'member' }, null, 'admin', 'admin'],
  'g-dev': ['developer', { [HOR]: 'member', [SUP]: 'member' }, null, 'admin', 'admin'],
  't-sup': ['user', { [SUP]: 'member' }, null, 'support', null],
  't-hor': ['user', { [HOR]: 'member' }, null, null, null],
  't-sup-crm': ['user', { [SUP]: 'member', [CRM]: 'member' }, null, 'support', null],
  't-hor-crm': ['user', { [HOR]: 'member', [CRM]: 'member' }, null, null, null],
  't-gadm': ['admin', { [SUP]: 'member' }, null, 'support', null],
  't-gmaster-sem-perfil': ['master', {}, null, null, null],
  't-dono-x': ['user', { [SUP]: 'member', [HOR]: 'member' }, 'app-x', 'support', null],
  't-crm-sem-perfil': ['user', { [CRM]: 'member' }, null, null, null],
  't-sem': ['user', {}, null, null, null],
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
  for (const [id, slug] of [[SUP, 'portal-suporte'], [HOR, 'time-management'], [CRM, 'portal-crm'], ['app-x', 'app-x']]) {
    const dono = Object.entries(PESSOAS).find(([, x]) => x[2] === id)?.[0] || 'u-dono';
    await p.app.create({ data: { id, slug, name: slug, ownerId: dono } });
  }
  for (const n of ['Profile', 'Sessao']) await p.modelDef.create({ data: { appId: SUP, name: 'portal-suporte-' + n, schema: {} } });
  await p.modelDef.create({ data: { appId: HOR, name: 'time-management-StaffProfile', schema: {} } });
  jwt = {};
  for (const [id, [, ms, , perfil, staff]] of Object.entries(PESSOAS)) {
    for (const [appId, role] of Object.entries(ms)) await p.appMembership.create({ data: { userId: id, appId, role } });
    if (perfil) await p.modelRecord.create({ data: { appId: SUP, modelName: 'portal-suporte-Profile', data: { id, email: id + '@x.test', full_name: id, role: perfil, phone: FONE0 } } });
    if (staff) await p.modelRecord.create({ data: { appId: HOR, modelName: 'time-management-StaffProfile', data: { id, email: id + '@x.test', full_name: id, role: staff } } });
    jwt[id] = { authorization: 'Bearer ' + (await C.signAccessToken({ sub: id, email: id + '@x.test', sv: C.seloDaSenha((await p.user.findUnique({ where: { id: id } })).passwordHash) })) };
  }
  const k = C.generateApiKey();
  await p.apiKey.create({ data: { appId: SUP, name: 'comum', prefix: k.prefix, keyHash: k.hash, scopes: C.appScopes('portal-suporte') } });
  chaveSup = { 'x-api-key': k.raw };
  await p.modelRecord.create({ data: { appId: SUP, modelName: 'portal-suporte-Sessao', data: { id: 'ses_s1', user_id: 'a-sup', verificador: 'v1', revogada: false } } });
});

const hashDe = async (id) => (await p.user.findUnique({ where: { id } })).passwordHash;
const perfis = async (id) => (await p.modelRecord.findMany({ where: { modelName: 'portal-suporte-Profile' } })).filter((r) => r.data.id === id).map((r) => r.data);
const foneDe = async (id) => (await perfis(id))[0]?.phone;
const chamar = async (method, url, headers, payload) => {
  const r = await f.inject({ method, url, headers, payload });
  return { s: r.statusCode, b: r.json() };
};
const horasCria = (quem, alvo, extra = {}) => chamar('POST', '/r/portal-horas/users', jwt[quem], { email: alvo + '@x.test', fullName: 'X', password: NOVA, trocar_senha: true, ...extra });
const membro = (quem, alvo, extra = {}, headers = jwt[quem]) => chamar('POST', '/r/portal-suporte/admin/membros', headers, { email: alvo + '@x.test', nome: 'Y', role: 'support', phone: FONE1, senha: NOVA, ...extra });
const perfilPut = (quem, alvo, corpo) => chamar('PUT', '/r/portal-suporte/profiles/' + alvo, jwt[quem], corpo);

// ── Horas POST /users: a matriz ──
for (const [quem, alvo, esperado] of [
  ['a-hor', 't-hor', 201],
  ['a-hor', 't-sem', 201],
  ['a-hor', 't-hor-crm', 403],
  ['a-hor', 't-sup', 403], // alvo só do Suporte, pedido vindo do Horas
  ['a-hor', 't-gadm', 403],
  ['a-hor', 't-gmaster-sem-perfil', 403],
  ['a-hor', 't-dono-x', 403],
  ['a-hor-crm', 't-hor-crm', 201],
  ['a-hor-crm-owner', 't-hor-crm', 201],
  ['a-hor-dono-crm', 't-hor-crm', 201],
  ['a-hor-crm-member', 't-hor-crm', 403],
  ['a-hor-crm', 't-sup-crm', 403],
  ['g-dev', 't-hor-crm', 403],
  ['g-admin', 't-hor-crm', 201],
  ['g-admin', 't-gadm', 201],
  ['g-master', 't-hor-crm', 201],
]) {
  test(`Horas POST /users: ${quem} → ${alvo} = ${esperado}`, async () => {
    const r = await horasCria(quem, alvo);
    assert.equal(r.s, esperado, JSON.stringify(r.b));
    if (esperado === 403) {
      assert.equal(await hashDe(alvo), hash0, 'não gravou a senha');
      assert.match(r.b.error, /usa outro sistema/);
      const staff = await p.modelRecord.count({ where: { modelName: 'time-management-StaffProfile', data: { path: ['email'], equals: alvo + '@x.test' } } });
      assert.equal(staff, 0, 'não criou StaffProfile');
    } else {
      assert.ok(await C.verifyPassword(NOVA, await hashDe(alvo)), 'gravou a senha');
    }
  });
}
test('Horas POST /users: id explícito de conta protegida é recusado', async () => {
  const r = await horasCria('a-hor', 't-sem', { id: 't-gadm' });
  assert.equal(r.s, 403);
  assert.equal(await hashDe('t-gadm'), hash0);
  const c = await horasCria('a-hor', 't-sem', { id: 't-hor' });
  assert.equal(c.s, 201, 'contraste: id explícito alcançável passa');
  assert.ok(await C.verifyPassword(NOVA, await hashDe('t-hor')));
});
test('Horas PATCH /users/:id: trocar o e-mail para o de conta de outro app não abre a senha dela', async () => {
  // O id do StaffProfile é o da conta: um id `sp-*` seria renomeado pela própria rota.
  await p.modelRecord.create({ data: { appId: HOR, modelName: 'time-management-StaffProfile', data: { id: 't-hor', email: 't-hor@x.test', full_name: 'Z', role: 'user' } } });
  // Contraste antes da troca de e-mail: a mesma chamada de senha passa para a conta do próprio app.
  assert.equal((await chamar('PATCH', '/r/portal-horas/users/t-hor', jwt['a-hor'], { password: NOVA })).s, 200, 'contraste');
  assert.ok(await C.verifyPassword(NOVA, await hashDe('t-hor')));
  await p.user.update({ where: { id: 't-hor' }, data: { passwordHash: hash0 } });
  assert.equal((await chamar('PATCH', '/r/portal-horas/users/t-hor', jwt['a-hor'], { email: 't-hor-crm@x.test' })).s, 200);
  const r = await chamar('PATCH', '/r/portal-horas/users/t-hor', jwt['a-hor'], { password: NOVA });
  assert.equal(r.s, 403, JSON.stringify(r.b));
  assert.equal(await hashDe('t-hor-crm'), hash0);
  assert.equal(await hashDe('t-hor'), hash0);
});

// ── Suporte POST /admin/membros ──
for (const [alvo, esperado, temPerfil] of [
  ['t-sup', 201, true],
  ['t-sem', 201, false],
  ['t-sup-crm', 403, true],
  ['t-crm-sem-perfil', 403, false],
  ['t-gmaster-sem-perfil', 403, false],
  ['t-gadm', 403, true],
  ['t-hor', 403, false],
]) {
  test(`Suporte Adicionar membro: a-sup → ${alvo} = ${esperado}`, async () => {
    const antes = await perfis(alvo);
    const r = await membro('a-sup', alvo);
    assert.equal(r.s, esperado, JSON.stringify(r.b));
    if (esperado === 403) {
      assert.equal(r.b.codigo, 'fora_do_alcance');
      assert.equal(await hashDe(alvo), hash0, 'não gravou a senha');
      assert.deepEqual(await perfis(alvo), antes, temPerfil ? 'perfil intacto' : 'nenhum perfil criado');
    } else {
      assert.ok(await C.verifyPassword(NOVA, await hashDe(alvo)));
      assert.equal(await foneDe(alvo), FONE1);
    }
  });
}
test('Suporte Adicionar membro: admin global alcança quem usa outro app', async () => {
  assert.equal((await membro('g-admin', 't-crm-sem-perfil')).s, 201);
  assert.equal(await foneDe('t-crm-sem-perfil'), FONE1);
});
test('Suporte Adicionar membro: o próprio telefone só muda por outro admin', async () => {
  const r = await membro('a-sup', 'a-sup', { role: 'admin', senha: '' });
  assert.equal(r.s, 403, JSON.stringify(r.b));
  assert.equal(r.b.codigo, 'telefone_proprio');
  assert.equal(await foneDe('a-sup'), FONE0);
  assert.equal((await membro('a-sup', 'a-sup', { role: 'admin', senha: '', phone: '(19) 99000-0000' })).s, 201, 'mesmo número passa');
  assert.equal((await membro('g-admin', 'g-admin', { role: 'admin', senha: '' })).s, 201, 'admin global troca o próprio');
  assert.equal(await foneDe('g-admin'), FONE1);
});
test('Suporte Adicionar membro: só sessão do portal, sem JWT, não alcança outra pessoa', async () => {
  const r = await membro('a-sup', 't-sup', {}, { ...chaveSup, 'x-portal-sessao': 's1.v1' });
  assert.equal(r.s, 403, JSON.stringify(r.b));
  assert.equal(await hashDe('t-sup'), hash0);
  assert.equal(await foneDe('t-sup'), FONE0);
});

// ── Suporte PUT /profiles/:id: telefone ──
for (const [quem, alvo, esperado] of [
  ['a-sup', 't-sup', 200],
  ['a-sup', 't-sup-crm', 403],
  ['a-sup', 't-gadm', 403], // R11
  ['a-sup', 'a-sup', 403], // R12
  ['g-admin', 'g-admin', 200],
  ['g-admin', 't-sup-crm', 200],
  ['g-dev', 'g-dev', 403],
]) {
  test(`Suporte PUT /profiles: ${quem} troca o telefone de ${alvo} = ${esperado}`, async () => {
    const r = await perfilPut(quem, alvo, { phone: FONE1 });
    assert.equal(r.s, esperado, JSON.stringify(r.b));
    assert.equal(await foneDe(alvo), esperado === 200 ? FONE1 : FONE0);
  });
}
test('Suporte PUT /profiles: mesmo número formatado e mudança sem telefone passam', async () => {
  assert.equal((await perfilPut('a-sup', 'a-sup', { phone: '(19) 99000-0000', full_name: 'Novo' })).s, 200);
  assert.equal((await perfilPut('a-sup', 't-sup-crm', { full_name: 'Outro' })).s, 200);
  assert.equal((await perfis('t-sup-crm'))[0].full_name, 'Outro');
  assert.equal((await perfilPut('a-sup', 't-sup-crm', { phone: '' })).s, 403, 'apagar o telefone também é trocar');
  assert.equal(await foneDe('t-sup-crm'), FONE0);
});

// A URL pode trazer a chave da linha (model_records.id) em vez do id da conta: o alvo é a conta dona da linha.
const chaveDaLinha = async (id) => (await p.modelRecord.findMany({ where: { modelName: 'portal-suporte-Profile' } })).find((r) => r.data.id === id).id;
for (const [quem, alvo, esperado] of [
  ['a-sup', 't-sup-crm', 403],
  ['a-sup', 'a-sup', 403],
  ['a-sup', 't-sup', 200],
]) {
  test(`Suporte PUT /profiles pela chave da linha: ${quem} troca o telefone de ${alvo} = ${esperado}`, async () => {
    const chave = await chaveDaLinha(alvo);
    assert.notEqual(chave, alvo);
    const r = await perfilPut(quem, chave, { phone: FONE1 });
    assert.equal(r.s, esperado, JSON.stringify(r.b));
    assert.equal(await foneDe(alvo), esperado === 200 ? FONE1 : FONE0);
    if (alvo === quem) assert.match(r.b.error, /O seu telefone/);
  });
}
test('Suporte PUT /profiles: perfil inexistente não grava', async () => {
  const r = await perfilPut('a-sup', 'nao-existe', { phone: FONE1 });
  assert.equal(r.s, 404, JSON.stringify(r.b));
  assert.equal(await p.modelRecord.count({ where: { modelName: 'portal-suporte-Profile', data: { path: ['phone'], equals: FONE1 } } }), 0);
});

// ── Núcleo: quem pede é fixado na montagem do ctx ──
const ctxDe = (user, appId = HOR) => buildHandlerCtx({ method: 'POST', params: {}, query: {}, body: null, rawBody: null, headers: {}, user, app: { id: appId, slug: 'x', name: 'x' }, models: {}, prisma: p });
test('núcleo: chave, webhook ou sem pessoa não alcançam ninguém', async () => {
  for (const u of [null, undefined, {}, { type: 'apiKey', appSlug: 'x', scopes: [] }, { type: 'webhook', id: 'g-admin' }, { id: '' }, { id: 5 }]) {
    const ctx = await ctxDe(u);
    assert.equal(await ctx.users.podeAgirSobre('t-hor'), false, JSON.stringify(u));
    assert.equal(await ctx.users.podeGravarTelefone('t-hor'), false);
    await assert.rejects(ctx.users.setPassword('t-hor', NOVA), /not allowed/);
  }
  assert.equal(await hashDe('t-hor'), hash0);
  assert.equal(await (await ctxDe({ id: 'a-hor' })).users.podeAgirSobre('t-hor'), true, 'contraste');
});
test('núcleo: mexer em ctx.user depois de montado, ou papéis falsos no user, não muda nada', async () => {
  const ctx = await ctxDe({ id: 'a-hor', roles: ['admin', 'master'] });
  ctx.user.id = 'g-admin';
  assert.equal(await ctx.users.podeAgirSobre('t-hor-crm'), false);
  await assert.rejects(ctx.users.setPassword('t-hor-crm', NOVA), /not allowed/);
  assert.equal(await hashDe('t-hor-crm'), hash0);
  const adm = await ctxDe({ id: 'g-admin' });
  assert.equal(await adm.users.podeAgirSobre('t-hor-crm'), true, 'contraste');
});
test('núcleo: o app que chama vem do ctx, não de argumento', async () => {
  const doHoras = await ctxDe({ id: 'a-sup' }, HOR);
  assert.equal(await doHoras.users.podeAgirSobre('t-sup'), false);
  assert.equal(await doHoras.users.podeAgirSobre('t-sup', SUP), false, 'argumento extra é ignorado');
  const doSuporte = await ctxDe({ id: 'a-sup' }, SUP);
  assert.equal(await doSuporte.users.podeAgirSobre('t-sup'), true, 'contraste');
});
test('núcleo: a própria pessoa alcança a si mesma, mas o próprio telefone só sendo admin global', async () => {
  const eu = await ctxDe({ id: 't-hor-crm' });
  assert.equal(await eu.users.podeAgirSobre('t-hor-crm'), true);
  assert.equal(await eu.users.podeGravarTelefone('t-hor-crm'), false);
  assert.equal(await (await ctxDe({ id: 'g-master' })).users.podeGravarTelefone('g-master'), true);
  await eu.users.setPassword('t-hor-crm', NOVA);
  assert.ok(await C.verifyPassword(NOVA, await hashDe('t-hor-crm')));
});
test('núcleo: papel global com espaços e maiúsculas ainda conta; developer não', async () => {
  await p.role.update({ where: { name: 'admin' }, data: { name: ' Admin ' } });
  assert.equal(await (await ctxDe({ id: 'g-admin' })).users.podeAgirSobre('t-hor-crm'), true);
  assert.equal(await (await ctxDe({ id: 'a-hor' })).users.podeAgirSobre('t-gadm'), false, 'alvo admin global com o nome sujo segue protegido');
  assert.equal(await (await ctxDe({ id: 'g-dev' })).users.podeAgirSobre('t-hor-crm'), false);
});
test('núcleo: erro de banco recusa', async () => {
  const ctx = await buildHandlerCtx({ method: 'POST', params: {}, query: {}, body: null, rawBody: null, headers: {}, user: { id: 'g-admin' }, app: { id: HOR, slug: 'x', name: 'x' }, models: {}, prisma: { userRole: { findMany: async () => { throw new Error('caiu'); } } } });
  assert.equal(await ctx.users.podeAgirSobre('t-hor'), false);
  assert.equal(await ctx.users.podeGravarTelefone('t-hor'), false);
});
