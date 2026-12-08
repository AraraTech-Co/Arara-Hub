// Renovação de login (refresh), login e gravação de senha em paralelo, em Postgres real.
// Exige banco local chamado cad_teste (o teste apaga tabelas e muda o fuso do banco). Sem ele, REPROVA.
//   DATABASE_URL=postgresql://...@127.0.0.1:PORTA/cad_teste npx tsx --test --test-isolation=none scripts/testes/renovacao-login-real.test.mjs
//
// O banco roda com o fuso America/Sao_Paulo: as colunas de data são timestamp sem fuso, gravadas
// em UTC, e uma comparação que dependa do fuso da sessão erra por 3 horas.
// Nos testes de paralelo, um gatilho atrasa a gravação de cada refresh novo, para abrir a janela
// entre conferir e gravar; o desencontro de cada rodada muda, para cobrir as duas ordens.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET ||= (await import('node:crypto')).randomBytes(36).toString('base64'); // só deste teste: a API não tem segredo padrão

const alvoDb = new URL(process.env.DATABASE_URL || 'postgresql://ausente/x');
if (!['127.0.0.1', 'localhost'].includes(alvoDb.hostname) || alvoDb.pathname !== '/cad_teste' || [...alvoDb.searchParams.keys()].some((k) => k !== 'schema')) {
  throw new Error('DATABASE_URL tem de ser o banco local cad_teste');
}
const crypto = await import('node:crypto');
process.env.APP_SECRETS_KEY = crypto.randomBytes(32).toString('base64'); // só deste teste
const { PrismaClient } = await import('@prisma/client');
const { default: Fastify } = await import('fastify');
const { authRoutes } = await import('../../src/modules/auth/routes.ts');
const { userRoutes } = await import('../../src/modules/users/routes.ts');
const { buildHandlerCtx } = await import('../../src/lib/build-handler-ctx.ts');
const { limparCacheDeModels } = await import('../../src/lib/models-cache.ts');
const { changeOwnPassword } = await import('../../src/lib/change-password.ts');
const R = await import('../../src/lib/recuperacao-senha.ts');
const C = await import('../../src/lib/crypto.ts');

const FUSO = 'America/Sao_Paulo';
{
  const p0 = new PrismaClient();
  await p0.$executeRawUnsafe(`ALTER DATABASE cad_teste SET timezone TO '${FUSO}'`);
  await p0.$disconnect();
}
const p = new PrismaClient(); // conexões abertas depois da mudança de fuso
const f = Fastify();
const A = 'app-ps';
const APP = { id: A, slug: 'portal-suporte' };
const ANTIGA = 'senha-antiga-1';
const NOVA = 'senha-nova-22';
const hash0 = await C.hashPassword(ANTIGA);
const H = 3600_000;
let admin;

before(async () => {
  f.decorate('prisma', p);
  f.decorateRequest('actor', undefined);
  await f.register(authRoutes, { prefix: '/auth' });
  await f.register(userRoutes, { prefix: '/users' });
});
after(async () => {
  await semAtraso();
  await p.$executeRawUnsafe('ALTER DATABASE cad_teste RESET timezone');
  await f.close();
  await p.$disconnect();
});
const semAtraso = () => p.$executeRawUnsafe('DROP TRIGGER IF EXISTS r8_atraso ON refresh_tokens');
const comAtraso = async (s = 0.3, evento = 'INSERT') => {
  await p.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION r8_atraso() RETURNS trigger AS $$ BEGIN PERFORM pg_sleep(${s}); RETURN NEW; END $$ LANGUAGE plpgsql`);
  await p.$executeRawUnsafe(`CREATE TRIGGER r8_atraso BEFORE ${evento} ON refresh_tokens FOR EACH ROW EXECUTE FUNCTION r8_atraso()`);
};
beforeEach(async () => {
  await semAtraso();
  await p.$executeRawUnsafe('TRUNCATE users, roles, apps CASCADE');
  limparCacheDeModels();
  const papel = await p.role.create({ data: { name: 'admin' } });
  await p.user.create({ data: { id: 'u1', email: 'u1@x.test', passwordHash: hash0 } });
  await p.user.create({ data: { id: 'adm', email: 'adm@x.test', passwordHash: hash0, roles: { create: [{ roleId: papel.id }] } } });
  await p.app.create({ data: { id: A, slug: APP.slug, name: APP.slug, ownerId: 'adm' } });
  await p.modelDef.create({ data: { appId: A, name: `${APP.slug}-Sessao`, schema: {} } });
  admin = { authorization: 'Bearer ' + (await C.signAccessToken({ sub: 'adm', email: 'adm@x.test', sv: C.seloDaSenha((await p.user.findUnique({ where: { id: 'adm' } })).passwordHash) })) };
});

// ── ajudantes ──
const post = async (url, payload, headers = {}) => {
  const r = await f.inject({ method: 'POST', url, payload, headers });
  return { status: r.statusCode, body: r.json() };
};
const login = async (senha = ANTIGA) => { const r = await post('/auth/login', { email: 'u1@x.test', password: senha }); return { status: r.status, rt: r.body.refreshToken }; };
const renovar = async (rt) => { const r = await post('/auth/refresh', { refreshToken: rt }); return { status: r.status, rt: r.body.refreshToken }; };
const emitir = (uid = 'u1') => C.issueRefreshToken(p, uid);
// "Vivo" pelo relógio do Node, com consulta tipada: não depende do fuso da sessão.
const vivos = (uid = 'u1') => p.refreshToken.findMany({ where: { userId: uid, revokedAt: null, expiresAt: { gt: new Date() } }, select: { tokenHash: true } });
const linhas = () => p.refreshToken.count();
const trocar = (manter) => changeOwnPassword(p, { userId: 'u1', current: ANTIGA, next: NOVA, manterRefreshToken: manter });
const recuperar = async () => {
  const { codigo } = await R.pedirCodigo(p, APP, { email: 'u1@x.test' });
  return R.redefinirComCodigo(p, APP, { email: 'u1@x.test', codigo, senha: NOVA });
};
const resetAdmin = async () => (await post('/users/u1/password', { password: NOVA }, admin)).status;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const zerarConta = async () => {
  await semAtraso();
  await p.refreshToken.deleteMany({});
  await p.modelRecord.deleteMany({ where: { modelName: '_nucleo_senha' } });
  await p.user.update({ where: { id: 'u1' }, data: { passwordHash: hash0, status: 'active' } });
};
const RODADAS = 20;
const desencontro = (i) => i * 30; // 0 a 570 ms

test('o banco está no fuso de São Paulo nas conexões do teste', async () => {
  const [{ TimeZone }] = await p.$queryRaw`SHOW TimeZone`;
  assert.equal(TimeZone, FUSO);
});

test('sequencial: renova, renova de novo com o novo; o usado não volta', async () => {
  const l = await login();
  assert.equal(l.status, 200);
  const a = await renovar(l.rt);
  assert.equal(a.status, 200);
  const b = await renovar(a.rt);
  assert.equal(b.status, 200);
  assert.equal((await renovar(l.rt)).status, 401);
  assert.equal((await renovar(a.rt)).status, 401);
  assert.equal((await vivos()).length, 1);
});

test('vencido há 2 h, revogado, desconhecido e conta desativada: 401 e nenhuma linha nova', async () => {
  const venc = C.generateRefreshTokenRaw();
  await p.refreshToken.create({ data: { userId: 'u1', tokenHash: C.hashRefreshToken(venc), expiresAt: new Date(Date.now() - 2 * H) } });
  const revog = C.generateRefreshTokenRaw();
  await p.refreshToken.create({ data: { userId: 'u1', tokenHash: C.hashRefreshToken(revog), expiresAt: new Date(Date.now() + H), revokedAt: new Date() } });
  const antes = await linhas();
  assert.equal((await renovar(venc)).status, 401, 'vencido há 2 h é aceito');
  assert.equal((await renovar(revog)).status, 401, 'revogado é aceito');
  assert.equal((await renovar('rt_nao_existe')).status, 401);
  const ativo = await emitir();
  await p.user.update({ where: { id: 'u1' }, data: { status: 'disabled' } });
  assert.equal((await renovar(ativo)).status, 401, 'conta desativada renova');
  assert.equal(await linhas(), antes + 1, 'nasceu linha numa recusa');
  // contraste: o mesmo token, com a conta ativa, renova
  await p.user.update({ where: { id: 'u1' }, data: { status: 'active' } });
  assert.equal((await renovar(ativo)).status, 200);
});

test('vence daqui a 1 h: renova (contraste do vencido; com o fuso errado ficaria vencido)', async () => {
  const rt = C.generateRefreshTokenRaw();
  await p.refreshToken.create({ data: { userId: 'u1', tokenHash: C.hashRefreshToken(rt), expiresAt: new Date(Date.now() + H) } });
  assert.equal((await renovar(rt)).status, 200);
});

test('o status que vale é o lido sob a trava: conta desativada entre a leitura e a trava', async () => {
  const rt = await emitir();
  const antes = await linhas();
  const r = await C.rotateRefreshToken(p, rt, { depoisDaLeitura: () => p.user.update({ where: { id: 'u1' }, data: { status: 'disabled' } }) });
  assert.equal(r, null, 'renovou conta desativada');
  assert.equal(await linhas(), antes, 'nasceu linha');
  // contraste: o mesmo gancho sem desativar renova
  await p.user.update({ where: { id: 'u1' }, data: { status: 'active' } });
  const r2 = await C.rotateRefreshToken(p, rt, { depoisDaLeitura: async () => {} });
  assert.notEqual(r2, null);
});

test('login: sob a trava, conta desativada ou senha já trocada não ganham refresh', async () => {
  const antes = await linhas();
  await p.user.update({ where: { id: 'u1' }, data: { status: 'disabled' } });
  assert.equal(await C.emitirRefreshDoLogin(p, 'u1', hash0), null, 'conta desativada ganhou refresh');
  await p.user.update({ where: { id: 'u1' }, data: { status: 'active', passwordHash: await C.hashPassword(NOVA) } });
  assert.equal(await C.emitirRefreshDoLogin(p, 'u1', hash0), null, 'senha trocada depois da conferência ganhou refresh');
  assert.equal(await linhas(), antes, 'nasceu linha numa recusa');
  // contraste: hash atual e conta ativa ganham
  const atual = (await p.user.findUnique({ where: { id: 'u1' } })).passwordHash;
  assert.equal(typeof (await C.emitirRefreshDoLogin(p, 'u1', atual)), 'string');
});

test('o mesmo refresh 10× em paralelo: 1 aceito, 9 recusados, 1 linha nova', async () => {
  const rt = await emitir();
  const antes = await linhas();
  // A revogação demora: todas as 10 leem o token antes da primeira gravar.
  await comAtraso(0.2, 'UPDATE');
  const r = await Promise.all(Array.from({ length: 10 }, () => renovar(rt)));
  await semAtraso();
  assert.deepEqual([r.filter((x) => x.status === 200).length, r.filter((x) => x.status === 401).length], [1, 9]);
  assert.equal(await linhas(), antes + 1);
  assert.equal((await vivos()).length, 1);
});

test('redefinição por admin e ctx.users.setPassword encerram a renovação da conta', async () => {
  await emitir(); await emitir(); await emitir('adm');
  assert.equal(await resetAdmin(), 200);
  assert.equal((await vivos()).length, 0, 'admin: sobrou refresh da conta');
  assert.equal((await vivos('adm')).length, 1, 'admin: encerrou refresh de outra conta');
  await emitir();
  const ctx = await buildHandlerCtx({ method: 'POST', params: {}, query: {}, body: {}, rawBody: null, headers: {}, user: { id: 'adm' }, app: { ...APP, name: APP.slug }, models: {}, prisma: p });
  await ctx.users.setPassword('u1', 'terceira-senha-3');
  assert.equal((await vivos()).length, 0, 'setPassword: sobrou refresh');
});

test('troca com manterRefreshToken: só o mantido segue vivo', async () => {
  const meu = await emitir(); await emitir(); await emitir('adm');
  const r = await trocar(meu);
  assert.equal(r.ok, true);
  assert.deepEqual((await vivos()).map((x) => x.tokenHash), [C.hashRefreshToken(meu)]);
  assert.equal((await vivos('adm')).length, 1);
});

// ── paralelo: renovar ∥ gravar senha ──
async function rodadasRenovar(nome, gravar, { manter = false } = {}) {
  const ruins = [];
  for (let i = 0; i < RODADAS; i++) {
    await zerarConta();
    const rt = await emitir();
    const meu = manter ? await emitir() : null;
    await comAtraso();
    const [g] = await Promise.all([gravar(meu), espera(desencontro(i)).then(() => renovar(rt))]);
    await semAtraso();
    assert.ok(g === 200 || g?.ok === true, `${nome}: a gravação falhou na rodada ${i}: ${JSON.stringify(g)}`);
    const v = (await vivos()).map((x) => x.tokenHash);
    const esperado = manter ? [C.hashRefreshToken(meu)] : [];
    if (JSON.stringify(v) !== JSON.stringify(esperado)) ruins.push(i);
  }
  assert.deepEqual(ruins, [], `${nome}: rodadas com refresh vivo além do esperado`);
}
test('renovar ∥ troca sem manter, 20 rodadas: nenhum refresh vivo', () => rodadasRenovar('troca', () => trocar()));
test('renovar ∥ troca com manter, 20 rodadas: só o mantido', () => rodadasRenovar('troca+manter', (m) => trocar(m), { manter: true }));
test('renovar ∥ recuperação, 20 rodadas: nenhum refresh vivo', () => rodadasRenovar('recuperação', () => recuperar()));
test('renovar ∥ redefinição por admin, 20 rodadas: nenhum refresh vivo', () => rodadasRenovar('admin', () => resetAdmin()));

// ── paralelo: login com a senha antiga ∥ gravar senha ──
async function rodadasLogin(nome, gravar) {
  const ruins = [];
  let recusados = 0;
  for (let i = 0; i < RODADAS; i++) {
    await zerarConta();
    await comAtraso();
    const [g, l] = await Promise.all([gravar(), espera(desencontro(i)).then(() => login(ANTIGA))]);
    await semAtraso();
    assert.ok(g?.ok === true, `${nome}: a gravação falhou na rodada ${i}`);
    if (l.status === 401) recusados += 1;
    if ((await vivos()).length !== 0) {
      ruins.push(`${i}:${l.status}`);
      await p.refreshToken.updateMany({ data: { revokedAt: new Date() } }); // só para o contraste abaixo
    }
    // contraste: com a senha nova, o login é aceito e o refresh fica vivo
    const n = await login(NOVA);
    assert.equal(n.status, 200, `${nome}: login com a senha nova recusado na rodada ${i}`);
    assert.equal((await vivos()).length, 1);
  }
  assert.deepEqual(ruins, [], `${nome}: refresh vivo emitido a um login que conferiu a senha antiga`);
  assert.ok(recusados > 0, `${nome}: nenhuma rodada caiu no meio da troca (o login com a senha antiga nunca recebeu 401)`);
}
test('login com a senha antiga ∥ troca, 20 rodadas', () => rodadasLogin('troca', () => trocar()));
test('login com a senha antiga ∥ recuperação, 20 rodadas', () => rodadasLogin('recuperação', () => recuperar()));
