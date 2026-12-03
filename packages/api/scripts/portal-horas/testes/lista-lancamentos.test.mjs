// GET /hour-entries lê todas as páginas (a camada devolve no máximo 500 por
// chamada, os mais recentes primeiro). Handler carregado do routes.generated.ts;
// models falsos fiéis à camada (_fakes.mjs). Massa SINTÉTICA.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregarHandler } from './_carregar.mjs';
import { tabela, contexto, lanc, PERFIS } from './_fakes.mjs';

const listar = carregarHandler('GET', '/hour-entries');

function mundo(linhas) {
  return { HourEntries: tabela(linhas), StaffProfile: tabela(PERFIS) };
}
/** 40 lançamentos de 'u' em outubro, criados primeiro; depois 1.200 de outra pessoa. */
function muitos() {
  const l = [];
  for (let i = 0; i < 40; i += 1) l.push(lanc('u' + i, `2026-10-${String((i % 28) + 1).padStart(2, '0')}`, { status: i % 2 ? 'APPROVED' : 'PENDING' }));
  for (let i = 0; i < 1200; i += 1) l.push(lanc('o' + i, '2026-11-05', { user_id: 'outra' }));
  return l;
}

test('admin filtrando a pessoa recebe os lançamentos além dos 500 mais recentes da empresa', async () => {
  const w = mundo(muitos());
  const r = await listar(contexto({ user: 'adm', query: { user_id: 'u', month: '2026-10' }, models: w }));
  assert.equal(r.status, 200);
  assert.equal(r.body.count, 40);
  assert.ok(r.body.data.every((e) => e.user_id === 'u'));
  // a leitura já vai filtrada pela pessoa
  assert.ok(w.HourEntries.leituras.every((f) => f.user_id === 'u'));
});

test('pessoa comum recebe só os próprios, mesmo pedindo os de outra', async () => {
  const w = mundo(muitos());
  const r = await listar(contexto({ user: 'u', query: { user_id: 'outra' }, models: w }));
  assert.equal(r.body.count, 40);
  assert.ok(r.body.data.every((e) => e.user_id === 'u'));
});

test('filtro de status vai para a leitura do banco e de mês é aplicado depois', async () => {
  const w = mundo(muitos());
  const r = await listar(contexto({ user: 'adm', query: { user_id: 'u', status: 'PENDING', month: '2026-10' }, models: w }));
  assert.equal(r.body.count, 20);
  assert.ok(r.body.data.every((e) => e.status === 'PENDING'));
  assert.ok(w.HourEntries.leituras.every((f) => f.status === 'PENDING'));
});

test('admin sem filtro: todas as páginas, ordenadas por data, cortadas no limite pedido', async () => {
  const w = mundo(muitos());
  const r = await listar(contexto({ user: 'adm', query: { limit: 2000 }, models: w }));
  assert.equal(r.body.count, 1240);
  assert.equal(w.HourEntries.leituras.length, 3); // 500 + 500 + 240: para na página incompleta
  const d = await listar(contexto({ user: 'adm', query: {}, models: w }));
  assert.equal(d.body.count, 500); // limite padrão continua 500, mas agora dos mais novos por data
  assert.ok(d.body.data.every((e) => e.date === '2026-11-05'));
});

test('sem login: 401', async () => {
  const r = await listar(contexto({ user: null, query: {}, models: mundo(muitos()) }));
  assert.equal(r.status, 401);
});

test('lançamento antigo com userId (camelCase) aparece quando não há nenhum com user_id', async () => {
  const w = mundo([{ id: 'c1', userId: 'u', date: '2026-10-02', status: 'APPROVED' }]);
  const r = await listar(contexto({ user: 'u', query: {}, models: w }));
  assert.deepEqual(r.body.data.map((e) => e.id), ['c1']);
});

test('lançamento que reaparece na página seguinte conta uma vez', async () => {
  const l = [];
  for (let i = 0; i < 700; i += 1) l.push(lanc('d' + i, '2026-10-10'));
  const w = { StaffProfile: tabela(PERFIS) };
  w.HourEntries = tabela(l, {
    aoLer: (n, t) => {
      if (n === 2) {
        t.semRegistrar = true;
        t.create(lanc('novo', '2026-10-11'));
        t.semRegistrar = false;
      }
    },
  });
  const r = await listar(contexto({ user: 'u', query: { limit: 5000 }, models: w }));
  const ids = r.body.data.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.length, 700);
});

test('leitura sem fim responde 503', async () => {
  let n = 0;
  const w = { StaffProfile: tabela(PERFIS), HourEntries: { findMany: async () => Array.from({ length: 500 }, () => lanc('i' + n++, '2026-10-01')) } };
  const r = await listar(contexto({ user: 'u', query: {}, models: w }));
  assert.equal(r.status, 503);
});
