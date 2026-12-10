// GET /finance/resumo-gestao: custo do mês para a Central de Gestão, só totais.
// Handlers carregados do routes.generated.ts; models falsos de _fakes.mjs. Massa SINTÉTICA.
//   node --test packages/api/scripts/portal-horas/testes/finance-resumo-gestao.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregarHandler, todosHandlers } from './_carregar.mjs';
import { tabela, contexto } from './_fakes.mjs';
import { codigo } from '../gerar-finance-resumo-gestao.mjs';

const MES = '2026-11';
const resumo = carregarHandler('GET', '/finance/resumo-gestao');
const financeiro = carregarHandler('GET', '/finance/investment-calculator');
const fechar = carregarHandler('POST', '/month-closures/:month/:acao');

function mundo() {
  const perfis = [
    { id: 'adm', role: 'admin', email: 'adm@x', full_name: 'Admin Teste' },
    { id: 'chefe', role: 'admin', email: 'c@x', full_name: 'Chefe Teste' },
    { id: 'gest', role: 'user', manager_role: true, email: 'g@x', full_name: 'Gestor Teste', contract_type: 'PJ', rate_type: 'hourly', hourly_rate: 30 },
    { id: 'a', role: 'user', email: 'a@x', full_name: 'Ana Teste', contract_type: 'CLT', rate_type: 'monthly', monthly_rate: 6000 },
    { id: 'b', role: 'user', email: 'b@x', full_name: 'Bruno Teste', contract_type: 'PJ', rate_type: 'hourly', hourly_rate: 40 },
  ];
  const L = (id, u, dia, tipo, ini, fim) => ({
    id, user_id: u, date: `${MES}-${dia}`, start_time: ini, end_time: fim,
    duration_minutes: (Number(fim.slice(0, 2)) - Number(ini.slice(0, 2))) * 60, hour_type: tipo, status: 'APPROVED',
  });
  return {
    StaffProfile: tabela(perfis),
    HourEntries: tabela([
      L('e1', 'a', '05', 'EXTRA', '18:00', '21:00'),
      L('e2', 'a', '06', 'BIP_STANDBY', '08:00', '20:00'),
      L('e3', 'b', '05', 'EXTRA', '18:00', '20:00'),
      L('e4', 'b', '09', 'NORMAL', '09:00', '17:00'),
      L('e5', 'b', '10', 'BIP_BACKUP', '08:00', '12:00'),
    ]),
    Holidays: tabela([]),
    MonthClosures: tabela([]),
  };
}

const AUTH = 'Bearer jwt-de-teste';
function centralQueResponde(status, chamadas) {
  return async (url, init) => {
    chamadas.push({ url, init });
    if (status === 'lança') throw new Error('rede');
    return { status, body: JSON.stringify({ id: 'x', role: 'membro' }) };
  };
}
function ctxResumo(w, { user = 'adm', roles, status = 200, chamadas = [], query = { month: MES }, semAuth = false, semFetch = false } = {}) {
  const c = contexto({ query, user, models: w });
  if (c.user && roles) c.user.roles = roles;
  c.headers = semAuth ? {} : { authorization: AUTH };
  if (!semFetch) c.fetch = centralQueResponde(status, chamadas);
  return c;
}
async function totaisDoFinanceiro(w) {
  const r = await financeiro(contexto({ query: { month: MES }, user: 'adm', models: w }));
  assert.equal(r.status, 200);
  return r.body.totals;
}

test('literal da rota 94 = gerado da fonte (wrapper + cópia do Financeiro)', () => {
  const r = todosHandlers().filter((h) => h.method === 'GET' && h.path === '/finance/resumo-gestao');
  assert.equal(r.length, 1, 'uma rota só');
  assert.equal(r[0].code, codigo());
});

test('admin da plataforma na Central: 200 só com os dois totais, iguais ao Financeiro', async () => {
  const w = mundo();
  const t = await totaisDoFinanceiro(w);
  const r = await resumo(ctxResumo(w));
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.body).sort(), ['complete', 'congelado', 'custo_extras', 'custo_total', 'month']);
  assert.equal(r.body.month, MES);
  assert.equal(r.body.complete, true);
  assert.equal(r.body.custo_extras, t.incrementalTotal);
  assert.equal(r.body.custo_total, t.totalCost);
  assert.equal(r.body.congelado, false);
});

test('massa: custo de horas extras inclui prontidão e backup (não só extras + atendimento)', async () => {
  const w = mundo();
  const t = await totaisDoFinanceiro(w);
  assert.ok(t.standbyAndBackupValue > 0, 'a massa tem prontidão/backup com valor');
  const r = await resumo(ctxResumo(w));
  assert.equal(r.body.custo_extras, t.extraAndAttendanceValue + t.standbyAndBackupValue);
  assert.ok(r.body.custo_extras > t.extraAndAttendanceValue);
  assert.ok(r.body.custo_total > r.body.custo_extras);
});

test('perfil admin no Horas (sem papel global): 200', async () => {
  const w = mundo();
  const r = await resumo(ctxResumo(w, { user: 'chefe', roles: [] }));
  assert.equal(r.status, 200);
  assert.equal(r.body.custo_total, (await totaisDoFinanceiro(w)).totalCost);
});

test('gestor no Horas: 200 com o total do time, não a própria linha', async () => {
  const w = mundo();
  const r = await resumo(ctxResumo(w, { user: 'gest', roles: [] }));
  assert.equal(r.status, 200);
  assert.equal(r.body.custo_total, (await totaisDoFinanceiro(w)).totalCost);
  const propria = await financeiro(contexto({ query: { month: MES }, user: 'gest', models: w }));
  assert.notEqual(r.body.custo_total, propria.body.totals.totalCost, 'contraste: a visão do gestor no Financeiro é só a dele');
});

test('perfil comum: 403 e nem consulta a Central', async () => {
  const w = mundo();
  const ch = [];
  const r = await resumo(ctxResumo(w, { user: 'a', roles: [], chamadas: ch }));
  assert.equal(r.status, 403);
  assert.equal(ch.length, 0);
});

test('fora da Central (403 em /me): 403 fora_da_central', async () => {
  const r = await resumo(ctxResumo(mundo(), { status: 403 }));
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'fora_da_central');
});

test('sessão recusada pela Central (401 em /me): 403 fora_da_central', async () => {
  const r = await resumo(ctxResumo(mundo(), { status: 401 }));
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'fora_da_central');
});

test('Central com falha (500, rede, sem fetch): 503 e nenhum número', async () => {
  for (const op of [{ status: 500 }, { status: 404 }, { status: 'lança' }, { semFetch: true }]) {
    const r = await resumo(ctxResumo(mundo(), op));
    assert.equal(r.status, 503, JSON.stringify(op));
    assert.equal(r.body.custo_total, undefined);
  }
});

test('confere a Central com o mesmo JWT, no /me da Central', async () => {
  const ch = [];
  await resumo(ctxResumo(mundo(), { chamadas: ch }));
  assert.equal(ch.length, 1);
  assert.equal(ch[0].url, 'https://api.arara-tech.com/v1/r/central-gestao/me');
  assert.equal(ch[0].init.headers.authorization, AUTH);
  assert.equal(ch[0].init.method, 'GET');
});

test('sem authorization: 403 e não consulta a Central', async () => {
  const ch = [];
  const r = await resumo(ctxResumo(mundo(), { semAuth: true, chamadas: ch }));
  assert.equal(r.status, 403);
  assert.equal(ch.length, 0);
});

test('sem pessoa: 401', async () => {
  const r = await resumo(ctxResumo(mundo(), { user: null }));
  assert.equal(r.status, 401);
});

test('mês inválido: 400', async () => {
  for (const month of ['2026-13', '2026-1', 'x', undefined]) {
    const r = await resumo(ctxResumo(mundo(), { query: { month } }));
    assert.equal(r.status, 400, String(month));
  }
});

test('leitura do Financeiro falhou: 503 leitura_incompleta', async () => {
  const w = mundo();
  w.Holidays.findMany = async () => { throw new Error('banco'); };
  let r;
  await assert.doesNotReject(async () => { r = await resumo(ctxResumo(w)); }, 'a exceção não vaza como 500');
  assert.equal(r.status, 503);
  assert.equal(r.body.error, 'leitura_incompleta');
});

test('mês fechado: devolve o retrato congelado, não o recálculo', async () => {
  const w = mundo();
  const antes = (await resumo(ctxResumo(w))).body;
  const f = await fechar(contexto({ method: 'POST', params: { month: MES, acao: 'close' }, body: { reason: 'folha' }, models: w }));
  assert.equal(f.status, 200);
  w.StaffProfile.rows.find((p) => p.id === 'b').hourly_rate = 400;
  const depois = (await resumo(ctxResumo(w))).body;
  assert.equal(depois.congelado, true);
  assert.equal(depois.custo_total, antes.custo_total);
  assert.equal(depois.custo_extras, antes.custo_extras);
});

test('sentinela: 15 casos', () => {});
