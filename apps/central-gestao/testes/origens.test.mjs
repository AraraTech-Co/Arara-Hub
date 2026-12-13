// Onda 3: situação do vínculo na origem, no formulário.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chave, codigoDiverge, codigoPadrao, consulta, idDoLink, pedidoDe, situacoes, textoSituacao } from '../src/lib/origens.ts';

const S = 'https://suporte.arara-tech.com/admin/';
const L = (tipo, codigo = '', url = '') => ({ tipo, codigo, url });
const item = (m = {}) => ({ pedido: { codigo: 'TCK001002', id: null }, estado: 'ok', tipo: 'tck', id: 't1', codigo: 'TCK001002', url: S + 'tickets/view/?id=t1', status_nome: 'Em Atendimento', responsavel: 'Ana', prazo: { data: '2026-12-16T01:00:00.000Z', fonte: 'sla' }, ...m });
const LIDO = '2026-12-13T13:32:00.000Z';

test('código no formato do Portal', () => {
  for (const [a, b] of [['tck1002', 'TCK001002'], [' TCK-001002 ', 'TCK001002'], ['dev-194', 'DEV-00194'], ['DEV00194', 'DEV-00194'], ['DEV-123456', 'DEV-123456']]) assert.equal(codigoPadrao(a), b, a);
  for (const a of ['', '1002', 'TCK', 'PRJ-004', 'TCK1x', 'DEV-1234567890', 'xTCK1']) assert.equal(codigoPadrao(a), null, a);
});

test('id só de link de chamado ou cartão do Portal', () => {
  for (const u of ['tickets/view/?id=a_1-B', 'tickets/view?x=1&id=a_1-B', 'kanban-dev/?q=x&cardId=a_1-B']) assert.equal(idDoLink(S + u), 'a_1-B', u);
  for (const u of ['', 'x', S + 'tickets/view/', S + 'kanban-dev/?id=a', S + 'tickets/view/?cardId=a', S + 'projetos/ver/?id=a', S + 'tickets/view/?id=a%20b', 'http://suporte.arara-tech.com/admin/tickets/view/?id=a', 'https://x.test/admin/tickets/view/?id=a', 'https://u@suporte.arara-tech.com/admin/tickets/view/?id=a']) assert.equal(idDoLink(u), null, u);
});

test('o pedido segue o link que o botão abre; sem ele, o código; só chamado e Dev', () => {
  assert.deepEqual(pedidoDe(L('tck', 'TCK1', S + 'tickets/view/?id=t9')), { id: 't9' });
  assert.deepEqual(pedidoDe(L('dev', 'dev1', 'https://x.test')), { codigo: 'DEV-00001' });
  assert.equal(pedidoDe(L('tck', 'qualquer')), null);
  assert.equal(pedidoDe(L('externo', 'TCK1', S + 'tickets/view/?id=t9')), null);
});

test('consulta: sem repetir, até 20', () => {
  assert.equal(consulta([{ codigo: 'TCK1' }, { id: 'a' }, { id: 'a' }, { codigo: 'DEV-1' }]), 'codigos=TCK1,DEV-1&ids=a');
  assert.equal(consulta([{ id: 'a' }]), 'ids=a');
  assert.equal(consulta(Array.from({ length: 30 }, (_, i) => ({ id: 'i' + i }))).split(',').length, 20);
});

test('cada pedido recebe a sua situação ou o motivo', () => {
  const ps = [{ codigo: 'TCK001002' }, { id: 'n' }, { codigo: 'TCK000002' }, { id: 'faltou' }];
  const s = situacoes(ps, { state: 'ok', lido_em: LIDO, itens: [{ pedido: { codigo: null, id: 'n' }, estado: 'nao_encontrado' }, { pedido: { codigo: 'TCK000002', id: null }, estado: 'ambiguo' }, item()] });
  assert.equal(s[chave(ps[0])].item?.id, 't1');
  assert.equal(s['id:n'].aviso, 'Não encontrado na origem.');
  assert.match(s['codigo:TCK000002'].aviso, /Mais de um registro/);
  assert.match(s['id:faltou'].aviso, /Não foi possível/);
});

test('consulta que não deu certo: motivo, e nunca situação', () => {
  const p = [{ id: 't1' }];
  const aviso = (r) => situacoes(p, r)['id:t1'].aviso;
  assert.match(aviso(null), /Não foi possível/);
  assert.match(aviso({ state: 'erro', lido_em: LIDO, itens: [item({ pedido: { id: 't1', codigo: null } })] }), /Não foi possível/);
  assert.match(aviso({ state: 'sem_permissao', lido_em: LIDO, itens: [] }), /não permite/);
  assert.match(aviso({ state: 'sem_configuracao', lido_em: LIDO, itens: [] }), /ainda não está disponível/);
});

test('texto da situação, com dia e hora de São Paulo', () => {
  const t = (m) => textoSituacao({ item: item(m), lido_em: LIDO });
  assert.equal(t(), 'Em Atendimento · Ana · prazo 15/12/2026 · lido às 10:32');
  assert.match(t({ responsavel: null }), / · sem responsável · /);
  assert.match(t({ prazo: { data: '2026-12-20', fonte: 'previsao' } }), / · prazo 20\/12\/2026 · /);
  assert.match(t({ prazo: { data: null, fonte: 'asap' } }), / · ASAP · /);
  assert.match(t({ prazo: { data: null, fonte: 'indisponivel' } }), / · prazo indisponível · /);
  assert.match(t({ prazo: { data: null, fonte: null } }), / · sem prazo · /);
});

test('avisa quando o código escrito não é o do link', () => {
  const s = { item: item(), lido_em: LIDO };
  assert.equal(codigoDiverge(L('tck', 'tck1002'), s), null);
  assert.equal(codigoDiverge(L('tck', ''), s), null);
  assert.equal(codigoDiverge(L('tck', 'TCK5'), undefined), null);
  assert.equal(codigoDiverge(L('tck', 'TCK5'), { aviso: 'x' }), null);
  assert.equal(codigoDiverge(L('tck', 'TCK5'), s), 'O link é de TCK001002, não de TCK5.');
});

test('sentinela: 9 casos', () => {});
