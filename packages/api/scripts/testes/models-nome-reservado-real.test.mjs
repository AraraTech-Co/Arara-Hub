// Nome reservado de model: as duas camadas (ctx.models e rotas de models), na API real.
// Exige banco local chamado cad_teste (o teste apaga tabelas). Sem ele, REPROVA.
//   DATABASE_URL=postgresql://...@127.0.0.1:PORTA/cad_teste npx tsx --test scripts/testes/models-nome-reservado-real.test.mjs
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET ||= (await import('node:crypto')).randomBytes(36).toString('base64'); // só deste teste: a API não tem segredo padrão

const alvoDb = new URL(process.env.DATABASE_URL || 'postgresql://ausente/x');
if (!['127.0.0.1', 'localhost'].includes(alvoDb.hostname) || alvoDb.pathname !== '/cad_teste' || [...alvoDb.searchParams.keys()].some((k) => k !== 'schema')) {
  throw new Error('DATABASE_URL tem de ser o banco local cad_teste');
}
const { PrismaClient } = await import('@prisma/client');
const { default: Fastify } = await import('fastify');
const { modelRoutes } = await import('../../src/modules/models/routes.ts');
const { buildModelsApi } = await import('../../src/lib/models.ts');
const { limparCacheDeModels, modelsDoApp } = await import('../../src/lib/models-cache.ts');
const C = await import('../../src/lib/crypto.ts');

const p = new PrismaClient();
const f = Fastify();
const A = 'app-1';
const SLUG = 'portal-suporte';
// Escritos por extenso de propósito: o teste não usa a constante que confere.
const RESERVADO = '_nucleo_senha';
let jwt;
before(async () => {
  f.decorate('prisma', p);
  f.decorateRequest('actor', undefined);
  await f.register(modelRoutes, { prefix: '/apps' });
});
after(async () => { await f.close(); await p.$disconnect(); });
beforeEach(async () => {
  await p.$executeRawUnsafe('TRUNCATE users, roles, apps CASCADE');
  limparCacheDeModels();
  await p.user.create({ data: { id: 'u1', email: 'u1@x.test', passwordHash: 'x' } });
  await p.app.create({ data: { id: A, slug: SLUG, name: 's', ownerId: 'u1' } });
  jwt = { authorization: 'Bearer ' + (await C.signAccessToken({ sub: 'u1', email: 'u1@x.test', sv: C.seloDaSenha((await p.user.findUnique({ where: { id: 'u1' } })).passwordHash) })) };
});
const def = (name) => p.modelDef.create({ data: { appId: A, name, schema: {} } });
const linha = (modelName) => p.modelRecord.create({ data: { appId: A, modelName, data: { id: 'x1', marca: 'm' } } });
const nomes = async () => (await p.modelDef.findMany({ where: { appId: A } })).map((d) => d.name).sort();
const post = (name, headers = jwt) => f.inject({ method: 'POST', url: `/apps/${SLUG}/models`, headers, payload: { name, schema: {} } });
const patch = (name, headers = jwt) => f.inject({ method: 'PATCH', url: `/apps/${SLUG}/models/${name}`, headers, payload: { schema: { type: 'object' } } });

for (const nome of [RESERVADO, '_nucleo_', '_nucleo_Outro', `${SLUG}-${RESERVADO}`, `portal-crm-${RESERVADO}`]) {
  test(`ctx.models não traz ${nome}`, async () => {
    await def(nome);
    await linha(nome);
    assert.deepEqual(Object.keys(await buildModelsApi(p, A, SLUG)), []);
    assert.deepEqual(Object.keys(await modelsDoApp(p, A, SLUG)), []);
  });
}
test('contraste: o mesmo cadastro com nome comum aparece e lê a linha', async () => {
  for (const nome of ['Nota', 'nucleo_senha', '_privado']) {
    await def(nome);
    await linha(nome);
    const m = await buildModelsApi(p, A, SLUG);
    assert.ok(m[nome], nome + ' tem de aparecer');
    assert.equal((await m[nome].findById('x1')).marca, 'm', nome);
  }
});
test('nenhum model comum alcança a linha reservada', async () => {
  await def('portal-suporte-Nota');
  const r = await linha(RESERVADO);
  const { Nota } = await buildModelsApi(p, A, SLUG);
  assert.equal(await Nota.findById(r.id), null);
  assert.equal(await Nota.findById('x1'), null);
  assert.deepEqual(await Nota.findMany({}), []);
  await assert.rejects(Nota.update(r.id, { marca: 'z' }));
  await assert.rejects(Nota.delete(r.id));
  assert.equal((await p.modelRecord.findUnique({ where: { id: r.id } })).data.marca, 'm');
});
test('catálogo comum: mesmas chaves e mesmo objeto por nome', async () => {
  await def(RESERVADO);
  // nome gravado → chaves em ctx.models
  const catalogo = {
    'portal-suporte-Ticket': ['Ticket', 'portal-suporte-Ticket'],
    Company: ['Company', 'portal-suporte-Company'],
    'portal-crm-Deal': ['Deal', 'portal-crm-Deal', 'portal-suporte-Deal'],
    nucleo_x: ['nucleo_x', 'portal-suporte-nucleo_x'],
    'portal-suporte-Nucleo': ['Nucleo', 'portal-suporte-Nucleo'],
  };
  for (const nome of Object.keys(catalogo)) await def(nome);
  const m = await buildModelsApi(p, A, SLUG);
  assert.deepEqual(Object.keys(m).sort(), Object.values(catalogo).flat().sort());
  for (const chaves of Object.values(catalogo)) for (const c of chaves) assert.equal(m[c], m[chaves[0]], c);
});

for (const nome of [RESERVADO, '_nucleo_X', `${SLUG}-${RESERVADO}`, 'portal-crm-_nucleo_X']) {
  test(`POST recusa ${nome}`, async () => {
    const r = await post(nome);
    assert.equal(r.statusCode, 400);
    assert.deepEqual(r.json(), { error: 'Reserved model name' });
    assert.deepEqual(await nomes(), []);
  });
}
test('contraste: POST de nome comum cria; formato inválido segue com a resposta de sempre', async () => {
  assert.equal((await post('Nucleo')).statusCode, 201);
  assert.deepEqual(await nomes(), ['portal-suporte-Nucleo']);
  for (const nome of ['minusculo', 7, null, undefined, ['_nucleo_senha'], { a: 1 }]) {
    const r = await post(nome);
    assert.deepEqual([r.statusCode, r.json().error], [400, 'Invalid body'], String(nome));
  }
  const r = await f.inject({ method: 'POST', url: `/apps/${SLUG}/models`, headers: jwt });
  assert.deepEqual([r.statusCode, r.json().error], [400, 'Invalid body']);
});

for (const [gravado, pedido] of [
  [RESERVADO, RESERVADO], [RESERVADO, '%5Fnucleo_senha'], [RESERVADO, '%255Fnucleo_senha'],
  [`${SLUG}-${RESERVADO}`, RESERVADO], [`${SLUG}-${RESERVADO}`, `${SLUG}-${RESERVADO}`],
]) {
  test(`PATCH recusa ${pedido} com ${gravado} gravado`, async () => {
    const d = await def(gravado);
    const r = await patch(pedido);
    assert.equal(r.statusCode, 400);
    assert.deepEqual(r.json(), { error: 'Reserved model name' });
    const x = await p.modelDef.findUnique({ where: { id: d.id } });
    assert.deepEqual([x.schema, x.version], [d.schema, d.version]);
  });
}
test('PATCH recusa pelo nome pedido, mesmo sem cadastro', async () => {
  for (const nome of [RESERVADO, '_nucleo_Outro', '%255Fnucleo_senha', `${SLUG}-${RESERVADO}`]) {
    const r = await patch(nome);
    assert.deepEqual([r.statusCode, r.json()], [400, { error: 'Reserved model name' }], nome);
  }
});
test('PATCH: corpo inválido responde antes do nome, como sempre', async () => {
  for (const nome of [RESERVADO, 'Nota', '%2525']) {
    const r = await f.inject({ method: 'PATCH', url: `/apps/${SLUG}/models/${nome}`, headers: jwt, payload: { schema: 1 } });
    assert.deepEqual([r.statusCode, r.json().error], [400, 'Invalid body'], nome);
  }
});
test('PATCH recusa pelo nome resolvido, qualquer que seja o pedido', async () => {
  const d = await def(RESERVADO);
  // O nome pedido é comum; a resolução é que devolve o cadastro reservado.
  const px = p.$extends({ query: { modelDef: { async findUnique({ args, query }) {
    return query(args.where.appId_name ? { ...args, where: { id: d.id } } : args);
  } } } });
  const g = Fastify();
  g.decorate('prisma', px);
  g.decorateRequest('actor', undefined);
  await g.register(modelRoutes, { prefix: '/apps' });
  const r = await g.inject({ method: 'PATCH', url: `/apps/${SLUG}/models/Comum`, headers: jwt, payload: { schema: { type: 'object' } } });
  await g.close();
  assert.deepEqual([r.statusCode, r.json()], [400, { error: 'Reserved model name' }]);
  assert.equal((await p.modelDef.findUnique({ where: { id: d.id } })).version, d.version);
});
test('contraste: PATCH de nome comum edita; ausente 404', async () => {
  for (const nome of ['portal-suporte-Nota', 'Outra']) {
    const d = await def(nome);
    const r = await patch(nome.replace('portal-suporte-', ''));
    assert.equal(r.statusCode, 200, nome);
    assert.equal((await p.modelDef.findUnique({ where: { id: d.id } })).version, d.version + 1);
  }
  assert.equal((await patch('NaoExiste')).statusCode, 404);
});
test('sem credencial ou sem acesso ao app, a resposta não muda', async () => {
  await p.user.create({ data: { id: 'u2', email: 'u2@x.test', passwordHash: 'x' } });
  const alheio = { authorization: 'Bearer ' + (await C.signAccessToken({ sub: 'u2', email: 'u2@x.test', sv: C.seloDaSenha((await p.user.findUnique({ where: { id: 'u2' } })).passwordHash) })) };
  for (const fn of [post, patch]) {
    assert.equal((await fn(RESERVADO, {})).statusCode, 401);
    assert.equal((await fn(RESERVADO, alheio)).statusCode, 403);
    assert.equal((await fn('Nota', alheio)).statusCode, 403);
  }
});
