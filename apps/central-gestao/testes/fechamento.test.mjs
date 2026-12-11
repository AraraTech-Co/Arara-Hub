// Onda 2 · M2: regras do formulário (próximo passo e evidência), as mesmas do servidor.
//   node --test apps/central-gestao/testes/fechamento.test.mjs   (Node 26 lê o .ts sem build)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faltaEvidencia, moverPedeEvidencia, passoDoForm, semPasso } from '../src/lib/fechamento.ts';

const P = (t, r = '', d = '') => ({ passo_texto: t, passo_resp: r, passo_data: d });

test('passo: sem texto é null; com texto leva quem e data, vazio vira null', () => {
  assert.equal(passoDoForm(P('   ', 'b', '2026-12-20')), null);
  assert.deepEqual(passoDoForm(P('Ligar', 'b', '2026-12-20')), { texto: 'Ligar', responsavel_id: 'b', data: '2026-12-20' });
  assert.deepEqual(passoDoForm(P('Ligar')), { texto: 'Ligar', responsavel_id: null, data: null });
});

test('corpo: tira os campos soltos; põe o objeto só se o passo mudou', () => {
  const d1 = semPasso({ titulo: 'x', passo_texto: 'a', passo_resp: '', passo_data: '' }, P('a'), true);
  assert.deepEqual(d1, { titulo: 'x', proximo_passo: { texto: 'a', responsavel_id: null, data: null } });
  const d2 = semPasso({ titulo: 'x', passo_texto: 'a' }, P('a'), false);
  assert.deepEqual(d2, { titulo: 'x' });
  const d3 = semPasso({ passo_texto: '' }, P(''), true);
  assert.deepEqual(d3, { proximo_passo: null }, 'apagar o texto limpa o passo');
});

test('evidência: exigida ao concluir cartão novo ou aberto; não fora do Concluído', () => {
  assert.equal(faltaEvidencia({ status: 'concluido', evidencia: '' }, null), true);
  assert.equal(faltaEvidencia({ status: 'concluido', evidencia: '  ' }, { status: 'em_andamento', evidencia: null }), true);
  assert.equal(faltaEvidencia({ status: 'concluido', evidencia: 'ok' }, { status: 'em_andamento', evidencia: null }), false);
  assert.equal(faltaEvidencia({ status: 'aguardando', evidencia: '' }, { status: 'concluido', evidencia: 'x' }), false);
});

test('evidência: apagar a de um concluído é barrado; legado sem evidência edita sem ela', () => {
  assert.equal(faltaEvidencia({ status: 'concluido', evidencia: '' }, { status: 'concluido', evidencia: 'x' }), true);
  assert.equal(faltaEvidencia({ status: 'concluido', evidencia: '' }, { status: 'concluido', evidencia: null }), false);
});

test('quadro: mover para Concluído sem evidência pede a evidência; com ela, ou para outra coluna, move', () => {
  assert.equal(moverPedeEvidencia({ evidencia: null }, 'concluido'), true);
  assert.equal(moverPedeEvidencia({ evidencia: 'ok' }, 'concluido'), false);
  assert.equal(moverPedeEvidencia({ evidencia: null }, 'aguardando'), false);
});

test('sentinela: 6 casos', () => {});
