// Leitura por dono (desenho 2026-11-25, fatia B). Handlers carregados do
// routes.generated.ts; models falsos fiéis à camada (_fakes.mjs). Massa SINTÉTICA.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregarHandler } from './_carregar.mjs';
import { tabela, contexto } from './_fakes.mjs';

const PERFIS = [
  { id: 'adm', role: 'admin', email: 'adm@x' },
  { id: 'ger', role: 'user', manager_role: true, email: 'g@x' },
  { id: 'u', role: 'user', email: 'u@x' },
  { id: 'outra', role: 'user', email: 'o@x' },
];
const PESSOAIS = { '/reminders': 'Reminders', '/tasks': 'Tasks', '/user-settings': 'UserSettings' };

function mundo() {
  const w = { StaffProfile: tabela(PERFIS) };
  for (const m of Object.values(PESSOAIS)) {
    w[m] = tabela([
      { id: 'meu', user_id: 'u', title: 'meu' },
      { id: 'dela', user_id: 'outra', title: 'dela' },
      { id: 'do-admin', user_id: 'adm', title: 'do admin' },
      { id: 'sem-dono', title: 'antigo, sem dono' },
    ]);
  }
  w.CsvExports = tabela([
    { id: 'csv-u', generated_by_id: 'u', fileName: 'u.csv' },
    { id: 'csv-o', generated_by_id: 'outra', fileName: 'o.csv' },
    { id: 'csv-antigo', generatedById: 'u', fileName: 'antigo.csv' },
  ]);
  w.HourEntries = tabela([
    { id: 'h-u', user_id: 'u', date: '2026-11-10', status: 'APPROVED' },
    { id: 'h-o', user_id: 'outra', date: '2026-11-10', status: 'APPROVED' },
  ]);
  return w;
}
const ids = (r) => (r.body.data || []).map((x) => x.id).sort();

test('lembretes, tarefas e configurações: cada um lista só os próprios, inclusive o admin', async () => {
  for (const [p, nome] of Object.entries(PESSOAIS)) {
    const w = mundo();
    const lista = carregarHandler('GET', p);
    assert.deepEqual(ids(await lista(contexto({ user: 'u', models: w }))), ['meu'], p);
    assert.deepEqual(ids(await lista(contexto({ user: 'adm', models: w }))), ['do-admin'], p);
    // pedir os de outra pessoa pela query não adianta
    const w2 = mundo();
    const r = await lista(contexto({ user: 'u', query: { user_id: 'outra', userId: 'outra' }, models: w2 }));
    assert.deepEqual(ids(r), ['meu'], p);
    assert.ok(w2[nome].leituras.length > 0 && w2[nome].leituras.every((f) => f.user_id === 'u' && f.userId === undefined), p);
  }
});

test('lembretes, tarefas e configurações: registro de outra pessoa pelo id responde 404', async () => {
  for (const p of Object.keys(PESSOAIS)) {
    const w = mundo();
    const um = carregarHandler('GET', p + '/:id');
    assert.equal((await um(contexto({ user: 'u', params: { id: 'meu' }, models: w }))).status, 200, p);
    for (const user of ['u', 'adm']) {
      for (const id of ['dela', 'sem-dono']) {
        const r = await um(contexto({ user, params: { id }, models: w }));
        assert.equal(r.status, 404, `${p} ${id} como ${user}`);
        assert.equal(r.body.data, undefined);
      }
    }
  }
});

test('CSV: o admin lista todos; os demais só os que geraram', async () => {
  const w = mundo();
  const lista = carregarHandler('GET', '/csv-exports');
  assert.deepEqual(ids(await lista(contexto({ user: 'adm', models: w }))), ['csv-antigo', 'csv-o', 'csv-u']);
  assert.deepEqual(ids(await lista(contexto({ user: 'u', models: w }))), ['csv-u']);
  const r = await lista(contexto({ user: 'u', query: { generated_by_id: 'outra' }, models: w }));
  assert.deepEqual(ids(r), ['csv-u']);
  // gestor não é admin para o histórico de CSV
  assert.deepEqual(ids(await lista(contexto({ user: 'ger', models: w }))), []);
});

test('CSV pelo id: o próprio e o admin leem; os demais recebem 404', async () => {
  const w = mundo();
  const um = carregarHandler('GET', '/csv-exports/:id');
  assert.equal((await um(contexto({ user: 'u', params: { id: 'csv-u' }, models: w }))).status, 200);
  assert.equal((await um(contexto({ user: 'u', params: { id: 'csv-antigo' }, models: w }))).status, 200); // autor gravado em camelCase
  assert.equal((await um(contexto({ user: 'u', params: { id: 'csv-o' }, models: w }))).status, 404);
  assert.equal((await um(contexto({ user: 'adm', params: { id: 'csv-o' }, models: w }))).status, 200);
});

test('lançamento pelo id: dono, admin e gestor leem; os demais recebem 404; sem login 401', async () => {
  const w = mundo();
  const um = carregarHandler('GET', '/hour-entries/:id');
  assert.equal((await um(contexto({ user: 'u', params: { id: 'h-u' }, models: w }))).body.data.id, 'h-u');
  const outra = await um(contexto({ user: 'u', params: { id: 'h-o' }, models: w }));
  assert.equal(outra.status, 404);
  assert.equal(outra.body.data, undefined);
  assert.equal((await um(contexto({ user: 'adm', params: { id: 'h-o' }, models: w }))).status, 200);
  assert.equal((await um(contexto({ user: 'ger', params: { id: 'h-o' }, models: w }))).status, 200);
  assert.equal((await um(contexto({ user: 'u', params: { id: 'nao-existe' }, models: w }))).status, 404);
  assert.equal((await um(contexto({ user: null, params: { id: 'h-u' }, models: w }))).status, 401);
});

test('configuração continua legível por quem está logado (sem filtro de dono)', async () => {
  const w = mundo();
  w.Holidays = tabela([{ id: 'f1', date: '2026-12-25', user_id: 'outra' }]);
  const r = await carregarHandler('GET', '/holidays')(contexto({ user: 'u', models: w }));
  assert.deepEqual(ids(r), ['f1']);
});
