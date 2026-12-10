// ctx.users.membrosDoApp(): pessoas ativas com acesso ao app QUE CHAMA (membership e dono),
// só {id, name}, só com pessoa. Prisma falso; a função é chamada pelo buildHandlerCtx real.
//   node --import tsx --test scripts/testes/membros-do-app.test.mjs   (de packages/api)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerHooks } from 'node:module';
process.env.JWT_SECRET ||= (await import('node:crypto')).randomBytes(36).toString('base64');

registerHooks({
  resolve(spec, ctx, next) {
    if (spec.startsWith('.') && spec.endsWith('.js') && ctx.parentURL?.startsWith('file:')) {
      const comTs = path.resolve(path.dirname(fileURLToPath(ctx.parentURL)), spec.replace(/\.js$/, '.ts'));
      if (fs.existsSync(comTs)) return { url: pathToFileURL(comTs).href, shortCircuit: true };
    }
    return next(spec, ctx);
  },
});
const { buildHandlerCtx } = await import('../../src/lib/build-handler-ctx.ts');

const U = (id, name, status = 'active', email = id + '@exemplo.test') => ({ id, name, email, status });
const APPS = {
  central: { id: 'app-central', ownerId: 'dono' },
  outro: { id: 'app-outro', ownerId: 'dono-outro' },
};
const USERS = {
  dono: U('dono', 'Leonardo'),
  'dono-outro': U('dono-outro', 'Outro Dono'),
  ana: U('ana', 'Ana'),
  bia: U('bia', null),
  inativo: U('inativo', 'Inativo', 'disabled'),
  alheio: U('alheio', 'De outro app'),
  zu: U('zu', 'Zuleica'),
};
const MEMBROS = [
  { appId: 'app-central', userId: 'ana' },
  { appId: 'app-central', userId: 'bia' },
  { appId: 'app-central', userId: 'inativo' },
  { appId: 'app-central', userId: 'zu' }, // antes do dono na leitura, depois dele no nome
  { appId: 'app-central', userId: 'dono' },
  { appId: 'app-outro', userId: 'alheio' },
];

function prismaFalso(registro = []) {
  return {
    app: {
      findUnique: async ({ where }) => {
        registro.push(['app', where]);
        return Object.values(APPS).find((a) => a.id === where.id) || null;
      },
    },
    appMembership: {
      findMany: async (args) => {
        registro.push(['membership', args.where, args.take]);
        return MEMBROS.filter((m) => m.appId === args.where.appId).map((m) => ({ user: { ...USERS[m.userId] } }));
      },
    },
    user: {
      findUnique: async ({ where }) => {
        registro.push(['user', where]);
        return USERS[where.id] ? { ...USERS[where.id] } : null;
      },
    },
  };
}

async function ctx({ user = { id: 'ana', email: 'ana@exemplo.test', roles: [] }, app = 'central', registro } = {}) {
  const a = APPS[app];
  return buildHandlerCtx({
    method: 'GET', params: {}, query: {}, body: null, rawBody: null, headers: {}, user,
    app: { id: a.id, slug: app, name: app }, models: {}, prisma: prismaFalso(registro),
  });
}

test('lista quem tem membership e o dono, ativos, em ordem de nome', async () => {
  const c = await ctx();
  assert.deepEqual(await c.users.membrosDoApp(), [
    { id: 'ana', name: 'Ana' },
    { id: 'bia', name: 'bia@exemplo.test' },
    { id: 'dono', name: 'Leonardo' },
    { id: 'zu', name: 'Zuleica' },
  ]);
});

test('conta inativa fica fora', async () => {
  const c = await ctx();
  assert.ok(!(await c.users.membrosDoApp()).some((m) => m.id === 'inativo'));
});

test('dono que também é membro aparece uma vez', async () => {
  const c = await ctx();
  assert.equal((await c.users.membrosDoApp()).filter((m) => m.id === 'dono').length, 1);
});

test('só o app da rota: membro de outro app não aparece', async () => {
  const c = await ctx();
  assert.ok(!(await c.users.membrosDoApp()).some((m) => m.id === 'alheio'));
  const o = await ctx({ app: 'outro', user: { id: 'alheio', roles: [] } });
  assert.deepEqual((await o.users.membrosDoApp()).map((m) => m.id), ['alheio', 'dono-outro'], 'contraste: no outro app, aparece');
});

test('mudar ctx.app ou ctx.user dentro do handler não troca o app consultado', async () => {
  const registro = [];
  const c = await ctx({ registro });
  c.app = { id: 'app-outro', slug: 'outro', name: 'outro' };
  c.user = { id: 'alheio', roles: [] };
  const r = await c.users.membrosDoApp();
  assert.ok(!r.some((m) => m.id === 'alheio'));
  assert.ok(registro.filter((x) => x[0] === 'membership').every((x) => x[1].appId === 'app-central'));
});

test('só {id, name}: sem e-mail de quem tem nome, sem status nem papel', async () => {
  const c = await ctx();
  for (const m of await c.users.membrosDoApp()) assert.deepEqual(Object.keys(m).sort(), ['id', 'name']);
});

test('leitura com teto', async () => {
  const registro = [];
  await (await ctx({ registro })).users.membrosDoApp();
  const m = registro.find((x) => x[0] === 'membership');
  assert.equal(m[2], 1000);
});

test('chave de API (sem pessoa) não lista: lança e não lê nada', async () => {
  const registro = [];
  const c = await ctx({ user: { type: 'apiKey', appId: 'app-central' }, registro });
  await assert.rejects(() => c.users.membrosDoApp(), /só para chamada com pessoa/);
  assert.equal(registro.length, 0);
});

test('sem login: lança', async () => {
  const c = await ctx({ user: null });
  await assert.rejects(() => c.users.membrosDoApp(), /só para chamada com pessoa/);
});

test('sentinela: 10 casos', () => {});
