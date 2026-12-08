// O JWT anterior deixa de valer quando a senha muda (selo `sv`), e a redefinição por outra
// pessoa apaga as sessões do portal da conta. Pela API real: /v1/auth, /v1/users e o runtime.
// Exige banco local chamado cad_teste (o teste apaga tabelas). Sem ele, REPROVA.
//   DATABASE_URL=postgresql://...@127.0.0.1:PORTA/cad_teste node --import tsx --test scripts/testes/login-depois-da-senha-real.test.mjs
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
const { SignJWT } = await import('jose');
const { authRoutes } = await import('../../src/modules/auth/routes.ts');
const { userRoutes } = await import('../../src/modules/users/routes.ts');
const { runtimeRoutes } = await import('../../src/modules/runtime/routes.ts');
const { loadPortalSuporteRoutes } = await import('../../src/apps/portal-suporte/index.ts');
const { loadPortalCrmRoutes } = await import('../../src/apps/portal-crm/index.ts');
const { buildHandlerCtx } = await import('../../src/lib/build-handler-ctx.ts');
const { encerrarSessoesDoPortal } = await import('../../src/lib/sessoes-do-portal.ts');
const R = await import('../../src/lib/recuperacao-senha.ts');
const C = await import('../../src/lib/crypto.ts');
const { limparCacheDeModels } = await import('../../src/lib/models-cache.ts');
const { limparErrosDeTroca } = await import('../../src/lib/change-password.ts');

const p = new PrismaClient();
const f = Fastify();
before(async () => {
  f.decorate('prisma', p);
  f.decorateRequest('actor', undefined);
  f.decorateRequest('rawBody', undefined);
  await f.register(authRoutes, { prefix: '/v1/auth' });
  await f.register(userRoutes, { prefix: '/v1/users' });
  await f.register(runtimeRoutes, { prefix: '/r' });
  loadPortalSuporteRoutes();
  loadPortalCrmRoutes();
});
after(async () => { await f.close(); await p.$disconnect(); });

const ANTIGA = 'senha-antiga-1', NOVA = 'senha-nova-22';
const SUP = { id: 'app-sup', slug: 'portal-suporte' }, CRM = 'app-crm';
const hash0 = await C.hashPassword(ANTIGA);
const SEGREDO = new TextEncoder().encode(process.env.JWT_SECRET ?? 'dev-secret');

beforeEach(async () => {
  await p.$executeRawUnsafe('TRUNCATE users, roles, apps CASCADE');
  limparCacheDeModels();
  limparErrosDeTroca();
  const adm = await p.role.create({ data: { name: 'admin' } });
  await p.role.create({ data: { name: 'user' } });
  for (const id of ['u1', 'u2', 's-adm', 'c-adm']) await p.user.create({ data: { id, email: id + '@x.test', passwordHash: hash0 } });
  await p.user.create({ data: { id: 'g-adm', email: 'g-adm@x.test', passwordHash: hash0, roles: { create: [{ roleId: adm.id }] } } });
  await p.app.create({ data: { id: SUP.id, slug: SUP.slug, name: SUP.slug, ownerId: 'g-adm' } });
  await p.app.create({ data: { id: CRM, slug: 'portal-crm', name: 'crm', ownerId: 'g-adm' } });
  await p.app.create({ data: { id: 'app-x', slug: 'app-x', name: 'x', ownerId: 'g-adm' } });
  for (const n of ['Profile', 'Sessao']) await p.modelDef.create({ data: { appId: SUP.id, name: 'portal-suporte-' + n, schema: {} } });
  await p.modelDef.create({ data: { appId: CRM, name: 'portal-crm-Profile', schema: {} } });
  await p.modelDef.create({ data: { appId: 'app-x', name: 'portal-suporte-Sessao', schema: {} } });
  for (const [id, papel] of [['u1', 'support'], ['u2', 'support'], ['s-adm', 'admin']]) {
    await p.modelRecord.create({ data: { appId: SUP.id, modelName: 'portal-suporte-Profile', data: { id, email: id + '@x.test', role: papel } } });
    await p.appMembership.create({ data: { userId: id, appId: SUP.id, role: id === 's-adm' ? 'admin' : 'member' } });
  }
  await p.appMembership.create({ data: { userId: 'u1', appId: CRM, role: 'member' } });
  await p.appMembership.create({ data: { userId: 'c-adm', appId: CRM, role: 'admin' } });
  await p.appMembership.create({ data: { userId: 's-adm', appId: CRM, role: 'admin' } });
  for (const [id, papel] of [['u1', 'vendedor'], ['c-adm', 'admin'], ['s-adm', 'admin']]) {
    await p.modelRecord.create({ data: { appId: CRM, modelName: 'portal-crm-Profile', data: { id, email: id + '@x.test', role: papel } } });
  }
});

// ── ajudantes ──
const login = async (id, senha = ANTIGA) => {
  const r = await f.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: id + '@x.test', password: senha } });
  return { s: r.statusCode, b: r.json() };
};
const bearer = (t) => ({ authorization: 'Bearer ' + t });
const jwtDe = async (id, senha = ANTIGA) => { const r = await login(id, senha); assert.equal(r.s, 200, JSON.stringify(r.b)); return r.b; };
const me = async (token) => (await f.inject({ method: 'GET', url: '/v1/auth/me', headers: bearer(token) })).statusCode;
const SID = (c) => c.repeat(16), VER = 'f'.repeat(48);
const sessoesDe = async (uid, appId = SUP.id) => (await p.modelRecord.findMany({ where: { appId, modelName: 'portal-suporte-Sessao' } })).filter((r) => r.data.user_id === uid);
const criarSessao = async (token, sid) => (await f.inject({ method: 'POST', url: '/r/portal-suporte/auth/sessao/criar', headers: bearer(token), payload: { sid, verificador: VER } })).statusCode;
const sessaoCrua = (sid, uid, appId = SUP.id) => p.modelRecord.create({ data: { appId, modelName: 'portal-suporte-Sessao', data: { id: 'ses_' + sid, user_id: uid, verificador: VER, revogada: false, expira_em: new Date(Date.now() + 864e5).toISOString() } } });
const jwtCru = (claims, iat) => new SignJWT(claims).setProtectedHeader({ alg: 'HS256' }).setSubject('u1').setIssuedAt(iat).setExpirationTime(Math.max(iat, Math.floor(Date.now() / 1000)) + 3600).sign(SEGREDO);

// ── emissão ──
test('login, renovação e cadastro emitem JWT com selo que vale', async () => {
  const l = await jwtDe('u1');
  assert.equal(await me(l.token), 200);
  const r = await f.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: l.refreshToken } });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(await me(r.json().accessToken ?? r.json().token), 200);
  await p.role.create({ data: { name: 'developer' } });
  const c = await f.inject({ method: 'POST', url: '/v1/auth/register', payload: { email: 'novo@x.test', password: NOVA } });
  assert.equal(c.statusCode, 201, c.body);
  assert.equal(await me(c.json().token), 200);
  for (const t of [l.token, r.json().accessToken ?? r.json().token, c.json().token]) {
    const sv = JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()).sv;
    assert.match(sv, /^[A-Za-z0-9_-]{22}$/);
  }
});

// ── cada gravação de senha derruba o JWT anterior, em /v1 e no runtime (172) ──
const GRAVACOES = [
  ['admin pelo Suporte (519)', async () => { const t = (await jwtDe('s-adm')).token; return f.inject({ method: 'POST', url: '/r/portal-suporte/admin/membros/u1/senha', headers: bearer(t), payload: { senha: NOVA } }); }],
  ['admin pelo CRM', async () => { const t = (await jwtDe('s-adm')).token; /* administra o CRM e o Suporte */ return f.inject({ method: 'POST', url: '/r/portal-crm/equipe/membro/u1/senha', headers: bearer(t), payload: { senha: NOVA } }); }],
  ['admin global por /v1/users', async () => { const t = (await jwtDe('g-adm')).token; return f.inject({ method: 'POST', url: '/v1/users/u1/password', headers: bearer(t), payload: { password: NOVA } }); }],
  ['ctx.users.setPassword', async () => {
    const ctx = await buildHandlerCtx({ prisma: p, app: { id: SUP.id, slug: SUP.slug, name: SUP.slug, ownerId: 'g-adm' }, user: { id: 'g-adm' }, method: 'POST', params: {}, query: {}, body: {}, rawBody: null, headers: {}, models: {} });
    await ctx.users.setPassword('u1', NOVA); return { statusCode: 200 };
  }],
  ['recuperação por código', async () => {
    const { codigo } = await R.pedirCodigo(p, SUP, { email: 'u1@x.test' });
    assert.deepEqual(await R.redefinirComCodigo(p, SUP, { email: 'u1@x.test', codigo, senha: NOVA }), { ok: true });
    return { statusCode: 200 };
  }],
];
for (const [nome, grava] of GRAVACOES) {
  test(`${nome}: o JWT anterior dá 401 em /v1 e no runtime, e não abre sessão`, async () => {
    const velho = (await jwtDe('u1')).token;
    assert.equal(await me(velho), 200, 'contraste: antes vale');
    assert.equal(await criarSessao(velho, SID('a')), 201, 'contraste: antes abre sessão');
    await sessaoCrua(SID('b'), 'u2');
    await sessaoCrua(SID('c'), 'u1', 'app-x');
    const r = await grava();
    assert.equal(r.statusCode, 200, r.body);
    assert.ok(await C.verifyPassword(NOVA, (await p.user.findUnique({ where: { id: 'u1' } })).passwordHash), 'gravou');
    assert.equal(await me(velho), 401);
    assert.equal(await criarSessao(velho, SID('d')), 401);
    assert.equal((await sessoesDe('u1')).length, 0, 'as sessões do portal da conta caíram, e nenhuma nova');
    assert.equal((await sessoesDe('u2')).length, 1, 'a de outra conta fica');
    assert.equal((await sessoesDe('u1', 'app-x')).length, 1, 'a de outro app com o mesmo model fica');
    const novo = (await jwtDe('u1', NOVA)).token;
    assert.equal(await me(novo), 200, 'contraste: o JWT da senha nova vale');
    assert.equal(await criarSessao(novo, SID('e')), 201, 'contraste: e abre sessão');
  });
}

test('troca própria pelo Suporte (160): o JWT velho morre, o devolvido vale, a sessão atual fica', async () => {
  const l = await jwtDe('u1');
  assert.equal(await criarSessao(l.token, SID('a')), 201);
  await sessaoCrua(SID('b'), 'u1');
  const r = await f.inject({ method: 'POST', url: '/r/portal-suporte/auth/change-password', headers: { ...bearer(l.token), 'x-portal-sessao': `${SID('a')}.${VER}` }, payload: { current_password: ANTIGA, new_password: NOVA, refresh_token: l.refreshToken } });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(await me(l.token), 401);
  assert.equal(await me(r.json().token), 200);
  const s = await sessoesDe('u1');
  assert.deepEqual(s.map((x) => [x.data.id, x.data.revogada]).sort(), [['ses_' + SID('a'), false], ['ses_' + SID('b'), true]]);
  const rr = await f.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: l.refreshToken } });
  assert.equal(rr.statusCode, 200, 'o refresh mantido renova');
  assert.equal(await me(rr.json().accessToken ?? rr.json().token), 200, 'e o JWT renovado tem o selo novo');
});
test('troca própria por /v1/users (isSelf): devolve JWT novo que vale; o velho dá 401', async () => {
  const t = (await jwtDe('u1')).token;
  const r = await f.inject({ method: 'POST', url: '/v1/users/u1/password', headers: bearer(t), payload: { password: NOVA } });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(await me(t), 401);
  assert.equal(await me(r.json().token), 200);
});
test('admin por /v1/users não devolve token', async () => {
  const t = (await jwtDe('g-adm')).token;
  const r = await f.inject({ method: 'POST', url: '/v1/users/u1/password', headers: bearer(t), payload: { password: NOVA } });
  assert.deepEqual(r.json(), { success: true });
  assert.equal(await me(t), 200, 'o JWT do admin segue valendo');
});
test('trocar para a mesma senha também derruba o JWT anterior', async () => {
  const t = (await jwtDe('u1')).token;
  const g = (await jwtDe('g-adm')).token;
  assert.equal((await f.inject({ method: 'POST', url: '/v1/users/u1/password', headers: bearer(g), payload: { password: ANTIGA } })).statusCode, 200);
  assert.equal(await me(t), 401);
});
test('selo do hash antigo depois da troca (corrida login ∥ troca): 401', async () => {
  const g = (await jwtDe('g-adm')).token;
  assert.equal((await f.inject({ method: 'POST', url: '/v1/users/u1/password', headers: bearer(g), payload: { password: NOVA } })).statusCode, 200);
  const comHashAntigo = await C.signAccessToken({ sub: 'u1', email: 'u1@x.test', sv: C.seloDaSenha(hash0) });
  assert.equal(await me(comHashAntigo), 401);
});
test('corrida real: login com a senha antiga ∥ troca, 15 rodadas: nenhum JWT da senha antiga sobrevive', async () => {
  const g = (await jwtDe('g-adm')).token;
  let logins = 0;
  for (let i = 0; i < 15; i++) {
    const senhaAtual = i % 2 ? NOVA : ANTIGA, outra = i % 2 ? ANTIGA : NOVA;
    const [l] = await Promise.all([login('u1', senhaAtual), f.inject({ method: 'POST', url: '/v1/users/u1/password', headers: bearer(g), payload: { password: outra } })]);
    if (l.s === 200) { logins++; assert.equal(await me(l.b.token), 401, `rodada ${i}`); }
  }
  console.log('# logins que venceram a troca:', logins);
  assert.ok(logins > 0, 'nenhum login venceu a troca: a corrida não foi exercitada');
});

// ── transição e adulteração ──
test('JWT sem selo: antes do corte vale; depois do corte, 401', async () => {
  const antes = await jwtCru({ email: 'u1@x.test' }, C.SEM_SELO_ATE - 3600);
  const depois = await jwtCru({ email: 'u1@x.test' }, C.SEM_SELO_ATE + 1);
  assert.equal(await me(antes), 200);
  assert.equal(await me(depois), 401);
});
test('selo adulterado, curto ou de outra conta: 401, sem lançar', async () => {
  const agora = Math.floor(Date.now() / 1000);
  const certo = C.seloDaSenha(hash0);
  assert.equal(await me(await jwtCru({ email: 'u1@x.test', sv: certo }, agora)), 200, 'contraste');
  for (const sv of [certo.slice(0, -1) + (certo.endsWith('A') ? 'B' : 'A'), certo.slice(0, 10), '', certo + 'x']) {
    assert.equal(await me(await jwtCru({ email: 'u1@x.test', sv }, agora)), 401, JSON.stringify(sv));
  }
  // O auxiliar promete falso sem lançar, para quem chamar fora do try do resolveActor.
  for (const sv of [certo.slice(0, 10), certo + 'x', '']) assert.equal(C.seloConfere(sv, hash0), false, JSON.stringify(sv));
  assert.equal(C.seloConfere(certo, hash0), true, 'contraste');
  await p.user.update({ where: { id: 'u2' }, data: { passwordHash: await C.hashPassword('outra-senha-9') } });
  assert.equal(await me(await jwtCru({ email: 'u1@x.test', sv: C.seloDaSenha((await p.user.findUnique({ where: { id: 'u2' } })).passwordHash) }, agora)), 401);
});
test('assinar sem selo lança', async () => {
  await assert.rejects(C.signAccessToken({ sub: 'u1', email: 'u1@x.test' }), /selo/);
});

// ── o auxiliar das sessões ──
test('encerrarSessoesDoPortal: sem o app ou sem o model, apaga zero sem erro', async () => {
  await sessaoCrua(SID('a'), 'u1');
  await p.modelDef.deleteMany({ where: { appId: SUP.id, name: 'portal-suporte-Sessao' } });
  assert.equal(await p.$transaction((tx) => encerrarSessoesDoPortal(tx, 'u1')), 0);
  await p.app.update({ where: { id: SUP.id }, data: { slug: 'outro-slug' } });
  assert.equal(await p.$transaction((tx) => encerrarSessoesDoPortal(tx, 'u1')), 0);
  await p.app.update({ where: { id: SUP.id }, data: { slug: SUP.slug } });
  await p.modelDef.create({ data: { appId: SUP.id, name: 'portal-suporte-Sessao', schema: {} } });
  await p.modelDef.create({ data: { appId: SUP.id, name: 'Sessao', schema: {} } });
  await p.modelRecord.create({ data: { appId: SUP.id, modelName: 'Sessao', data: { id: 'ses_z', user_id: 'u1' } } });
  assert.equal(await p.$transaction((tx) => encerrarSessoesDoPortal(tx, 'u1')), 2, 'os dois nomes do model');
});
