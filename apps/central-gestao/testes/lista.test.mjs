// Onda 3, fatia 3: número do Resumo que abre a lista.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { avisoDoEstado, avisoFaltou, avisoMudou, enderecoDaLista, juntar, linhaDe, pedidoDaUrl } from '../src/lib/lista.ts';
import { nomeMes } from '../src/lib/nomes.ts';

const num = (x = {}) => ({ metric_key: 'kanban.vencidos', value: 12, tem_lista: true, period_start: null, ...x });
const nomeDe = (id) => (id ? `Nome de ${id}` : 'Sem responsável');

test('endereço da lista: só de número publicado que tem lista; mês só no que é do período', () => {
  assert.equal(enderecoDaLista(num()), '/?lista=kanban.vencidos&n=12');
  assert.equal(enderecoDaLista(num({ value: 0 })), '/?lista=kanban.vencidos&n=0');
  assert.equal(enderecoDaLista(num({ metric_key: 'kanban.concluidos_periodo', period_start: '2026-11-01' })), '/?lista=kanban.concluidos_periodo&mes=2026-11&n=12');
  assert.equal(enderecoDaLista(num({ tem_lista: false })), null);
  assert.equal(enderecoDaLista(num({ tem_lista: undefined })), null, 'API de antes não manda o campo');
  assert.equal(enderecoDaLista(num({ value: null })), null);
});

test('o endereço volta a ser o mesmo pedido', () => {
  const url = enderecoDaLista(num({ metric_key: 'tickets.criados_periodo', period_start: '2026-11-01' }));
  assert.deepEqual(pedidoDaUrl(url.slice(1)), { indicador: 'tickets.criados_periodo', mes: '2026-11', antes: 12 });
  assert.deepEqual(pedidoDaUrl('?lista=dev.ativos'), { indicador: 'dev.ativos', mes: '', antes: null });
  assert.deepEqual(pedidoDaUrl('?lista=dev.ativos&mes=11/2026&n=-1'), { indicador: 'dev.ativos', mes: '', antes: null });
  for (const s of ['', '?x=1', '?lista=', '?lista=<b>', '?lista=dev', '?c=abc']) assert.equal(pedidoDaUrl(s), null, s);
});

test('aviso quando o número mudou desde o clique', () => {
  assert.equal(avisoMudou(12, 13), 'O Resumo mostrava 12; agora são 13.');
  assert.equal(avisoMudou(0, 1), 'O Resumo mostrava 0; agora é 1.');
  for (const [a, t] of [[12, 12], [0, 0], [null, 3], [3, null]]) assert.equal(avisoMudou(a, t), null);
});

test('fim das páginas com linha faltando avisa', () => {
  assert.equal(avisoFaltou(63, { total: 64, proximo_offset: null }), 'A base mudou durante a leitura: a tela mostra 63 de 64. Use “Atualizar” para ler de novo.');
  assert.equal(avisoFaltou(50, { total: 64, proximo_offset: 50 }), null, 'ainda há página');
  assert.equal(avisoFaltou(64, { total: 64, proximo_offset: null }), null);
  assert.equal(avisoFaltou(0, { total: null, proximo_offset: null }), null);
  const tela = fs.readFileSync(new URL('../src/Lista.tsx', import.meta.url), 'utf8');
  assert.match(tela, /const faltou = dados && avisoFaltou\(itens\.length, dados\)/);
  assert.match(tela, /\{faltou && /);
});

test('lista que não veio diz por quê', () => {
  assert.equal(avisoDoEstado({ state: 'ok', reason_code: null }), null);
  assert.match(avisoDoEstado({ state: 'sem_permissao', reason_code: 'sem_permissao' }), /Sem permissão na origem.*suporte/);
  assert.match(avisoDoEstado({ state: 'sem_configuracao', reason_code: 'fonte_nao_configurada' }), /ainda não está disponível/);
  assert.match(avisoDoEstado({ state: 'erro', reason_code: 'leitura_incompleta' }), /não terminou/);
  assert.match(avisoDoEstado({ state: 'erro', reason_code: 'falha_leitura' }), /Não foi possível/);
  assert.match(avisoDoEstado({ state: 'erro', reason_code: null }), /Não foi possível/);
});

test('mostrar mais junta sem repetir', () => {
  const i = (tipo, id) => ({ tipo, id });
  assert.deepEqual(juntar([i('tck', '1'), i('tck', '2')], [i('tck', '2'), i('dev', '2'), i('tck', '3')]).map((x) => x.tipo + x.id), ['tck1', 'tck2', 'dev2', 'tck3']);
  assert.equal(juntar([i('cartao', '1')], [i('cartao', '1')]).length, 1, 'vale para qualquer tipo');
});

const portal = (x = {}) => ({ tipo: 'dev', id: 'd1', codigo: 'DEV-00010', titulo: 'Ajuste', status_nome: 'Pausado', responsavel: 'Ana', previsao: '2026-12-01', criado_em: '2026-11-02T12:00:00.000Z', atualizado_em: '2026-12-10T13:30:00.000Z', url: 'https://x.test/', ...x });
const semVirgula = (l) => l.meta.map((m) => m.replace(',', ''));
test('linha do Portal', () => {
  const l = linhaDe(portal(), 'dev.ativos', nomeDe);
  assert.deepEqual([l.codigo, l.titulo, l.url], ['DEV-00010', 'Ajuste', 'https://x.test/']);
  assert.deepEqual(semVirgula(l), ['Pausado', 'Ana', 'Previsão 01/12/2026', 'Atualizado em 10/12/2026 10:30']);
  assert.deepEqual(semVirgula(linhaDe(portal({ tipo: 'tck', previsao: null, responsavel: null }), 'tickets.criados_periodo', nomeDe)), ['Pausado', 'Sem responsável', 'Criado em 02/11/2026 09:00']);
  const vazia = linhaDe(portal({ titulo: null, status_nome: null, responsavel: null, previsao: null, atualizado_em: null, url: null }), 'dev.ativos', nomeDe);
  assert.deepEqual([vazia.titulo, vazia.meta, vazia.url], ['Sem título', ['Sem responsável'], null]);
});

test('linha do cartão e do marketing', () => {
  const c = { tipo: 'cartao', id: 'c', registro: { titulo: 'T', status: 'concluido', responsavel_id: 'a', prazo: '2026-12-01', concluido_em: '2026-12-02T12:00:00.000Z', alterado_em: '2026-12-03T12:00:00.000Z' } };
  assert.deepEqual(semVirgula(linhaDe(c, 'kanban.concluidos_periodo', nomeDe)), ['Concluído', 'Nome de a', 'Prazo 01/12/2026', 'Concluído em 02/12/2026 09:00', 'Atualizado em 03/12/2026 09:00']);
  const m = (x) => ({ tipo: 'marketing', id: 'm', registro: { titulo: 'M', status: 'planejado', responsavel_id: null, data_referencia: '2026-11-10', criado_em: '2026-10-01T12:00:00.000Z', ...x } });
  assert.deepEqual(semVirgula(linhaDe(m(), 'marketing.nao_concluidos', nomeDe)), ['Planejado', 'Sem responsável', 'Ref. 10/11/2026']);
  assert.deepEqual(semVirgula(linhaDe(m({ data_referencia: null }), 'x', nomeDe)), ['Planejado', 'Sem responsável', 'Criado em 01/10/2026 09:00']);
});

test('nome do mês', () => {
  assert.equal(nomeMes('2026-01'), 'janeiro de 2026');
  assert.equal(nomeMes('2026-12'), 'dezembro de 2026');
});

// A ligação das telas não roda aqui; o texto do código garante que ela existe (a tela foi usada em laboratório).
test('ligação: o Resumo usa o endereço da lista e o App abre por ele', () => {
  const ler = (f) => fs.readFileSync(new URL('../src/' + f, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  const r = ler('Resumo.tsx');
  assert.match(r, /const lista = enderecoDaLista\(i\)/);
  assert.match(r, /\{lista \? \(\s*<a [^>]*href=\{lista\} target="_blank"/);
  const a = ler('App.tsx');
  assert.match(a, /useState\(\(\) => pedidoDaUrl\(window\.location\.search\)\)/);
  assert.match(a, /useState<Aba>\(pedido \? 'lista' : 'resumo'\)/);
  assert.match(a, /if \(aba === 'lista'\) window\.history\.replaceState\(null, '', '\/'\)/);
});
