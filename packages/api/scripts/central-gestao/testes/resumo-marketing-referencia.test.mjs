// Onda 1 · M8: "Registros de referência no período" conta pelo mês da data de referência.
// Registro sem data de referência (antigo) usa o dia da criação no fuso de São Paulo.
//   CG_SEM_PG=1 node --test packages/api/scripts/central-gestao/testes/resumo-marketing-referencia.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mundo, A } from './_camada.mjs';

let n = 0;
function reg(w, campos) {
  n += 1;
  w.models.RegistroMarketing.inserirCru('pk-mkt-' + n, {
    id: 'mkt-' + n, titulo: 'R' + n, descricao: null, status: 'concluido', responsavel_id: null, data_referencia: null,
    criado_por: A, criado_em: '2026-11-10T12:00:00.000Z', alterado_por: A, alterado_em: '2026-11-10T12:00:00.000Z', versao: 1, ...campos,
  });
}
const criados = async (w, mes) => {
  const r = await w.chamar('GET', '/resumo', { query: { mes } });
  assert.equal(r.status, 200);
  const area = r.body.areas.find((a) => a.area_key === 'marketing');
  return area.indicadores.find((i) => i.metric_key === 'marketing.criados_periodo');
};

test('registro criado em novembro com referência em outubro conta em outubro, não em novembro', async () => {
  const w = mundo();
  reg(w, { data_referencia: '2026-10-20', criado_em: '2026-11-03T12:00:00.000Z' });
  assert.equal((await criados(w, '2026-10')).value, 1);
  assert.equal((await criados(w, '2026-11')).value, 0);
});

test('sem data de referência: vale o dia da criação em São Paulo (virada do mês)', async () => {
  const w = mundo();
  reg(w, { data_referencia: null, criado_em: '2026-12-01T02:30:00.000Z' }); // 30/11 23:30 em SP
  assert.equal((await criados(w, '2026-11')).value, 1);
  assert.equal((await criados(w, '2026-12')).value, 0);
});

test('referência nos limites do mês: dia 1 entra, dia 1 do mês seguinte não', async () => {
  const w = mundo();
  reg(w, { data_referencia: '2026-11-01' });
  reg(w, { data_referencia: '2026-11-30' });
  reg(w, { data_referencia: '2026-12-01' });
  assert.equal((await criados(w, '2026-11')).value, 2);
});

test('data de referência fora do formato cai no dia da criação', async () => {
  const w = mundo();
  reg(w, { data_referencia: 'ontem', criado_em: '2026-11-10T12:00:00.000Z' });
  assert.equal((await criados(w, '2026-11')).value, 1);
});

test('rótulo e universo dizem que a conta é pela referência', async () => {
  const w = mundo();
  const i = await criados(w, '2026-11');
  assert.equal(i.label, 'Registros de referência no período');
  assert.match(i.universe ?? i.universo ?? '', /data de referência/);
});

test('sentinela: 6 casos', () => {});
