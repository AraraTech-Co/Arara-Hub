// GET /users/me do Gestão de Horas para quem tem a entrada no app (membership,
// conferida pela plataforma antes do handler) e ainda não tem StaffProfile.
// Carregado do routes.generated.ts (o que vai a produção).
//
// Regra: devolve um perfil mínimo CALCULADO, no nível mais baixo, sem gravar.
// O StaffProfile continua nascendo só pela tela Usuários do Horas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregarHandler } from './_carregar.mjs';

const handler = carregarHandler('GET', '/users/me');

function mkCtx({ user = { id: 'u-1', roles: [] }, profiles = [], semModel = false } = {}) {
  const calls = { create: 0, update: 0, delete: 0 };
  let status = 200;
  const reply = {
    status(c) {
      status = c;
      return this;
    },
    send(b) {
      return { status, body: b };
    },
  };
  const StaffProfile = {
    async findById(id) {
      return profiles.find((p) => String(p.id) === String(id)) || null;
    },
    async findMany() {
      return profiles;
    },
    async create(row) {
      calls.create += 1;
      return row;
    },
    async update(id, patch) {
      calls.update += 1;
      return { id, ...patch };
    },
    async delete() {
      calls.delete += 1;
    },
  };
  const ctx = {
    models: semModel ? {} : { StaffProfile },
    user,
    method: 'GET',
    params: {},
    query: {},
    headers: {},
    body: {},
    reply,
  };
  return { ctx, calls };
}

test('sem cadastro: 200 com perfil mínimo no nível mais baixo', async () => {
  const { ctx } = mkCtx();
  const res = await handler(ctx);
  assert.equal(res.status, 200, 'sem cadastro: status 200');
  assert.equal(res.body.data.id, 'u-1', 'sem cadastro: id da pessoa');
  assert.equal(res.body.data.role, 'user', 'sem cadastro: papel user');
  assert.equal(res.body.data.cadastro_incompleto, true, 'sem cadastro: marca cadastro_incompleto');
});

test('sem cadastro: não grava nada', async () => {
  const { ctx, calls } = mkCtx();
  await handler(ctx);
  assert.deepEqual(calls, { create: 0, update: 0, delete: 0 }, 'sem cadastro: nenhuma gravação');
});

test('sem cadastro: nenhum campo além do mínimo (sem tarifa, sem gerente, sem telas)', async () => {
  const { ctx } = mkCtx();
  const res = await handler(ctx);
  assert.deepEqual(
    Object.keys(res.body.data).sort(),
    ['active', 'cadastro_incompleto', 'id', 'role'],
    'sem cadastro: só os campos mínimos',
  );
  assert.equal(res.body.data.active, true, 'sem cadastro: active true');
});

test('sem cadastro: papel global admin não vira admin no perfil mínimo', async () => {
  const { ctx } = mkCtx({ user: { id: 'u-2', roles: ['admin'] } });
  const res = await handler(ctx);
  assert.equal(res.body.data.role, 'user', 'sem cadastro: admin global continua user no perfil mínimo');
});

test('com cadastro: devolve o StaffProfile como está, sem a marca', async () => {
  const perfil = { id: 'u-1', role: 'admin', full_name: 'Ana', hourly_rate: 50 };
  const { ctx, calls } = mkCtx({ profiles: [perfil] });
  const res = await handler(ctx);
  assert.equal(res.status, 200, 'com cadastro: status 200');
  assert.deepEqual(res.body.data, perfil, 'com cadastro: o perfil gravado, inalterado');
  assert.deepEqual(calls, { create: 0, update: 0, delete: 0 }, 'com cadastro: nenhuma gravação');
});

test('sem pessoa (chave de API) e sem login: 401', async () => {
  for (const user of [null, { type: 'apiKey' }, { id: '' }]) {
    const { ctx } = mkCtx({ user });
    const res = await handler(ctx);
    assert.equal(res.status, 401, `sem pessoa: 401 para ${JSON.stringify(user)}`);
  }
});

test('model ausente: continua 500', async () => {
  const { ctx } = mkCtx({ semModel: true });
  const res = await handler(ctx);
  assert.equal(res.status, 500, 'model ausente: 500');
});
