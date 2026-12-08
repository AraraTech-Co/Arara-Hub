// Recuperação de senha por código: núcleo, runtime e handlers reais, em Postgres.
// Exige banco local chamado cad_teste (o teste apaga tabelas). Sem ele, REPROVA.
//   DATABASE_URL=postgresql://...@127.0.0.1:PORTA/cad_teste npx tsx --test scripts/testes/recuperacao-senha-real.test.mjs
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
process.env.JWT_SECRET ||= (await import('node:crypto')).randomBytes(36).toString('base64'); // só deste teste: a API não tem segredo padrão

const alvoDb = new URL(process.env.DATABASE_URL || 'postgresql://ausente/x');
if (!['127.0.0.1', 'localhost'].includes(alvoDb.hostname) || alvoDb.pathname !== '/cad_teste' || [...alvoDb.searchParams.keys()].some((k) => k !== 'schema')) {
  throw new Error('DATABASE_URL tem de ser o banco local cad_teste');
}
const crypto = await import('node:crypto');
const CHAVE = crypto.randomBytes(32).toString('base64'); // só deste teste
process.env.APP_SECRETS_KEY = CHAVE;
const { PrismaClient } = await import('@prisma/client');
const { default: Fastify } = await import('fastify');
const { runtimeRoutes } = await import('../../src/modules/runtime/routes.ts');
const { userRoutes } = await import('../../src/modules/users/routes.ts');
const { PortalSuporteRoutes, loadPortalSuporteRoutes } = await import('../../src/apps/portal-suporte/index.ts');
const { buildHandlerCtx } = await import('../../src/lib/build-handler-ctx.ts');
const { buildModelsApi } = await import('../../src/lib/models.ts');
const { limparCacheDeModels } = await import('../../src/lib/models-cache.ts');
const { loadCanonicalEmailConfig } = await import('../../src/lib/email-aliases.ts');
const { gravarSenha } = await import('../../src/lib/gravar-senha.ts');
const { encryptSecret, derivarChave } = await import('../../src/lib/app-secrets.ts');
const R = await import('../../src/lib/recuperacao-senha.ts');
const C = await import('../../src/lib/crypto.ts');

const p = new PrismaClient();
const f = Fastify();
const A = 'app-ps';
const SLUG = 'portal-suporte';
const APP = { id: A, slug: SLUG };
const TOKEN = 'token-publico-do-teste';
const ANTIGA = 'senha-antiga-1';
const NOVA = 'senha-nova-22';
const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 1, 12);
const hash0 = await C.hashPassword(ANTIGA);
const aliases = loadCanonicalEmailConfig().aliases;
const ID = 'nucleo_senha_u1';
before(async () => {
  f.decorate('prisma', p);
  f.decorateRequest('actor', undefined);
  f.decorateRequest('rawBody', undefined);
  await f.register(userRoutes, { prefix: '/users' });
  await f.register(runtimeRoutes, { prefix: '/r' });
  loadPortalSuporteRoutes();
});
after(async () => { await f.close(); await p.$disconnect(); });
const limpaGatilhos = async () => {
  for (const t of ['users', 'model_records', 'refresh_tokens']) await p.$executeRawUnsafe(`DROP TRIGGER IF EXISTS rs_q ON ${t}`);
};
beforeEach(async () => {
  await limpaGatilhos();
  for (const k of Object.keys(aliases)) delete aliases[k];
  process.env.APP_SECRETS_KEY = CHAVE;
  await p.$executeRawUnsafe('TRUNCATE users, roles, apps CASCADE');
  limparCacheDeModels();
  for (const id of ['u1', 'u2']) await p.user.create({ data: { id, email: id + '@x.test', passwordHash: hash0 } });
  for (const [id, slug] of [[A, SLUG], ['app-x', 'app-x']]) await p.app.create({ data: { id, slug, name: slug, ownerId: 'u2' } });
  await p.appSecret.create({ data: { appId: A, name: 'portal_publico_token', ...encryptSecret(TOKEN) } });
  for (const n of ['Profile', 'SenhaReset', 'Sessao', 'WaConversationEvents']) await p.modelDef.create({ data: { appId: A, name: `${SLUG}-${n}`, schema: {} } });
});
const vale = async (senha, id = 'u1') => C.verifyPassword(senha, (await p.user.findUnique({ where: { id } })).passwordHash);
const linha = async (id = ID) => (await p.modelRecord.findUnique({ where: { id } }))?.data;
const pedir = (t = T0, email = 'u1@x.test', app = APP) => R.pedirCodigo(p, app, { email }, () => t);
const usarCru = (codigo, t = T0, mais = {}, prisma = p) => R.redefinirComCodigo(prisma, APP, { email: 'u1@x.test', codigo, senha: NOVA, ...mais }, () => t);
// Exceção vira valor, para o teste reprovar por asserção; quem espera exceção usa `usarCru`.
const usar = (...a) => usarCru(...a).catch((e) => ({ excecao: String(e) }));
const outro = (codigo, n = 1) => String(100000 + ((Number(codigo) - 100000 + n) % 900000));
const N = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
const perfil = (id, d = {}) => p.modelRecord.create({ data: { appId: A, modelName: `${SLUG}-Profile`, data: { id, email: id + '@x.test', phone: '19999990001', role: 'user', ...d } } });
const sessao = (sid, uid, nome = `${SLUG}-Sessao`, appId = A, d = {}) => p.modelRecord.create({ data: { appId, modelName: nome, data: { id: 'ses_' + sid, user_id: uid, verificador: 'v'.repeat(48), revogada: false, ...d } } });
const REC = { ok: false, motivo: 'codigo' };

test('código certo: troca a senha, uma vez só', async () => {
  const { codigo, userId } = await pedir();
  assert.equal(userId, 'u1');
  assert.match(codigo, /^[1-9][0-9]{5}$/);
  assert.deepEqual(await usar(codigo), { ok: true });
  assert.deepEqual([await vale(NOVA), await vale(ANTIGA, 'u2')], [true, true]);
  const depois = await linha();
  assert.deepEqual(await usar(codigo, T0, { senha: 'terceira-senha' }), REC);
  assert.deepEqual(await linha(), depois, 'código usado não gasta tentativa');
  assert.equal(await vale(NOVA), true);
});
test('código errado, ausente ou malformado recusa; malformado e senha ruim não gastam tentativa', async () => {
  assert.deepEqual(await usar('123456'), REC);
  const { codigo } = await pedir();
  for (const c of ['', '12345', '1234567', 'abcdef', null, undefined, 123456, { a: 1 }, codigo + '\n']) assert.deepEqual(await usar(c), REC, String(c));
  for (const s of ['curta12', '', 'é'.repeat(37), null, 12345678]) assert.deepEqual(await usar(codigo, T0, { senha: s }), { ok: false, motivo: 'senha' }, String(s));
  assert.equal((await linha()).e, 0);
  assert.deepEqual(await usar(outro(codigo)), REC);
  assert.deepEqual([(await linha()).e, await vale(ANTIGA)], [1, true]);
  assert.deepEqual(await usar(codigo, T0, { senha: 'é'.repeat(36) }), { ok: true });
});
test('validade de 10 minutos, no limite exato', async () => {
  const { codigo } = await pedir();
  assert.deepEqual(await usar(codigo, T0 + 10 * MIN), REC);
  assert.equal((await linha()).e, 0);
  assert.deepEqual(await usar(codigo, T0 + 10 * MIN - 1), { ok: true });
});
test('5 tentativas por código, em série: a 5ª certa entra, a 6ª não', async () => {
  const a = await pedir();
  for (let i = 1; i <= 4; i++) await usar(outro(a.codigo, i));
  assert.deepEqual(await usar(a.codigo), { ok: true });
  const b = await pedir();
  for (let i = 1; i <= 5; i++) await usar(outro(b.codigo, i));
  assert.deepEqual(await usar(b.codigo, T0, { senha: 'outra-senha-9' }), REC);
  assert.equal(await vale(NOVA), true);
});
test('50 tentativas erradas em paralelo contam 5 e o certo é recusado', async () => {
  const { codigo } = await pedir();
  await N(50, (i) => usar(outro(codigo, i + 1)));
  assert.equal((await linha()).e, 5);
  assert.deepEqual(await usar(codigo), REC);
  assert.equal(await vale(ANTIGA), true);
});
test('o mesmo código em 10 chamadas paralelas troca uma vez', async () => {
  const { codigo } = await pedir();
  const r = await N(10, (i) => usar(codigo, T0, { senha: 'senha-par-' + i }));
  assert.equal(r.filter((x) => x.ok).length, 1);
  assert.equal(await vale('senha-par-' + r.findIndex((x) => x.ok)), true);
});
test('3 pedidos por hora: 20 em paralelo dão 3 e uma linha', async () => {
  const r = (await N(20, () => pedir())).filter(Boolean);
  assert.equal(r.length, 3);
  assert.equal(await p.modelRecord.count({ where: { modelName: '_nucleo_senha' } }), 1);
});
test('pedidos: janela deslizante de 60 min, no minuto exato', async () => {
  const aceitos = [];
  for (const m of [0, 55, 59, 60 - 1 / MIN, 60, 61, 114, 115, 119, 120]) if (await pedir(T0 + m * MIN)) aceitos.push(m);
  assert.deepEqual(aceitos, [0, 55, 59, 60, 115, 119, 120]);
});
test('tentativas: 15 em quaisquer 24 h, por vários pedidos; pedir não zera; acerto zera', async () => {
  let t = T0, feitas = 0, ultimo;
  for (let k = 0; k < 6; k++) {
    ultimo = await pedir(t);
    for (let i = 1; i <= 5; i++) { const a = (await linha()).h.length; await usar(outro(ultimo.codigo, i), t); feitas += (await linha()).h.length > a ? 1 : 0; }
    t += 25 * MIN;
  }
  assert.equal(feitas, 15);
  assert.equal((await linha()).e, 0);
  ultimo = await pedir(T0 + 24 * 60 * MIN - 1);
  assert.deepEqual(await usar(ultimo.codigo, T0 + 24 * 60 * MIN - 1), REC);
  // Exatamente 24 h depois, as 5 primeiras saem da janela.
  assert.deepEqual(await usar(ultimo.codigo, T0 + 24 * 60 * MIN), { ok: true });
  assert.deepEqual((await linha()).h, []);
});
test('15 por dia também em paralelo', async () => {
  let total = 0, t = T0;
  for (let k = 0; k < 4; k++) { const { codigo } = await pedir(t); await N(20, (i) => usar(outro(codigo, i + 1), t)); total = (await linha()).h.length; t += 25 * MIN; }
  assert.equal(total, 15);
});
test('pedido novo invalida o anterior e dá 5 tentativas novas', async () => {
  const a = await pedir();
  for (let i = 1; i <= 5; i++) await usar(outro(a.codigo, i));
  let b = await pedir();
  if (b.codigo === a.codigo) b = await pedir();
  assert.deepEqual([(await linha()).e, (await linha()).h.length], [0, 5]);
  assert.deepEqual(await usar(a.codigo), REC);
  assert.deepEqual(await usar(b.codigo), { ok: true });
});
test('depois do acerto, um pedido novo funciona', async () => {
  const a = await pedir(); await usar(a.codigo);
  const b = await pedir();
  assert.deepEqual(await usar(b.codigo, T0, { senha: 'quarta-senha' }), { ok: true });
});

// ── conta ──
test('conta desativada não pede nem usa; volta a valer ativa', async () => {
  const { codigo } = await pedir();
  await p.user.update({ where: { id: 'u1' }, data: { status: 'disabled' } });
  assert.deepEqual([await pedir(), await usar(codigo), (await linha()).e], [null, REC, 0]);
  await p.user.update({ where: { id: 'u1' }, data: { status: 'active' } });
  assert.deepEqual(await usar(codigo), { ok: true });
});
test('conta por e-mail: caixa, espaço, inexistente, vazio e alias como no login', async () => {
  for (const e of ['nao@x.test', '', '  ', null, 7, {}, 'u_@x.test', '%']) assert.equal(await pedir(T0, e), null, String(e));
  assert.equal((await pedir(T0, '  U1@X.test '))?.userId, 'u1');
  aliases['apelido@x.test'] = 'u1@x.test';
  aliases['u2@x.test'] = 'sumiu@x.test';
  assert.equal((await pedir(T0, 'Apelido@x.test'))?.userId, 'u1');
  for (const e of ['u2@x.test', ' u2@x.test ', 'U2@X.test']) assert.equal((await pedir(T0, e))?.userId, 'u2', 'sem a conta do alias, vale o e-mail digitado: ' + e);
  const { codigo } = await pedir();
  assert.deepEqual(await usar(codigo, T0, { email: 'apelido@x.test' }), { ok: true });
});
test('código de uma conta não serve em outra', async () => {
  const a = await pedir();
  await pedir(T0, 'u2@x.test');
  assert.deepEqual(await usar(a.codigo, T0, { email: 'u2@x.test' }), REC);
  assert.deepEqual([await vale(ANTIGA), await vale(ANTIGA, 'u2')], [true, true]);
});

for (const c of ['\u0000', '\u0007', '\u007f', '\ud800']) {
  test('e-mail com caractere inválido é conta inexistente: ' + JSON.stringify(c), async () => {
    await perfil('u1');
    const email = `u1${c}@x.test`;
    assert.equal(await pedir(T0, email).catch((e) => 'exceção ' + e.name), null);
    assert.deepEqual(await usar('123456', T0, { email }), REC);
    const { r, envios } = await solicitar(email);
    assert.deepEqual([r, envios], [GENERICA, []]);
    const a = await inject('redefinir', { email, codigo: '123456', senha: NOVA });
    assert.deepEqual([a.statusCode, a.json()], [400, { error: 'Código inválido ou expirado. Peça um novo.' }]);
    const b = await inject('solicitar', { email });
    assert.deepEqual([b.statusCode, b.json()], [200, GENERICA.body]);
  });
}

// ── código guardado ──
test('HMAC: conta e pedido entram na conta; nada em texto puro', async () => {
  const a = await pedir();
  const l = await linha();
  assert.doesNotMatch(JSON.stringify(l), new RegExp(a.codigo));
  assert.match(l.c, /^[0-9a-f]{64}$/);
  const com = (chave, u, n) => crypto.createHmac('sha256', chave).update(JSON.stringify([u, n, a.codigo])).digest('hex');
  const chave = derivarChave('arara/senha-codigo/v1');
  assert.equal(l.c, com(chave, 'u1', l.n));
  assert.notEqual(l.c, com(Buffer.from(CHAVE, 'base64'), 'u1', l.n));
  // O mesmo HMAC sob outro pedido, e na linha de outra conta, não vale.
  await p.modelRecord.update({ where: { id: ID }, data: { data: { ...l, n: 'f'.repeat(32) } } });
  assert.deepEqual(await usar(a.codigo), REC);
  await pedir(T0, 'u2@x.test');
  await p.modelRecord.update({ where: { id: 'nucleo_senha_u2' }, data: { data: l } });
  assert.deepEqual(await usar(a.codigo, T0, { email: 'u2@x.test' }), REC);
  await p.modelRecord.update({ where: { id: ID }, data: { data: l } });
  assert.deepEqual(await usar(a.codigo), { ok: true });
});
test('rótulos diferentes dão chaves diferentes; chave mestra ausente é exceção', async () => {
  assert.notDeepEqual(derivarChave('a'), derivarChave('b'));
  assert.equal(derivarChave('a').length, 32);
  const { codigo } = await pedir();
  delete process.env.APP_SECRETS_KEY;
  await assert.rejects(pedir());
  await assert.rejects(usarCru(codigo));
  process.env.APP_SECRETS_KEY = CHAVE;
  assert.equal(await vale(ANTIGA), true);
});
test('cada pedido sorteia código e identificador novos', async () => {
  const cs = new Set(), ns = new Set();
  for (let i = 0; i < 12; i++) { cs.add((await pedir(T0 + i * 21 * MIN)).codigo); ns.add((await linha()).n); }
  assert.ok(cs.size > 8);
  assert.equal(ns.size, 12);
});
test('colunas preenchidas em UTC; linha de outro model ou app não é usada', async () => {
  await pedir();
  const l = await p.modelRecord.findUnique({ where: { id: ID } });
  assert.deepEqual([l.appId, l.modelName], [A, '_nucleo_senha']);
  for (const d of [l.createdAt, l.updatedAt]) assert.ok(Math.abs(d.getTime() - Date.now()) < 60_000);
  for (const troca of [{ modelName: `${SLUG}-Profile` }, { appId: 'app-x', modelName: '_nucleo_senha' }]) {
    await p.modelRecord.update({ where: { id: ID }, data: { appId: A, modelName: '_nucleo_senha' } });
    await p.modelRecord.update({ where: { id: ID }, data: troca });
    const antes = await linha();
    assert.equal(await pedir(T0 + 61 * MIN), null);
    assert.deepEqual(await usar('123456'), REC);
    assert.deepEqual(await linha(), antes);
  }
});

// ── a transação ──
/** Um Prisma que chama `fn` depois da reserva (ao abrir a transação). */
const aoAbrirTx = (fn) => new Proxy(p, { get(t, k) {
  if (k === '$transaction') return async (...a) => { await fn(...a); return t.$transaction(...a); };
  const v = t[k];
  return typeof v === 'function' ? v.bind(t) : v;
} });
test('pedido novo entre a reserva e a gravação: recusa; contraste sem ele', async () => {
  const { codigo } = await pedir();
  assert.deepEqual(await usar(codigo, T0, {}, aoAbrirTx(() => pedir())), REC);
  assert.equal(await vale(ANTIGA), true);
  const b = await pedir();
  assert.deepEqual(await usar(b.codigo, T0, {}, aoAbrirTx(() => {})), { ok: true });
});
test('conta desativada entre a reserva e a gravação: recusa sem consumir', async () => {
  const { codigo } = await pedir();
  assert.deepEqual(await usar(codigo, T0, {}, aoAbrirTx(() => p.user.update({ where: { id: 'u1' }, data: { status: 'disabled' } }))), REC);
  assert.deepEqual([await vale(ANTIGA), (await linha()).u], [true, false]);
});
test('conta sendo desativada em outra transação: espera, vê o estado novo e recusa', async () => {
  const { codigo } = await pedir();
  let travou, r;
  const travada = new Promise((x) => { travou = x; });
  await Promise.all([
    p.$transaction(async (tx) => { await tx.user.update({ where: { id: 'u1' }, data: { status: 'disabled' } }); travou(); await new Promise((x) => setTimeout(x, 1500)); }, { timeout: 9000 }),
    travada.then(async () => { r = await usar(codigo); }),
  ]);
  assert.deepEqual(r, REC);
  assert.equal(await vale(ANTIGA), true);
});
test('conta apagada entre a reserva e a gravação: recusa', async () => {
  const { codigo } = await pedir();
  assert.deepEqual(await usar(codigo, T0, {}, aoAbrirTx(() => p.user.delete({ where: { id: 'u1' } }))), REC);
});
test('o hash é feito fora da transação, e a transação tem os limites declarados', async () => {
  const { codigo } = await pedir();
  let opcoes;
  await usar(codigo, T0, {}, aoAbrirTx((_, o) => { opcoes = o; }));
  assert.deepEqual(opcoes, { maxWait: 5000, timeout: 10000 });
  for (const arq of ['recuperacao-senha', 'change-password', 'build-handler-ctx', '../modules/users/routes']) {
    const s = fs.readFileSync(new URL(`../../src/lib/${arq}.ts`, import.meta.url), 'utf8');
    const i = s.indexOf('$transaction(');
    assert.ok(i > 0 && s.lastIndexOf('hashPassword(') < i && s.indexOf('hashPassword(') > 0, arq);
  }
});
const gatilho = (tabela, quando, cond = '') => p.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION rs_q() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'segredo-interno'; END $$ LANGUAGE plpgsql`)
  .then(() => p.$executeRawUnsafe(`CREATE TRIGGER rs_q BEFORE ${quando} ON ${tabela} FOR EACH ROW ${cond} EXECUTE FUNCTION rs_q()`));
for (const [nome, tabela, quando, cond] of [
  ['consumir o código', 'model_records', 'UPDATE', `WHEN (NEW.data->>'u' = 'true')`],
  ['gravar a senha', 'users', 'UPDATE', ''],
  ['encerrar os refresh', 'refresh_tokens', 'UPDATE', ''],
  ['apagar as sessões', 'model_records', 'DELETE', ''],
]) {
  test(`falha ao ${nome}: nada gravado, e o código continua valendo`, async () => {
    await C.issueRefreshToken(p, 'u1');
    await sessao('a', 'u1');
    const { codigo } = await pedir();
    await gatilho(tabela, quando, cond);
    await assert.rejects(usarCru(codigo));
    await limpaGatilhos();
    assert.deepEqual([await vale(ANTIGA), (await linha()).u, (await linha()).e, (await linha()).h.length], [true, false, 1, 1]);
    assert.equal(await p.refreshToken.count({ where: { revokedAt: null } }), 1);
    assert.equal(await p.modelRecord.count({ where: { modelName: `${SLUG}-Sessao` } }), 1);
    assert.deepEqual(await usar(codigo), { ok: true });
    assert.equal(await p.refreshToken.count({ where: { revokedAt: null } }), 0);
    assert.equal(await p.modelRecord.count({ where: { modelName: `${SLUG}-Sessao` } }), 0);
  });
}
test('resultado do commit desconhecido é exceção, nunca sucesso', async () => {
  const { codigo } = await pedir();
  const px = new Proxy(p, { get(t, k) { if (k === '$transaction') return async (...a) => { await t.$transaction(...a); throw new Error('conexão perdida'); }; const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } });
  await assert.rejects(usarCru(codigo, T0, {}, px), /conexão perdida/);
  assert.equal(await vale(NOVA), true);
});
test('a conta travada segura a emissão de refresh até o fim da transação', async () => {
  const ordem = [];
  const { codigo } = await pedir();
  let travou;
  const travada = new Promise((r) => { travou = r; });
  const px = new Proxy(p, { get(t, k) { if (k === '$transaction') return (fn, o) => t.$transaction(async (tx) => { const r = await fn(tx); travou(); await new Promise((x) => setTimeout(x, 500)); ordem.push('fim'); return r; }, o); const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } });
  await Promise.all([usar(codigo, T0, {}, px), travada.then(() => C.issueRefreshToken(p, 'u1')).then(() => ordem.push('refresh'))]);
  assert.deepEqual(ordem, ['fim', 'refresh']);
});

// ── o que a troca encerra ──
test('encerra os refresh da conta e só dela', async () => {
  const a = await C.issueRefreshToken(p, 'u1'), b = await C.issueRefreshToken(p, 'u2');
  const { codigo } = await pedir();
  await usar(codigo);
  assert.equal(await C.rotateRefreshToken(p, a), null);
  assert.ok(await C.rotateRefreshToken(p, b));
});
test('apaga as 600 sessões da conta e mantém as dos outros, inclusive em outro app', async () => {
  await p.modelRecord.createMany({ data: Array.from({ length: 600 }, (_, i) => ({ appId: A, modelName: `${SLUG}-Sessao`, data: { id: 'ses_' + i, user_id: 'u1' } })) });
  await sessao('b', 'u2');
  await sessao('c', 'u1', `${SLUG}-Profile`);
  await sessao('d', 'u1', `${SLUG}-Sessao`, 'app-x');
  const { codigo } = await pedir();
  await usar(codigo);
  const resto = (await p.modelRecord.findMany({ where: { modelName: { in: [`${SLUG}-Sessao`, `${SLUG}-Profile`] } } })).map((r) => r.data.id).sort();
  assert.deepEqual(resto, ['ses_b', 'ses_c', 'ses_d']);
});
for (const [nome, defs] of [['curto', ['Sessao']], ['completo', [`${SLUG}-Sessao`]], ['os dois', ['Sessao', `${SLUG}-Sessao`]]]) {
  test(`model de sessão com nome ${nome}`, async () => {
    await p.modelDef.deleteMany({ where: { name: `${SLUG}-Sessao` } });
    for (const n of defs) { await p.modelDef.create({ data: { appId: A, name: n, schema: {} } }); await sessao('x' + n, 'u1', n); await sessao('y' + n, 'u2', n); }
    const { codigo } = await pedir();
    assert.deepEqual(await usar(codigo), { ok: true });
    assert.deepEqual((await p.modelRecord.findMany({ where: { modelName: { in: defs } } })).map((r) => r.data.user_id), defs.map(() => 'u2'));
  });
}
test('sem model de sessão no app: grava a senha e apaga zero; a Sessao de outro app fica', async () => {
  await p.modelDef.deleteMany({ where: { name: `${SLUG}-Sessao` } });
  await p.modelDef.create({ data: { appId: 'app-x', name: 'Sessao', schema: {} } });
  await sessao('b'.repeat(16), 'u1', 'Sessao', 'app-x');
  const { codigo } = await pedir();
  assert.deepEqual(await usarCru(codigo), { ok: true });
  assert.equal((await linha()).u, true);
  assert.equal(await p.modelRecord.count({ where: { appId: 'app-x', modelName: 'Sessao' } }), 1);
});
for (const troca of [false, true]) {
  test(`validação de sessão em curso ${troca ? 'durante' : 'sem'} a troca: a sessão ${troca ? 'termina' : 'continua'}`, async () => {
    const sid = 'a'.repeat(16);
    await sessao(sid, 'u1', undefined, A, { ultimo_uso: new Date(Date.now() - 2 * 36e5).toISOString(), expira_em: new Date(Date.now() + 864e5).toISOString() });
    let chegou, abre;
    const espera = new Promise((r) => { chegou = r; }), porta = new Promise((r) => { abre = r; });
    const px = p.$extends({ query: { modelRecord: { async update({ args, query }) { chegou(); await porta; return query(args); } } } });
    const rota = PortalSuporteRoutes.find((x) => x.method === 'POST' && x.path === '/auth/sessao/validar');
    const chamar = async (models) => { const c = await ctxDe({ headers: { 'x-portal-sessao': `${sid}.${'v'.repeat(48)}` }, models }); const r = await rota.handler(c); return r.status; };
    const emCurso = chamar(await buildModelsApi(px, A, SLUG));
    await espera;
    if (troca) { const { codigo } = await pedir(); assert.deepEqual(await usar(codigo), { ok: true }); }
    abre();
    assert.equal(await emCurso, 200);
    assert.equal(await chamar(await buildModelsApi(p, A, SLUG)), troca ? 401 : 200);
  });
}

// ── gravação única ──
const pendente = async () => { const r = await pedir(); return r.codigo; };
test('toda gravação de senha invalida o código pendente', async () => {
  // setPassword só grava a pedido de uma pessoa (podeAgirSobre): aqui, a própria conta.
  const ctx = await ctxDe({ user: { id: 'u1' } });
  // O JWT é emitido na hora: cada gravação de senha invalida os anteriores (selo da senha).
  const jwtAtual = async () => ({ authorization: 'Bearer ' + (await C.signAccessToken({ sub: 'u1', email: 'u1@x.test', sv: C.seloDaSenha((await p.user.findUnique({ where: { id: 'u1' } })).passwordHash) })) });
  const casos = [
    ['setPassword', async () => { await ctx.users.setPassword('u1', 'por-set-1234'); return 'por-set-1234'; }],
    ['rota', async () => { assert.equal((await f.inject({ method: 'POST', url: '/users/u1/password', headers: await jwtAtual(), payload: { password: 'por-rota-123' } })).statusCode, 200); return 'por-rota-123'; }],
    ['changeOwn', async () => { assert.equal((await ctx.users.changeOwnPassword({ userId: 'u1', current: 'por-rota-123', next: 'por-own-1234' })).ok, true); return 'por-own-1234'; }],
  ];
  for (const [nome, fn] of casos) {
    const codigo = await pendente();
    const senha = await fn();
    assert.deepEqual([(await linha()).u, await usar(codigo), await vale(senha)], [true, REC, true], nome);
  }
});
test('gravação única: sem pedido pendente grava; outra conta não é tocada; código da outra continua', async () => {
  const b = await pedir(T0, 'u2@x.test');
  await (await ctxDe({ user: { id: 'u1' } })).users.setPassword('u1', 'por-set-1234');
  assert.deepEqual([await vale('por-set-1234'), await vale(ANTIGA, 'u2'), (await linha('nucleo_senha_u2')).u], [true, true, false]);
  assert.deepEqual(await usar(b.codigo, T0, { email: 'u2@x.test' }), { ok: true });
});
test('gravação única: conta ausente ou não gravada lança, e desfaz com a transação', async () => {
  await assert.rejects(p.$transaction((tx) => gravarSenha(tx, 'nao-existe', 'h')), /não encontrada/);
  const fake = { $queryRaw: async () => [{ id: 'u1' }], user: { updateMany: async () => ({ count: 0 }) }, $executeRaw: async () => { throw new Error('não devia chegar'); } };
  await assert.rejects(gravarSenha(fake, 'u1', 'h'), /não foi gravada/);
  const { codigo } = await pedir();
  await assert.rejects(p.$transaction(async (tx) => { await gravarSenha(tx, 'u1', 'h'); throw new Error('volta'); }), /volta/);
  assert.deepEqual([await vale(ANTIGA), (await linha()).u], [true, false]);
  assert.deepEqual(await usar(codigo), { ok: true });
});
test('gravação única: a conta travada segura a emissão de refresh', async () => {
  const ordem = [];
  let travou;
  const travada = new Promise((r) => { travou = r; });
  await Promise.all([
    p.$transaction(async (tx) => { await gravarSenha(tx, 'u1', 'h'); travou(); await new Promise((x) => setTimeout(x, 500)); ordem.push('fim'); }, { timeout: 9000 }),
    travada.then(() => C.issueRefreshToken(p, 'u1')).then(() => ordem.push('refresh')),
  ]);
  assert.deepEqual(ordem, ['fim', 'refresh']);
});
test('erros de setPassword com o texto de sempre', async () => {
  const { users } = await ctxDe({ user: { id: 'u1' } });
  await assert.rejects(users.setPassword('', 'senha-valida'), { message: 'users.setPassword: userId required' });
  await assert.rejects(users.setPassword('u1', 'curta'), { message: 'users.setPassword: password must have at least 8 characters' });
  await assert.rejects(users.setPassword('nao', 'senha-valida'), { message: 'users.setPassword: user not found' });
  assert.deepEqual(await users.setPassword(' u1 ', 'senha-valida'), { success: true });
});

// ── handlers e runtime ──
async function ctxDe({ body = {}, headers = {}, slug = SLUG, models, user = null, prisma = p }) {
  return buildHandlerCtx({ method: 'POST', params: {}, query: {}, body, rawBody: null, headers, user, app: { id: slug === SLUG ? A : 'app-x', slug, name: slug }, models: models ?? (await buildModelsApi(p, A, SLUG)), prisma });
}
const rota = (x) => PortalSuporteRoutes.find((r) => r.method === 'POST' && r.path === '/auth/senha/' + x);
async function solicitar(email, mexe = () => {}) {
  const envios = [];
  const ctx = await ctxDe({ body: { email } });
  ctx.secrets = { get: async () => 'tok' };
  ctx.fetch = async (url, o) => { envios.push(JSON.parse(o.body)); return { status: 200, body: '{}' }; };
  mexe(ctx);
  const r = await rota('solicitar').handler(ctx);
  return { r: { status: r.status, body: r.body }, envios };
}
const GENERICA = { status: 200, body: { success: true, data: { mensagem: 'Se este e-mail tiver cadastro com WhatsApp, o código foi enviado.' } } };
const eventos = async () => (await p.modelRecord.findMany({ where: { modelName: `${SLUG}-WaConversationEvents` } })).map((x) => x.data);
const inject = (x, payload, token = TOKEN) => f.inject({ method: 'POST', url: `/r/${SLUG}/auth/senha/${x}?token=${token}`, payload });

test('ponta a ponta: pede, recebe no telefone do perfil, troca pelo runtime', async () => {
  await perfil('u1');
  const { r, envios } = await solicitar(' U1@x.test');
  assert.deepEqual(r, GENERICA);
  assert.equal(envios.length, 1);
  assert.equal(envios[0].number, '5519999990001');
  const codigo = envios[0].message.match(/\b(\d{6})\b/)[1];
  const x = await inject('redefinir', { email: 'U1@x.test ', codigo: codigo.slice(0, 3) + ' ' + codigo.slice(3), senha: NOVA });
  assert.deepEqual([x.statusCode, x.json()], [200, { success: true, data: { mensagem: 'Senha redefinida. Entre com a nova senha.' } }]);
  assert.equal(await vale(NOVA), true);
  assert.equal((await inject('redefinir', { email: 'u1@x.test', codigo, senha: NOVA })).statusCode, 400);
});
test('com 520 perfis mais novos a pessoa ainda é achada', async () => {
  await perfil('u1');
  await p.modelRecord.createMany({ data: Array.from({ length: 520 }, (_, i) => ({ appId: A, modelName: `${SLUG}-Profile`, data: { id: 'z' + i, email: `z${i}@x.test` }, createdAt: new Date(Date.now() + 1000 + i) })) });
  const { envios } = await solicitar('u1@x.test');
  assert.equal(envios.length, 1);
});
test('o e-mail do perfil não escolhe a conta', async () => {
  await perfil('u1');
  await perfil('u2', { email: 'u1@x.test', phone: '19888880002' });
  const { envios } = await solicitar('u1@x.test');
  assert.deepEqual(envios.map((e) => e.number), ['5519999990001']);
  assert.ok(await linha());
  assert.equal(await linha('nucleo_senha_u2'), undefined);
});
for (const [nome, prep, email, mexe] of [
  ['sem perfil', async () => {}, 'u1@x.test'],
  ['mais de um perfil', async () => { await perfil('u1'); await perfil('u1'); }, 'u1@x.test'],
  ['perfil sem telefone', async () => { await perfil('u1', { phone: null }); }, 'u1@x.test'],
  ['telefone curto', async () => { await perfil('u1', { phone: '99999' }); }, 'u1@x.test'],
  ['leitura do perfil falha', async () => { await perfil('u1'); }, 'u1@x.test', (c) => { c.models = { ...c.models, Profile: { ...c.models.Profile, findMany: async () => { throw new Error('x'); } } }; }],
  ['pedirCodigo falha', async () => { await perfil('u1'); }, 'u1@x.test', (c) => { c.users = { ...c.users, pedirCodigo: async () => { throw new Error('x'); } }; }],
  ['sem o recurso no runtime', async () => { await perfil('u1'); }, 'u1@x.test', (c) => { c.users = {}; }],
  ['sem o model de perfil', async () => { await perfil('u1'); }, 'u1@x.test', (c) => { c.models = {}; }],
  ['conta inexistente', async () => {}, 'nao@x.test'],
  ['conta desativada', async () => { await perfil('u1'); await p.user.update({ where: { id: 'u1' }, data: { status: 'disabled' } }); }, 'u1@x.test'],
  ['teto de pedidos', async () => { await perfil('u1'); for (let i = 0; i < 3; i++) await pedir(Date.now()); }, 'u1@x.test'],
  ['sem e-mail', async () => {}, ''],
]) {
  test(`solicitar, ${nome}: resposta idêntica e nada enviado`, async () => {
    await prep();
    const { r, envios } = await solicitar(email, mexe);
    assert.deepEqual(r, GENERICA);
    assert.deepEqual(envios, []);
    if (nome === 'sem o model de perfil' || nome === 'sem e-mail') assert.equal(await linha(), undefined, 'nem gasta um pedido');
  });
}
test('solicitar pelo runtime responde igual com e sem conta', async () => {
  await perfil('u1');
  const a = await inject('solicitar', { email: 'u1@x.test' }), b = await inject('solicitar', { email: 'nao@x.test' });
  assert.deepEqual([a.statusCode, a.body], [b.statusCode, b.body]);
  assert.deepEqual([a.statusCode, a.json()], [200, GENERICA.body]);
});
test('token público errado ou ausente não chega aos handlers', async () => {
  for (const x of ['solicitar', 'redefinir']) for (const t of ['', 'errado']) assert.equal((await inject(x, { email: 'u1@x.test' }, t)).statusCode, 401);
  assert.equal(await linha(), undefined);
});
test('redefinir pelo runtime: recusas 400 com o texto de sempre', async () => {
  const { codigo } = await pedir(Date.now());
  const b = { email: 'u1@x.test', codigo, senha: NOVA };
  for (const [corpo, texto] of [
    [{ ...b, email: '' }, 'Informe e-mail e o código de 6 dígitos'], [{ ...b, email: '   ' }, 'Informe e-mail e o código de 6 dígitos'], [{ ...b, codigo: '123' }, 'Informe e-mail e o código de 6 dígitos'],
    [{ ...b, senha: 'curta' }, 'A senha precisa ter pelo menos 8 caracteres'], [{ ...b, senha: 'x'.repeat(73) }, 'A senha precisa ter de 8 caracteres a 72 bytes'],
    [{ ...b, codigo: outro(codigo) }, 'Código inválido ou expirado. Peça um novo.'], [{ ...b, email: 'u2@x.test' }, 'Código inválido ou expirado. Peça um novo.'],
    [{ ...b, email: 'nao@x.test' }, 'Código inválido ou expirado. Peça um novo.'],
  ]) {
    const r = await inject('redefinir', corpo);
    assert.deepEqual([r.statusCode, r.json()], [400, { error: texto }]);
  }
  assert.equal(await vale(ANTIGA), true);
  assert.equal((await inject('redefinir', b)).statusCode, 200);
});
test('redefinir com falha responde 502, nunca 503, sem detalhe interno', async () => {
  const { codigo } = await pedir(Date.now());
  await gatilho('users', 'UPDATE');
  const r = await inject('redefinir', { email: 'u1@x.test', codigo, senha: NOVA });
  await limpaGatilhos();
  assert.deepEqual([r.statusCode, r.json()], [502, { error: 'Não foi possível confirmar a troca. Tente entrar com a senha nova; se não entrar, peça outro código.' }]);
  assert.equal(await vale(ANTIGA), true);
  const semRecurso = await rota('redefinir').handler({ ...(await ctxDe({ body: { email: 'u1@x.test', codigo, senha: NOVA } })), users: {} });
  assert.deepEqual([semRecurso.status, semRecurso.body], [502, { error: 'A troca de senha está indisponível. Tente de novo em instantes.' }]);
  for (const r2 of [null, undefined, {}, { ok: 'true' }, { ok: false }]) {
    const x = await rota('redefinir').handler({ ...(await ctxDe({ body: { email: 'u1@x.test', codigo, senha: NOVA } })), users: { redefinirComCodigo: async () => r2 } });
    assert.equal(x.status, 400);
  }
});
test('outro app não usa os métodos; no portal-suporte usa', async () => {
  const x = await ctxDe({ slug: 'app-x' });
  await assert.rejects(x.users.pedirCodigo({ email: 'u1@x.test' }), /não autorizado/);
  await assert.rejects(x.users.redefinirComCodigo({ email: 'u1@x.test', codigo: '123456', senha: NOVA }), /não autorizado/);
  assert.equal(await linha(), undefined);
  assert.ok(await (await ctxDe({})).users.pedirCodigo({ email: 'u1@x.test' }));
});
test('só as rotas 170 e 171 citam os métodos, em todos os apps', () => {
  const apps = new URL('../../src/apps/', import.meta.url);
  const citam = [];
  let literais = 0;
  for (const a of fs.readdirSync(apps)) {
    const arq = new URL(`${a}/routes.generated.ts`, apps);
    if (!fs.existsSync(arq)) continue;
    let marca = '';
    for (const l of fs.readFileSync(arq, 'utf8').split('\n')) {
      if (/^\s*\/\/ \S+ .*\b(GET|POST|PUT|PATCH|DELETE) \//.test(l)) marca = l.trim();
      if (!l.includes('compileController("')) continue;
      literais++;
      const i = l.indexOf('compileController("') + 'compileController('.length;
      const codigo = JSON.parse(l.slice(i, l.lastIndexOf('"') + 1));
      if (/pedirCodigo|redefinirComCodigo|\\u0070edirCodigo/.test(codigo)) citam.push(a + ' ' + marca.replace(/ \(.*/, ''));
      assert.doesNotMatch(codigo, /_nucleo_|nucleo_senha/);
    }
  }
  assert.ok(literais > 600, 'leu ' + literais);
  assert.deepEqual(citam, ['portal-suporte // 170 auth POST /auth/senha/redefinir', 'portal-suporte // 171 auth POST /auth/senha/solicitar']);
});
test('sigilo: nem código, HMAC, identificador ou senha em evento, corpo ou erro', async () => {
  await perfil('u1');
  const vistos = [];
  const saida = [];
  const orig = {};
  for (const k of ['log', 'info', 'warn', 'error', 'debug']) { orig[k] = console[k]; console[k] = (...a) => saida.push(a.map((x) => (x instanceof Error ? x.stack : String(x))).join(' ')); }
  try {
    for (const [status, corpo] of [[200, null], [500, 'eco'], [400, 'eco'], [0, 'lança']]) {
      await p.modelRecord.deleteMany({ where: { id: ID } });
      let msg = '';
      const { r } = await solicitar('u1@x.test', (c) => { c.fetch = async (_, o) => { msg = JSON.parse(o.body).message; if (corpo === 'lança') throw new Error('falhou: ' + msg); return { status, body: corpo ? { message: 'recusada: ' + msg } : '{}' }; }; });
      const codigo = msg.match(/\b(\d{6})\b/)[1];
      const l = await linha();
      vistos.push(codigo, l.c, l.n);
      const evs = JSON.stringify(await eventos());
      for (const s of [codigo, l.c, l.n]) { assert.doesNotMatch(evs, new RegExp(s)); assert.doesNotMatch(JSON.stringify(r), new RegExp(s)); }
      await gatilho('users', 'UPDATE');
      let erro;
      try { await usarCru(codigo, Date.now()); } catch (e) { erro = e; }
      await limpaGatilhos();
      assert.ok(erro);
      for (const s of [codigo, l.c, l.n, NOVA]) assert.ok(!(String(erro.message) + JSON.stringify(erro)).includes(s), 'erro leva dado sensível');
    }
  } finally { Object.assign(console, orig); }
  for (const s of [...vistos, NOVA]) assert.ok(!saida.join('\n').includes(s), 'console leva dado sensível');
  const evs = await eventos();
  assert.equal(evs.length, 4);
  assert.equal(new Set(evs.map((e) => e.id)).size, 4);
  for (const e of evs) assert.match(e.id, /^psr_[0-9a-f-]{36}$/);
});
test('SenhaReset não é lida nem gravada', async () => {
  await perfil('u1');
  await p.modelRecord.create({ data: { appId: A, modelName: `${SLUG}-SenhaReset`, data: { id: 'psr_u1', codigo: '123456', expira_em: new Date(Date.now() + 6e5).toISOString(), tentativas: 0, usado: false } } });
  assert.equal((await inject('redefinir', { email: 'u1@x.test', codigo: '123456', senha: NOVA })).statusCode, 400);
  await solicitar('u1@x.test');
  const l = await p.modelRecord.findMany({ where: { modelName: `${SLUG}-SenhaReset` } });
  assert.deepEqual([l.length, l[0].data.usado, l[0].data.tentativas, await vale(ANTIGA)], [1, false, 0, true]);
});
