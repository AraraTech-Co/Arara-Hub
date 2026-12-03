// Trilha de revisão de um lançamento.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linhasDoHistorico } from './historico-revisao.js';

test('review_history vira linhas em ordem de tempo, com mensagem só quando há texto', () => {
  const l = linhasDoHistorico({
    reviewHistory: [
      { at: '2026-11-12T10:00:00Z', action: 'CONTEST', actorName: 'Ana', message: '  confira o chamado 12  ' },
      { at: '2026-11-11T09:00:00Z', action: 'REJECT', actorName: 'Gestor', message: 'sem chamado' },
      { at: '2026-11-13T08:00:00Z', action: 'APPROVE', actorName: 'Gestor', message: null },
      { at: '2026-11-13T09:00:00Z', action: 'adjust', actorName: 'Gestor', message: '   ' },
    ],
  });
  assert.deepEqual(l, [
    { at: '2026-11-11T09:00:00Z', acao: 'REJECT', quem: 'Gestor', mensagem: 'sem chamado' },
    { at: '2026-11-12T10:00:00Z', acao: 'CONTEST', quem: 'Ana', mensagem: 'confira o chamado 12' },
    { at: '2026-11-13T08:00:00Z', acao: 'APPROVE', quem: 'Gestor', mensagem: null },
    { at: '2026-11-13T09:00:00Z', acao: 'ADJUST', quem: 'Gestor', mensagem: null },
  ]);
});

test('aceita snake_case e mantém a ordem gravada quando o horário empata', () => {
  const l = linhasDoHistorico({
    review_history: [
      { at: '2026-11-11T09:00:00Z', action: 'REJECT', actorName: 'G' },
      { at: '2026-11-11T09:00:00Z', action: 'ACCEPT_REJECTION', actorName: 'A' },
    ],
  });
  assert.deepEqual(l.map((x) => x.acao), ['REJECT', 'ACCEPT_REJECTION']);
});

test('lançamento antigo, só com rejection_history, mostra as rejeições', () => {
  const l = linhasDoHistorico({ rejection_history: [{ date: '2026-09-01T10:00:00Z', reason: 'duplicado', manager: 'Gestor' }] });
  assert.deepEqual(l, [{ at: '2026-09-01T10:00:00Z', acao: 'REJECT', quem: 'Gestor', mensagem: 'duplicado' }]);
});

test('com review_history, rejection_history não duplica as rejeições', () => {
  const l = linhasDoHistorico({
    reviewHistory: [{ at: '2026-11-11T09:00:00Z', action: 'REJECT', actorName: 'G', message: 'x' }],
    rejectionHistory: [{ date: '2026-11-11T09:00:00Z', reason: 'x', manager: 'G' }],
  });
  assert.equal(l.length, 1);
});

test('sem trilha, ou com lixo na trilha: lista vazia ou só os itens válidos', () => {
  assert.deepEqual(linhasDoHistorico({}), []);
  assert.deepEqual(linhasDoHistorico(null), []);
  assert.equal(linhasDoHistorico({ reviewHistory: [null, 'x', { at: '2026-01-01', action: 'APPROVE' }] }).length, 1);
});

test('trilha nova vazia com rejeições antigas: mostra as rejeições', () => {
  const l = linhasDoHistorico({ reviewHistory: [], rejectionHistory: [{ date: '2026-09-02T10:00:00Z', reason: 'sem chamado', manager: 'G' }] });
  assert.deepEqual(l.map((x) => [x.acao, x.mensagem]), [['REJECT', 'sem chamado']]);
});
