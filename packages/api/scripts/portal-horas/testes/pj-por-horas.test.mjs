// PJ a partir de nov/2026: todo PJ é pago por hora. Base = horas normais
// aprovadas × valor hora arredondado em centavos (2.400 ÷ 168 → 14,29), sem
// teto na meta; o mesmo valor hora vale para extra, atendimento e prontidão.
// Antes disso, e para CLT sempre, base = salário mensal e valor hora exato.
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
async function fin(mes, lancamentos, feriados = []) {
  const r = await financeiro(
    contexto({
      query: { month: mes },
      models: { StaffProfile: tabela(PERFIS), HourEntries: tabela(lancamentos), Holidays: tabela(feriados.map((date, i) => ({ id: 'f' + i, date }))) },
    }),
  );
  assert.equal(r.status, 200);
  const linha = (id) => r.body.rows.find((x) => x.userId === id);
  return { linha, totals: r.body.totals };
}

// Novembro/2026 com os feriados de 02/11 e 20/11: 19 dias úteis, meta de 152 h.
const FERIADOS_NOV = ['2026-11-02', '2026-11-20'];

test('PJ mensal: base = horas normais × 14,29 (118,5 h → R$ 1.693,37), a meta não muda a conta', async () => {
  const { linha } = await fin('2026-11', normais('pjm', '2026-11', 7110), FERIADOS_NOV);
  const l = linha('pjm');
  assert.equal(l.normalHours, 118.5);
  assert.equal(l.expectedHours, 152);
  assert.equal(l.basePayment, 1693.37); // 118,5 × 14,29 = 1693,365 → meio para cima
  assert.equal(l.totalCost, 1693.37);
  assert.equal(l.basePorHoras, true);
  assert.equal(l.monthlyRate, 2400); // o salário cadastrado continua informado
  assert.equal(l.referenceHourlyRate, 14.29);
});

test('PJ que cumpre a meta de um mês curto recebe as horas, não o salário cheio', async () => {
  const { linha } = await fin('2026-11', normais('pjm', '2026-11', 152 * 60), FERIADOS_NOV);
  assert.equal(linha('pjm').basePayment, 2172.08); // 152 × 14,29
});

test('PJ acima da meta recebe todas as horas (sem teto)', async () => {
  const { linha } = await fin('2026-12', normais('pjm', '2026-12', 184 * 60));
  assert.equal(linha('pjm').expectedHours, 184);
  assert.equal(linha('pjm').basePayment, 2629.36); // 184 × 14,29
  const acima = await fin('2026-11', normais('pjm', '2026-11', 180 * 60), FERIADOS_NOV);
  assert.equal(acima.linha('pjm').basePayment, 2572.2); // 180 × 14,29
});

test('plantão como o do Alexandre: prontidão a 30% na janela inteira e atendimento a 100% por cima', async () => {
  const bip = (id, tipo, date, ini, fim, min) => ({ id, user_id: 'pjm', date, start_time: ini, end_time: fim, hour_type: tipo, duration_minutes: min, status: 'APPROVED' });
  const l = [
    ...normais('pjm', '2026-11', 7110),
    bip('s1', 'BIP_STANDBY', '2026-11-22', '08:00', '22:00', 840),
    bip('a1', 'BIP_ATTENDANCE', '2026-11-22', '08:00', '14:51', 411),
  ];
  const { linha } = await fin('2026-11', l, FERIADOS_NOV);
  const p = linha('pjm');
  assert.equal(p.standbyMinutes, 840);
  assert.equal(p.attendanceMinutes, 411);
  // 14 h × 14,29 × 0,3 = 60,018 → 60,02; 411 min × 14,29 ÷ 60 = 97,886… → 97,89
  assert.equal(p.totalCost, Math.round((1693.37 + 60.02 + 97.89) * 100) / 100);
});

test('mês inteiro do Alexandre: 108 h de prontidão e 26h47 de atendimento', async () => {
  const l = [
    ...normais('pjm', '2026-11', 7110),
    { id: 's', user_id: 'pjm', date: '2026-11-01', hour_type: 'BIP_STANDBY', duration_minutes: 6480, status: 'APPROVED' },
    { id: 'a', user_id: 'pjm', date: '2026-11-01', hour_type: 'BIP_ATTENDANCE', duration_minutes: 1607, status: 'APPROVED' },
  ];
  const { linha } = await fin('2026-11', l, FERIADOS_NOV);
  // 1693,37 + 382,73 (1607 min × 14,29 ÷ 60) + 463,00 (108 × 14,29 × 0,3)
  assert.equal(linha('pjm').totalCost, 2539.1);
});

test('PJ por hora: base = horas normais × valor hora cadastrado', async () => {
  const { linha } = await fin('2026-11', normais('pjh', '2026-11', 600), FERIADOS_NOV);
  assert.equal(linha('pjh').basePayment, 400);
  assert.equal(linha('pjh').totalCost, 400);
});

test('PJ sem nenhuma hora normal no mês: base zero', async () => {
  const { linha } = await fin('2026-11', [normal('x', 'clt', '2026-11-03', 60)]);
  assert.equal(linha('pjm').basePayment, 0);
});

test('antes de novembro/2026 o PJ segue com o salário mensal e o valor hora exato', async () => {
  const l = [
    ...normais('pjm', '2026-10', 7110),
    { id: 's', user_id: 'pjm', date: '2026-10-01', hour_type: 'BIP_STANDBY', duration_minutes: 6480, status: 'APPROVED' },
  ];
  const { linha } = await fin('2026-10', l);
  assert.equal(linha('pjm').basePayment, 2400);
  assert.equal(linha('pjm').basePorHoras, false);
  assert.equal(linha('pjm').totalCost, 2862.86); // prontidão 108 × 2400 ÷ 168 × 0,3 = 462,857…
});

test('CLT segue com o salário mensal, com qualquer quantidade de horas', async () => {
  const { linha } = await fin('2026-11', normais('clt', '2026-11', 60));
  assert.equal(linha('clt').basePayment, 6000);
  assert.equal(linha('clt').basePorHoras, false);
});

test('hora normal pendente do PJ entra no custo pendente, não na base', async () => {
  const l = [...normais('pjm', '2026-11', 600), normal('pend', 'pjm', '2026-11-25', 120, 'PENDING')];
  const { linha } = await fin('2026-11', l, FERIADOS_NOV);
  assert.equal(linha('pjm').basePayment, 142.9); // 10 × 14,29
  assert.equal(linha('pjm').pendingIncrementalCost, 28.58); // 2 × 14,29
});

test('totais somam a base paga de cada um', async () => {
  const { totals } = await fin('2026-11', [...normais('pjm', '2026-11', 7110), ...normais('pjh', '2026-11', 600)]);
  assert.equal(totals.basePayment, Math.round((1693.37 + 400 + 6000) * 100) / 100);
  assert.equal(totals.totalCost, totals.basePayment);
});

test('hora extra do PJ não entra na base: vai no incremental pelo mesmo 14,29', async () => {
  const l = [...normais('pjm', '2026-11', 600), { id: 'ex', user_id: 'pjm', date: '2026-11-21', start_time: '18:00', end_time: '19:00', hour_type: 'EXTRA', duration_minutes: 60, status: 'APPROVED' }];
  const { linha } = await fin('2026-11', l, FERIADOS_NOV);
  const p = linha('pjm');
  assert.equal(p.basePayment, 142.9);
  assert.equal(p.incrementalTotal, 14.29);
  assert.equal(p.totalCost, 157.19);
});

test('salário que não divide em centavos: 5.200 ÷ 168 = 30,952… → 30,95', async () => {
  const perfis = [{ id: 'e', role: 'user', email: 'e@x', contract_type: 'PJ', rate_type: 'monthly', monthly_rate: 5200 }];
  const r = await financeiro(contexto({ query: { month: '2026-11' }, models: { StaffProfile: tabela(perfis), HourEntries: tabela(normais('e', '2026-11', 152 * 60)), Holidays: tabela([]) } }));
  const l = r.body.rows.find((x) => x.userId === 'e');
  assert.equal(l.referenceHourlyRate, 30.95);
  assert.equal(l.basePayment, 4704.4); // 152 × 30,95 (com o valor exato daria 4.704,76)
});
