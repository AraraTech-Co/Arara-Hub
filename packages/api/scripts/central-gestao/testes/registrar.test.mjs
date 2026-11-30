// registrar.mjs contra Postgres REAL (schema da API). Exige CG_PG_URL de um banco local descartável.
//   CG_PG_URL=postgresql://...@127.0.0.1:PORTA/postgres node --test scripts/central-gestao/testes/registrar*.test.mjs
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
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
  if (!['127.0.0.1', 'localhost'].includes(new URL(URL_PG).hostname)) throw new Error('CG_PG_URL tem de ser local');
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
    assert.deepEqual(log.filter((l) => l.startsWith('FORA')), ['FORA DA LISTA com acesso: conta …adao']);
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
test('validação da lista', () => {
  for (const [l, m] of [
    [[], /não vazio/], [[null], /inválido/], [[dono({ userId: undefined })], /userId/], [[dono({ email: 'x' })], /e-mail/],
    [[dono({ role: 'chefe' })], /role/], [[dono({ dono: undefined })], /exatamente uma/], [[dono({ role: 'membro' })], /dono precisa/],
    [[dono(), b({ userId: 'u-dono' })], /repetida/], [[dono(), b({ email: 'JOAO_silva@x.test' })], /repetida/],
    [[dono({ reativar: 'sim' })], /booleano/], [[dono({ extra: 1 })], /desconhecido/],
  ]) assert.throws(() => validarPessoas(l), m);
});
