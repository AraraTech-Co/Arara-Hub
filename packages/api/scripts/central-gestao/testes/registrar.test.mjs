// registrar.mjs contra Postgres REAL (schema da API). Exige CG_PG_URL de um banco local descartável.
//   CG_PG_URL=postgresql://...@127.0.0.1:PORTA/cg_teste node --test scripts/central-gestao/testes/registrar*.test.mjs
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, '../registrar.mjs');
const { registrar, validarPessoas } = await import(SCRIPT);
const URL_PG = process.env.CG_PG_URL || '';
// Sem banco a suíte REPROVA; pular exige CG_SEM_PG=1 explícito.
if (!URL_PG && process.env.CG_SEM_PG !== '1') throw new Error('defina CG_PG_URL (banco local descartável) ou CG_SEM_PG=1');
const pula = URL_PG ? false : 'CG_SEM_PG=1';
let db;
if (URL_PG) {
  // O teste dá TRUNCATE: só aceita banco local chamado cg_teste, conferido antes de conectar.
  const alvo = new URL(URL_PG);
  if (!['127.0.0.1', 'localhost'].includes(alvo.hostname) || alvo.pathname !== '/cg_teste' || [...alvo.searchParams.keys()].some((k) => k !== 'schema')) throw new Error('CG_PG_URL tem de ser o banco local cg_teste');
  const { PrismaClient } = await import('@prisma/client');
  db = new PrismaClient({ datasources: { db: { url: URL_PG } } });
  after(() => db.$disconnect());
}
const conta = (id, email, status = 'active', dias = 0) =>
  db.user.create({ data: { id, email, name: id, passwordHash: 'x', status, createdAt: new Date(Date.now() - dias * 864e5) } });
beforeEach(async () => {
  if (!db) return;
  await db.$executeRawUnsafe('TRUNCATE users, apps, app_memberships, model_defs, model_records CASCADE');
  await conta('u-errada', 'joaoXsilva@x.test', 'active', 9);
  await conta('u-dono', 'joao_silva@x.test');
  await conta('u-b', 'B@x.test');
  await conta('cabcdefghcidadao', 'fora@x.test');
});
const dono = (x = {}) => ({ userId: 'u-dono', email: 'joao_silva@x.test', name: 'Dona', role: 'admin', dono: true, ...x });
const b = (x = {}) => ({ userId: 'u-b', email: 'b@x.test', name: 'B', role: 'membro', ...x });
const roda = (lista, aplicar = true) => registrar(db, validarPessoas(lista), aplicar);
const tudo = async () => JSON.stringify([
  await db.app.findMany(), await db.modelDef.findMany({ orderBy: { id: 'asc' } }),
  await db.appMembership.findMany({ orderBy: { id: 'asc' } }), await db.modelRecord.findMany({ orderBy: { id: 'asc' } })]);
const perfil = async (id) => (await db.modelRecord.findFirst({ where: { data: { path: ['id'], equals: id } } }));
const papel = async (id) => (await db.appMembership.findFirst({ where: { userId: id } }))?.role;
async function paraSemGravar(lista, msg) {
  const antes = await tudo();
  await assert.rejects(() => roda(lista), msg);
  assert.equal(await tudo(), antes, 'nada gravado');
}
const t = (nome, f) => test(nome, { skip: pula }, f);

t('simulação não grava', async () => {
  const antes = await tudo();
  const log = await roda([dono(), b()], false);
  assert.equal(await tudo(), antes);
  assert.ok(log.at(-1).startsWith('SIMULAÇÃO'));
});
t('aplicar grava app, 4 models, memberships e perfis só das contas certas', async () => {
  await roda([dono(), b()]);
  assert.deepEqual((await db.app.findMany()).map((a) => [a.slug, a.ownerId]), [['central-gestao', 'u-dono']]);
  assert.equal(await db.modelDef.count(), 4);
  assert.deepEqual([await papel('u-dono'), await papel('u-b'), await papel('u-errada')], ['admin', 'user', undefined]);
  assert.deepEqual((await perfil('u-b')).data, { id: 'u-b', name: 'B', role: 'membro', active: true });
  assert.equal(await perfil('u-errada'), null);
});
t('repetir não muda nada, nem a versão dos models', async () => {
  await roda([dono(), b()]);
  const antes = await tudo();
  await roda([dono(), b()]);
  assert.equal(await tudo(), antes);
});
t('e-mail parecido com curinga não serve para outra conta', () => paraSemGravar([dono({ userId: 'u-errada' })], /mesma conta/));
t('userId de outra pessoa para tudo, mesmo fora do dono', () => paraSemGravar([dono(), b({ userId: 'u-errada' })], /mesma conta/));
t('conta inexistente para tudo', () => paraSemGravar([dono(), b({ userId: 'u-nao' })], /não encontrada/));
t('conta desativada para tudo', async () => {
  await db.user.update({ where: { id: 'u-b' }, data: { status: 'disabled' } });
  await paraSemGravar([dono(), b()], /desativada/);
});
t('app de outro dono para tudo', async () => {
  await db.app.create({ data: { slug: 'central-gestao', name: 'x', ownerId: 'u-b' } });
  await paraSemGravar([dono()], /outro dono/);
});
t('app arquivado para tudo', async () => {
  await db.app.create({ data: { slug: 'central-gestao', name: 'x', ownerId: 'u-dono', status: 'archived' } });
  await paraSemGravar([dono()], /status/);
});
t('perfil inativo só volta com reativar, e mantém campos extras', async () => {
  await roda([dono(), b()]);
  const r = await perfil('u-b');
  await db.modelRecord.update({ where: { id: r.id }, data: { data: { ...r.data, active: false, extra: 1 } } });
  assert.ok((await roda([dono(), b()])).some((l) => l.includes('MANTIDO inativo')));
  assert.equal((await perfil('u-b')).data.active, false);
  await roda([dono(), b({ reativar: true })]);
  assert.deepEqual((await perfil('u-b')).data, { id: 'u-b', name: 'B', role: 'membro', active: true, extra: 1 });
});
t('papel existente só muda com trocarPapel', async () => {
  await roda([dono(), b({ role: 'admin' })]);
  await roda([dono(), b()]);
  assert.deepEqual([await papel('u-b'), (await perfil('u-b')).data.role], ['admin', 'admin']);
  await roda([dono(), b({ trocarPapel: true })]);
  assert.deepEqual([await papel('u-b'), (await perfil('u-b')).data.role], ['user', 'membro']);
});
t('quem tem acesso fora da lista aparece, sem id inteiro, e não é removido', async () => {
  const fora = 'cabcdefghcidadao';
  await roda([dono(), { userId: fora, email: 'fora@x.test', name: 'F', role: 'membro' }]);
  const confere = async () => {
    const antes = await tudo();
    const log = await roda([dono()]);
    assert.deepEqual(log.filter((l) => /fora da lista/i.test(l)), ['fora da lista com acesso: 1', 'FORA DA LISTA: conta …adao']);
    assert.doesNotMatch(log.join(), /cabcdefgh|fora@/);
    assert.equal(await tudo(), antes);
  };
  await confere();
  const appId = (await db.app.findFirst()).id;
  await db.appMembership.deleteMany({ where: { userId: fora } });
  await confere(); // só perfil ativo
  await db.modelRecord.deleteMany({ where: { data: { path: ['id'], equals: fora } } });
  await db.appMembership.create({ data: { userId: fora, appId, role: 'user' } });
  await confere(); // só membership
});
for (const [certo, errado] of [['a_b@x.test', 'aXb@x.test'], ['a%b@x.test', 'aZZb@x.test'], ['a\\_b@x.test', 'a_b@x.test']]) {
  for (const ehDono of [true, false]) {
    t(`e-mail ${certo} não alcança ${errado} (${ehDono ? 'dono' : 'membro'})`, async () => {
      await conta('u-e', errado, 'active', 9);
      await conta('u-c', certo);
      const lista = (id) => ehDono ? [dono({ userId: id, email: certo })] : [dono(), b({ userId: id, email: certo })];
      await paraSemGravar(lista('u-e'), /mesma conta/);
      await roda(lista('u-c'));
      assert.deepEqual([await papel('u-e'), await perfil('u-e')], [undefined, null]);
      assert.equal(await papel('u-c'), ehDono ? 'admin' : 'user');
    });
  }
}
t('caixa diferente é a mesma conta', async () => {
  await roda([dono({ email: 'JOAO_Silva@X.test' }), b()]);
  assert.equal(await papel('u-dono'), 'admin');
});
t('schema mudado atualiza e sobe a versão', async () => {
  await roda([dono()]);
  const d = await db.modelDef.findFirst({ where: { name: 'central-gestao-Cartao' } });
  await db.modelDef.update({ where: { id: d.id }, data: { schema: { type: 'object' } } });
  await roda([dono()]);
  const n = await db.modelDef.findUnique({ where: { id: d.id } });
  assert.equal(n.version, 2);
  assert.ok(n.schema.properties.titulo);
});
t('falha no meio desfaz tudo', async () => {
  await db.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION cg_falha() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'x'; END $$ LANGUAGE plpgsql`);
  await db.$executeRawUnsafe('CREATE TRIGGER cg_falha BEFORE INSERT ON model_records FOR EACH ROW EXECUTE FUNCTION cg_falha()');
  try {
    await paraSemGravar([dono(), b()], /./);
  } finally {
    await db.$executeRawUnsafe('DROP TRIGGER cg_falha ON model_records');
  }
});
t('execuções simultâneas não duplicam perfil', async () => {
  const r = await Promise.allSettled(Array.from({ length: 6 }, () => roda([dono(), b()])));
  assert.deepEqual(r.map((x) => x.status), Array(6).fill('fulfilled'));
  assert.deepEqual([await db.modelRecord.count(), await db.appMembership.count(), await db.modelDef.count()], [2, 2, 4]);
});
t('donos diferentes ao mesmo tempo, app ainda inexistente: um grava, o outro para', async () => {
  const listas = [[dono()], [b({ role: 'admin', dono: true })]];
  let solta;
  const segura = new Promise((r) => { solta = r; });
  let presa;
  const temTrava = new Promise((r) => { presa = r; });
  const outra = db.$transaction(async (x) => { await x.$executeRawUnsafe('SELECT pg_advisory_xact_lock(7420261130)'); presa(); await segura; }, { timeout: 20000 });
  await temTrava;
  const ps = listas.map((l) => roda(l));
  const juntos = Promise.allSettled(ps);
  const cedo = await Promise.race([juntos.then(() => 'acabou'), new Promise((r) => setTimeout(() => r('esperando'), 1000))]);
  solta();
  await outra;
  const r = await juntos;
  assert.equal(cedo, 'esperando', 'espera a trava');
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  assert.match(r.find((x) => x.status === 'rejected').reason.message, /outro dono/);
  assert.equal(await db.modelRecord.count(), 1);
});
t('mais de um Profile para a pessoa para tudo', async () => {
  await roda([dono()]);
  const r = await perfil('u-dono');
  await db.modelRecord.create({ data: { appId: r.appId, modelName: r.modelName, data: r.data } });
  await paraSemGravar([dono()], /mais de um Profile/);
});
const cli = (entrada, ...args) => spawnSync(process.execPath, [SCRIPT, '--pessoas', '-', ...args], { input: entrada, encoding: 'utf8', env: { ...process.env, DATABASE_URL: URL_PG } });
t('linha de comando: lista por stdin, sem dado pessoal na saída', async () => {
  const antes = await tudo();
  const s = cli(JSON.stringify([dono(), b()]));
  assert.equal(s.status, 0, s.stderr);
  assert.equal(await tudo(), antes);
  const a = cli(JSON.stringify([dono(), b()]), '--aplicar');
  assert.equal(a.status, 0, a.stderr);
  assert.equal(await db.modelRecord.count(), 2);
  assert.doesNotMatch(s.stdout + a.stdout + a.stderr, /@x\.test|u-dono|u-b|Dona/);
});
t('linha de comando: recusa sai com 1, sem dado pessoal e sem gravar', async () => {
  const antes = await tudo();
  for (const [e, ...args] of [
    [JSON.stringify([dono({ userId: 'u-errada' })]), '--aplicar'],
    ['[{"email":"segredo@x.test"', '--aplicar'],
    ['', '--aplicar'],
    [JSON.stringify([dono()]), '--aplicar', '--outra'],
  ]) {
    const r = cli(e, ...args);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /PARADO, nada gravado/);
    assert.doesNotMatch(r.stdout + r.stderr, /@x\.test|segredo/);
  }
  assert.equal(await tudo(), antes);
});
for (const ativo of [true, false]) {
  t(`membership removida não volta sem reativar (Profile ${ativo ? 'ativo' : 'inativo'})`, async () => {
    await roda([dono(), b()]);
    await db.appMembership.deleteMany({ where: { userId: 'u-b' } });
    const r = await perfil('u-b');
    await db.modelRecord.update({ where: { id: r.id }, data: { data: { ...r.data, active: ativo } } });
    const antes = await tudo();
    assert.ok((await roda([dono(), b()])).some((l) => l.includes('MANTIDA removida')));
    assert.equal(await tudo(), antes);
    await roda([dono(), b({ reativar: true })]);
    assert.deepEqual([await papel('u-b'), (await perfil('u-b')).data.active], ['user', true]);
  });
}
t('simulação sobre banco povoado e divergente não grava nada', async () => {
  await roda([dono(), b()]);
  const r = await perfil('u-b');
  await db.modelRecord.update({ where: { id: r.id }, data: { data: { ...r.data, active: false, name: 'Velho', role: 'admin' } } });
  await db.appMembership.updateMany({ where: { userId: 'u-b' }, data: { role: 'admin' } });
  const d = await db.modelDef.findFirst({ where: { name: 'central-gestao-Cartao' } });
  await db.modelDef.update({ where: { id: d.id }, data: { schema: {} } });
  await db.modelDef.deleteMany({ where: { name: 'central-gestao-CartaoEvento' } });
  await db.appMembership.deleteMany({ where: { userId: 'u-dono' } });
  const antes = await tudo();
  for (const ap of [false, 'true', 1, undefined]) {
    const log = await registrar(db, validarPessoas([dono({ reativar: true, trocarPapel: true }), b({ reativar: true, trocarPapel: true })]), ap);
    assert.ok(log.some((l) => l.includes('faria atualizar (nome, reativar, papel')));
    assert.equal(await tudo(), antes, String(ap));
  }
});
t('valor hostil do banco não vira linha de log', async () => {
  await roda([dono(), b()]);
  await db.appMembership.updateMany({ where: { userId: 'u-b' }, data: { role: 'x\n::error::segredo@x.test' } });
  const r = await perfil('u-b');
  await db.modelRecord.create({ data: { appId: r.appId, modelName: r.modelName, data: { id: 'z\n::warning::segredo@x.test', active: true } } });
  for (const lista of [[dono(), b()], [dono(), b({ trocarPapel: true })]]) {
    const log = await roda(lista, false);
    assert.doesNotMatch(log.join('|'), /\n|::|segredo/);
    assert.ok(log.some((l) => l.includes('outro')));
    assert.ok(log.includes('FORA DA LISTA: conta …????'));
  }
});
for (const [nome, muda, msg] of [
  ['conta', (x) => x.user.update({ where: { id: 'u-b' }, data: { status: 'disabled' } }), /desativada/],
  ['app', (x) => x.app.update({ where: { slug: 'central-gestao' }, data: { status: 'archived' } }), /status/],
]) {
  t(`${nome} mudando ao mesmo tempo: espera e para`, async () => {
    await roda([dono()]);
    let pronto;
    const mudou = new Promise((r) => { pronto = r; });
    const outra = db.$transaction(async (x) => { await muda(x); pronto(); await new Promise((r) => setTimeout(r, 700)); });
    await mudou;
    await assert.rejects(() => roda([dono(), b()]), msg);
    await outra;
    assert.equal(await perfil('u-b'), null);
  });
}
const cliAsync = (url, lista) => new Promise((ok) => {
  const p = spawn(process.execPath, [SCRIPT, '--pessoas', '-', '--aplicar'], { env: { ...process.env, DATABASE_URL: url } });
  let s = '';
  p.stdout.on('data', (d) => { s += d; });
  p.stderr.on('data', (d) => { s += d; });
  p.on('close', (c) => ok({ c, s }));
  p.stdin.end(JSON.stringify(lista));
});
t('COMMIT feito e resposta perdida: não afirma que nada foi gravado', async () => {
  const u = new URL(URL_PG);
  const socks = new Set();
  const proxy = net.createServer((cl) => {
    const sv = net.connect(Number(u.port), u.hostname);
    for (const x of [cl, sv]) { socks.add(x); x.on('error', () => {}); }
    let perde = false;
    cl.on('data', (d) => { if (d.includes('COMMIT')) perde = true; sv.write(d); });
    sv.on('data', (d) => { if (perde) cl.destroy(); else cl.write(d); });
    cl.on('close', () => sv.destroy());
    sv.on('close', () => cl.destroy());
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  const pu = new URL(URL_PG);
  pu.port = String(proxy.address().port);
  pu.hostname = '127.0.0.1';
  const r = await cliAsync(pu.href, [dono(), b()]);
  for (const x of socks) x.destroy();
  await new Promise((ok) => proxy.close(ok));
  assert.equal(await db.modelRecord.count(), 2, 'o cenário gravou mesmo');
  assert.equal(r.c, 1);
  assert.match(r.s, /resultado incerto/);
  assert.doesNotMatch(r.s, /nada gravado|GRAVADO/);
});
t('erro do banco com dado na mensagem não vai cru para a saída', async () => {
  await db.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION cg_vaza() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'segredo@x.test'; END $$ LANGUAGE plpgsql`);
  await db.$executeRawUnsafe('CREATE TRIGGER cg_vaza BEFORE INSERT ON model_records FOR EACH ROW EXECUTE FUNCTION cg_vaza()');
  let r;
  try {
    r = await cliAsync(URL_PG, [dono()]);
  } finally {
    await db.$executeRawUnsafe('DROP TRIGGER cg_vaza ON model_records');
  }
  assert.equal(r.c, 1);
  assert.match(r.s, /resultado incerto/);
  assert.doesNotMatch(r.s, /segredo|@x\.test|nada gravado/);
});
test('validação da lista', () => {
  for (const [l, m] of [
    [[], /não vazio/], [[null], /inválido/], [[dono({ userId: undefined })], /userId/], [[dono({ email: 'x' })], /e-mail/],
    [[dono({ role: 'chefe' })], /role/], [[dono({ dono: undefined })], /exatamente uma/], [[dono({ role: 'membro' })], /dono precisa/],
    [[dono(), b({ userId: 'u-dono' })], /repetida/], [[dono(), b({ email: 'JOAO_silva@x.test' })], /repetida/],
    [[dono({ reativar: 'sim' })], /booleano/], [[dono({ extra: 1 })], /desconhecido/],
  ]) assert.throws(() => validarPessoas(l), m);
});
