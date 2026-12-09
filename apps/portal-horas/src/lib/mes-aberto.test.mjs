// O botão "Fechar mês" só aparece quando o mês já terminou em São Paulo. node --test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mesTerminou, mesAtualSaoPaulo, ultimoDiaDoMes } from './mes-aberto.js';

test('dezembro/2026 fica aberto de 01/12 a 31/12, inclusive no fim do dia 31 em São Paulo', () => {
  assert.equal(mesTerminou('2026-12', new Date('2026-12-01T03:00:00Z')), false); // 01/12 00:00 SP
  assert.equal(mesTerminou('2026-12', new Date('2026-12-09T15:00:00Z')), false);
  assert.equal(mesTerminou('2026-12', new Date('2027-01-01T02:59:00Z')), false); // 31/12 23:59 SP
  assert.equal(mesTerminou('2026-12', new Date('2027-01-01T03:00:00Z')), true); // 01/01 00:00 SP
});

test('meses anteriores já terminaram; meses futuros não', () => {
  const agora = new Date('2026-12-09T15:00:00Z');
  assert.equal(mesTerminou('2026-11', agora), true);
  assert.equal(mesTerminou('2026-10', agora), true);
  assert.equal(mesTerminou('2027-01', agora), false);
  assert.equal(mesTerminou('', agora), false);
});

test('mês atual em São Paulo, não em UTC', () => {
  assert.equal(mesAtualSaoPaulo(new Date('2027-01-01T01:00:00Z')), '2026-12'); // 31/12 22:00 SP
});

test('último dia do mês', () => {
  assert.equal(ultimoDiaDoMes('2026-12'), '31/12/2026');
  assert.equal(ultimoDiaDoMes('2026-11'), '30/11/2026');
  assert.equal(ultimoDiaDoMes('2028-02'), '29/02/2028');
});
