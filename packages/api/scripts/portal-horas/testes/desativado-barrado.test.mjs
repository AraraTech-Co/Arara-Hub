// GET /users/me do Gestão de Horas com o cadastro desativado (active === false):
// 403 na hora, sem gravar. Ativo e sem cadastro seguem como antes.
// Carregado do routes.generated.ts (o que vai a produção).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregarHandler } from './_carregar.mjs';

const handler = carregarHandler('GET', '/users/me');

function mkCtx(profiles, user = { id: 'u-1', roles: [] }) {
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
    async create() {
      calls.create += 1;
    },
    async update() {
      calls.update += 1;
    },
    async delete() {
      calls.delete += 1;
    },
  };
  return { ctx: { models: { StaffProfile }, user, method: 'GET', params: {}, query: {}, headers: {}, body: {}, reply }, calls };
}

test('desativado: 403 cadastro_desativado, sem gravar', async () => {
  const { ctx, calls } = mkCtx([{ id: 'u-1', role: 'user', active: false }]);
  const res = await handler(ctx);
  assert.equal(res.status, 403, 'desativado: status 403');
  assert.equal(res.body.error, 'cadastro_desativado', 'desativado: código cadastro_desativado');
  assert.equal(res.body.data, undefined, 'desativado: não devolve o perfil');
  assert.deepEqual(calls, { create: 0, update: 0, delete: 0 }, 'desativado: nenhuma gravação');
});

test('desativado: admin do Horas desativado também é barrado', async () => {
  const { ctx } = mkCtx([{ id: 'u-1', role: 'admin', active: false }], { id: 'u-1', roles: ['admin'] });
  const res = await handler(ctx);
  assert.equal(res.status, 403, 'desativado admin: status 403');
});

test('ativo e sem o campo active: devolvem o perfil (contraste)', async () => {
  for (const perfil of [{ id: 'u-1', role: 'user', active: true }, { id: 'u-1', role: 'user' }]) {
    const { ctx } = mkCtx([perfil]);
    const res = await handler(ctx);
    assert.equal(res.status, 200, `ativo: status 200 para ${JSON.stringify(perfil)}`);
    assert.deepEqual(res.body.data, perfil, 'ativo: o perfil inalterado');
  }
});

test('active só barra com false de verdade (texto "false" não é desativado)', async () => {
  const { ctx } = mkCtx([{ id: 'u-1', role: 'user', active: 'false' }]);
  const res = await handler(ctx);
  assert.equal(res.status, 200, 'active texto: não barra');
});

test('sem cadastro: o perfil mínimo continua 200', async () => {
  const { ctx } = mkCtx([]);
  const res = await handler(ctx);
  assert.equal(res.status, 200, 'sem cadastro: status 200');
  assert.equal(res.body.data.cadastro_incompleto, true, 'sem cadastro: perfil mínimo');
});
