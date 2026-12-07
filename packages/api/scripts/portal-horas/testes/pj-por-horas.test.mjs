// PJ a partir de nov/2026: base = horas normais aprovadas × valor hora (sem
// teto na meta). Antes disso, e para CLT sempre, base = salário mensal.
// Handler do Financeiro carregado do routes.generated.ts. Massa SINTÉTICA.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregarHandler } from './_carregar.mjs';
import { tabela, contexto } from './_fakes.mjs';

const financeiro = carregarHandler('GET', '/finance/investment-calculator');

function normal(id, u, date, minutos, status = 'APPROVED') {
  return { id, user_id: u, date, hour_type: 'NORMAL', duration_minutes: minutos, status };
}
/** Lançamentos normais de `total` minutos no mês, em blocos de 8h. */
function normais(u, mes, total, status) {
  const l = [];
  let resto = total;
  let dia = 1;
  while (resto > 0) {
    const m = Math.min(480, resto);
    l.push(normal(`${u}-${mes}-${dia}`, u, `${mes}-${String(dia).padStart(2, '0')}`, m, status));
    resto -= m;
    dia += 1;
  }
  return l;
}
const PERFIS = [
  { id: 'adm', role: 'admin', email: 'adm@x' },
  { id: 'pjm', role: 'user', email: 'pjm@x', full_name: 'PJ Mensal', contract_type: 'PJ', rate_type: 'monthly', monthly_rate: 2400 },
  { id: 'pjh', role: 'user', email: 'pjh@x', full_name: 'PJ Hora', contract_type: 'PJ', rate_type: 'hourly', hourly_rate: 40 },
  { id: 'clt', role: 'user', email: 'clt@x', full_name: 'CLT', contract_type: 'CLT', rate_type: 'monthly', monthly_rate: 6000 },
];
async function fin(mes, lancamentos) {
  const r = await financeiro(
    contexto({ query: { month: mes }, models: { StaffProfile: tabela(PERFIS), HourEntries: tabela(lancamentos), Holidays: tabela([]) } }),
  );
  assert.equal(r.status, 200);
  const linha = (id) => r.body.rows.find((x) => x.userId === id);
  return { linha, totals: r.body.totals };
}

test('PJ mensal em novembro: base = horas normais × salário ÷ 168 (118,5 h → R$ 1.692,86)', async () => {
  const { linha } = await fin('2026-11', normais('pjm', '2026-11', 7110));
  const l = linha('pjm');
  assert.equal(l.normalHours, 118.5);
  assert.equal(l.basePayment, 1692.86); // 7110 min × 2400 ÷ (168 × 60) = 1692,857…
  assert.equal(l.totalCost, 1692.86);
  assert.equal(l.basePorHoras, true);
  assert.equal(l.monthlyRate, 2400); // o salário cadastrado continua informado
});

test('PJ acima da meta recebe todas as horas (sem teto)', async () => {
  const { linha } = await fin('2026-11', normais('pjm', '2026-11', 180 * 60));
  assert.equal(linha('pjm').basePayment, 2571.43); // 180 × 14,2857…
});

test('PJ por hora: base = horas normais × valor hora cadastrado', async () => {
  const { linha } = await fin('2026-11', normais('pjh', '2026-11', 600));
  assert.equal(linha('pjh').basePayment, 400);
  assert.equal(linha('pjh').totalCost, 400);
});

test('PJ sem nenhuma hora normal no mês: base zero', async () => {
  const { linha } = await fin('2026-11', [normal('x', 'clt', '2026-11-03', 60)]);
  assert.equal(linha('pjm').basePayment, 0);
});

test('antes de novembro/2026 o PJ segue com o salário mensal', async () => {
  const { linha } = await fin('2026-10', normais('pjm', '2026-10', 7110));
  assert.equal(linha('pjm').basePayment, 2400);
  assert.equal(linha('pjm').basePorHoras, false);
});

test('CLT segue com o salário mensal, com qualquer quantidade de horas', async () => {
  const { linha } = await fin('2026-11', normais('clt', '2026-11', 60));
  assert.equal(linha('clt').basePayment, 6000);
  assert.equal(linha('clt').basePorHoras, false);
});

test('hora normal pendente do PJ entra no custo pendente, não na base', async () => {
  const l = [...normais('pjm', '2026-11', 600), normal('pend', 'pjm', '2026-11-20', 120, 'PENDING')];
  const { linha } = await fin('2026-11', l);
  assert.equal(linha('pjm').basePayment, 142.86); // 600 min
  assert.equal(linha('pjm').pendingIncrementalCost, 28.57); // 120 min × 14,2857…
});

test('totais somam a base paga de cada um', async () => {
  const { totals } = await fin('2026-11', [...normais('pjm', '2026-11', 7110), ...normais('pjh', '2026-11', 600)]);
  assert.equal(totals.basePayment, 1692.86 + 400 + 6000);
  assert.equal(totals.totalCost, 1692.86 + 400 + 6000);
});

test('hora extra do PJ não entra na base: vai só no incremental', async () => {
  const l = [...normais('pjm', '2026-11', 600), { id: 'ex', user_id: 'pjm', date: '2026-11-21', start_time: '18:00', end_time: '20:00', hour_type: 'EXTRA', duration_minutes: 120, status: 'APPROVED' }];
  const { linha } = await fin('2026-11', l);
  const p = linha('pjm');
  assert.equal(p.basePayment, 142.86); // só as 10 h normais
  assert.ok(p.incrementalTotal > 0);
  assert.equal(p.totalCost, Math.round((p.basePayment + p.incrementalTotal) * 100) / 100);
});
