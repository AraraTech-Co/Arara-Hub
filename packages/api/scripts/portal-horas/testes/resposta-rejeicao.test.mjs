// POST /hour-entries/:id/rejection-response: aceitar ou contestar uma
// rejeição. Handler carregado do routes.generated.ts; models falsos fiéis à
// camada (_fakes.mjs). Massa SINTÉTICA.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregarHandler } from './_carregar.mjs';
import { tabela, contexto, lanc, PERFIS } from './_fakes.mjs';

const responder = carregarHandler('POST', '/hour-entries/:id/rejection-response');
const aprovar = carregarHandler('POST', '/hour-entries/:id/approve');
const editar = carregarHandler('PATCH', '/hour-entries/:id');
const MSG = 'Eu estava de plantão neste horário, confira o chamado 1234.';

function mundo(extra = {}, fechados = []) {
  return {
    HourEntries: tabela([
      lanc('rej', '2026-11-10', {
        status: 'REJECTED',
        justification: 'sem chamado',
        review_history: [{ action: 'REJECT', actorId: 'adm', message: 'sem chamado' }],
        ...extra,
      }),
      lanc('pend', '2026-11-11'),
    ]),
    StaffProfile: tabela(PERFIS),
    MonthClosures: tabela(fechados.map((m) => ({ id: m, month: m, status: 'fechado', history: [] }))),
  };
}
const chamar = (w, body, { user = 'u', id = 'rej' } = {}) =>
  responder(contexto({ method: 'POST', user, params: { id }, body, models: w }));

test('aceitar: grava a aceitação e a trilha; continua rejeitado e o dono não edita mais', async () => {
  const w = mundo();
  const r = await chamar(w, { action: 'accept' });
  assert.equal(r.status, 200);
  const e = w.HourEntries.rows.find((x) => x.id === 'rej');
  assert.equal(e.status, 'REJECTED');
  assert.ok(e.rejection_accepted_at);
  assert.deepEqual(e.review_history.map((h) => h.action), ['REJECT', 'ACCEPT_REJECTION']);
  assert.equal(e.review_history[1].actorId, 'u');
  const ed = await editar(contexto({ method: 'PATCH', user: 'u', params: { id: 'rej' }, body: { description: 'x' }, models: w }));
  assert.equal(ed.status, 400);
});

test('contestar: volta a pendente com a mensagem na trilha, e o gestor pode aprovar', async () => {
  const w = mundo();
  const r = await chamar(w, { action: 'contest', message: '  ' + MSG + '  ' });
  assert.equal(r.status, 200);
  const e = w.HourEntries.rows.find((x) => x.id === 'rej');
  assert.equal(e.status, 'PENDING');
  const ultimo = e.review_history[e.review_history.length - 1];
  assert.equal(ultimo.action, 'CONTEST');
  assert.equal(ultimo.message, MSG);
  assert.equal(e.rejection_accepted_at, undefined);
  const ok = await aprovar(contexto({ method: 'POST', user: 'adm', params: { id: 'rej' }, body: { action: 'approve' }, models: w }));
  assert.equal(ok.status, 200);
  assert.equal(w.HourEntries.rows.find((x) => x.id === 'rej').status, 'APPROVED');
});

test('contestação com menos de 31 caracteres: 400 e nada gravado', async () => {
  const w = mundo();
  for (const message of ['', '   ', 'curta demais', 'x'.repeat(30), undefined]) {
    const r = await chamar(w, { action: 'contest', message });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'mensagem_curta');
  }
  assert.equal((await chamar(w, { action: 'contest', message: 'x'.repeat(31) })).status, 200);
});

test('só o dono responde; lançamento de outra pessoa responde 404, inclusive para admin', async () => {
  for (const user of ['outra', 'adm', 'ger']) {
    const w = mundo();
    const r = await chamar(w, { action: 'accept' }, { user });
    assert.equal(r.status, 404, user);
    assert.deepEqual(w.HourEntries.gravacoes, []);
  }
});

test('só responde rejeição em aberto', async () => {
  const pendente = mundo();
  assert.equal((await chamar(pendente, { action: 'accept' }, { id: 'pend' })).body.error, 'nao_rejeitado');
  const aceito = mundo({ rejection_accepted_at: '2026-11-12T10:00:00Z' });
  const r = await chamar(aceito, { action: 'contest', message: MSG });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'rejeicao_aceita');
  assert.deepEqual(aceito.HourEntries.gravacoes, []);
});

test('ação desconhecida: 400; sem login: 401; inexistente: 404', async () => {
  const w = mundo();
  assert.equal((await chamar(w, { action: 'approve' })).status, 400);
  assert.equal((await chamar(w, { action: 'accept' }, { user: null })).status, 401);
  assert.equal((await chamar(w, { action: 'accept' }, { id: 'nao-existe' })).status, 404);
  assert.deepEqual(w.HourEntries.gravacoes, []);
});

test('mês fechado: 409 e nada gravado; falha ao ler o fechamento: 503', async () => {
  const w = mundo({}, ['2026-11']);
  for (const body of [{ action: 'accept' }, { action: 'contest', message: MSG }]) {
    const r = await chamar(w, body);
    assert.equal(r.status, 409);
    assert.deepEqual(r.body, { error: 'mes_fechado', month: '2026-11' });
  }
  assert.deepEqual(w.HourEntries.gravacoes, []);
  const f = mundo();
  f.MonthClosures = tabela([], { falharLeitura: true });
  assert.equal((await chamar(f, { action: 'accept' })).status, 503);
  assert.deepEqual(f.HourEntries.gravacoes, []);
});
