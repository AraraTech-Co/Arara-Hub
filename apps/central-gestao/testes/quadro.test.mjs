// Onda 1 · B1: o cartão salvo entra no quadro antes da recarga, respeitando os filtros.
//   node --test apps/central-gestao/testes/quadro.test.mjs   (Node 26 lê o .ts sem build)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aplicarSalvo, passaNosFiltros } from '../src/lib/quadro.ts';

const C = (id, campos = {}) => ({
  id, titulo: 'Cartão ' + id, descricao: null, status: 'para_decidir', responsavel_id: null, prazo: null,
  origem_tipo: null, origem_texto: null, referencia_url: null, decisao: null, criado_por: 'a',
  criado_em: '2026-12-01T10:00:00.000Z', alterado_por: 'a', alterado_em: '2026-12-01T10:00:00.000Z',
  concluido_em: null, arquivado: false, arquivado_em: null, versao: 1, vencido: false, ...campos,
});
const D = (...itens) => ({ itens, total: itens.length, incompleto: false });

test('cartão novo entra no quadro na hora, total +1', () => {
  const r = aplicarSalvo(D(C('1')), C('2'), {});
  assert.equal(r.visivel, true);
  assert.deepEqual(r.dados.itens.map((c) => c.id).sort(), ['1', '2']);
  assert.equal(r.dados.total, 2);
});

test('cartão editado troca o antigo, sem duplicar nem mudar o total', () => {
  const r = aplicarSalvo(D(C('1'), C('2')), C('2', { titulo: 'Novo título', versao: 2 }), {});
  assert.equal(r.dados.itens.filter((c) => c.id === '2').length, 1);
  assert.equal(r.dados.itens.find((c) => c.id === '2').titulo, 'Novo título');
  assert.equal(r.dados.total, 2);
});

test('filtro que esconde o cartão novo: fica fora e visivel=false', () => {
  const r = aplicarSalvo(D(), C('2', { status: 'aguardando' }), { status: 'em_andamento' });
  assert.equal(r.visivel, false);
  assert.deepEqual(r.dados.itens, []);
  assert.equal(r.dados.total, 0);
});

test('edição que passa a não casar com o filtro: sai da lista, total -1', () => {
  const r = aplicarSalvo(D(C('1', { responsavel_id: 'b' })), C('1', { responsavel_id: 'c' }), { responsavel: 'b' });
  assert.equal(r.visivel, false);
  assert.equal(r.dados.itens.length, 0);
  assert.equal(r.dados.total, 0);
});

test('ordem do servidor: prazo mais próximo primeiro, sem prazo no fim', () => {
  const r = aplicarSalvo(D(C('1', { prazo: '2026-12-20' }), C('3')), C('2', { prazo: '2026-12-15' }), {});
  assert.deepEqual(r.dados.itens.map((c) => c.id), ['2', '1', '3']);
});

test('sem prazo: o mais novo primeiro', () => {
  const r = aplicarSalvo(D(C('1', { criado_em: '2026-12-01T10:00:00.000Z' })), C('2', { criado_em: '2026-12-05T10:00:00.000Z' }), {});
  assert.deepEqual(r.dados.itens.map((c) => c.id), ['2', '1']);
});

test('filtros: cada um no mesmo sentido do servidor', () => {
  const c = C('1', { titulo: 'Reunião de orçamento', responsavel_id: null, vencido: true });
  assert.equal(passaNosFiltros(c, { q: 'reuniao' }), true, 'busca sem acento');
  assert.equal(passaNosFiltros(c, { q: 'contrato' }), false);
  assert.equal(passaNosFiltros(c, { responsavel: 'nenhum' }), true);
  assert.equal(passaNosFiltros({ ...c, responsavel_id: 'b' }, { responsavel: 'nenhum' }), false);
  assert.equal(passaNosFiltros(c, { vencidos: true }), true);
  assert.equal(passaNosFiltros({ ...c, vencido: false }, { vencidos: true }), false);
  assert.equal(passaNosFiltros(c, { arquivados: true }), false, 'não arquivado some na lista de arquivados');
  assert.equal(passaNosFiltros({ ...c, arquivado: true }, {}), false, 'arquivado some do quadro');
  assert.equal(passaNosFiltros({ ...c, arquivado: true }, { arquivados: true }), true);
});

test('sem dados carregados ainda: não inventa lista', () => {
  const r = aplicarSalvo(null, C('1'), {});
  assert.equal(r.dados, null);
  assert.equal(r.visivel, true);
});

test('filtro por papel: dono (padrão), apoio e qualquer, igual ao GET /cartoes', () => {
  const dono = C('1', { responsavel_id: 'b' });
  const apoio = C('2', { responsavel_id: 'a', apoios_ids: ['b', 'c'] });
  const fora = C('3', { responsavel_id: 'a', apoios_ids: ['c'] });
  const antigo = C('4', { responsavel_id: 'a' }); // cartão sem o campo apoios_ids
  const casa = (f) => [dono, apoio, fora, antigo].filter((c) => passaNosFiltros(c, f)).map((c) => c.id);
  assert.deepEqual(casa({ responsavel: 'b' }), ['1']);
  assert.deepEqual(casa({ responsavel: 'b', papel: 'dono' }), ['1']);
  assert.deepEqual(casa({ responsavel: 'b', papel: 'apoio' }), ['2']);
  assert.deepEqual(casa({ responsavel: 'b', papel: 'qualquer' }), ['1', '2']);
  assert.deepEqual(casa({ responsavel: 'a', papel: 'apoio' }), []);
});

test('cartão salvo em que a pessoa entrou como apoio aparece com o filtro "apoio"', () => {
  const r = aplicarSalvo(D(), C('9', { responsavel_id: 'a', apoios_ids: ['b'] }), { responsavel: 'b', papel: 'apoio' });
  assert.equal(r.visivel, true);
  const r2 = aplicarSalvo(D(), C('9', { responsavel_id: 'a', apoios_ids: ['b'] }), { responsavel: 'b' });
  assert.equal(r2.visivel, false, 'contraste: no filtro padrão (dono) fica oculto');
});

test('sentinela: 11 casos', () => {});

// Onda 1 · B2: aviso de título parecido antes de criar.
import { tituloParecido, parecidos } from '../src/lib/quadro.ts';

test('B2: parecido — igual sem acento, caixa e pontuação', () => {
  assert.equal(tituloParecido('Contratar contador', 'contratar CONTADOR!'), true);
  assert.equal(tituloParecido('Reunião com o banco', 'reuniao com banco'), true);
});

test('B2: parecido — palavra curta igual (abaixo do mínimo do "contém")', () => {
  assert.equal(tituloParecido('Café', 'café!'), true);
  assert.equal(tituloParecido('Café', 'Chá'), false);
});

test('B2: parecido — um contém o outro (6+ letras)', () => {
  assert.equal(tituloParecido('Renovar alvará', 'Renovar alvará da loja 2'), true);
  assert.equal(tituloParecido('Loja', 'Loja nova no centro'), false, 'curto demais para contar');
});

test('B2: parecido — 60% das palavras em comum', () => {
  assert.equal(tituloParecido('Definir fornecedor embalagem', 'Fornecedor de embalagem definir prazo'), true);
  assert.equal(tituloParecido('Definir fornecedor embalagem', 'Definir preço do café'), false);
});

test('B2: palavra contida em outra não conta como "contém"', () => {
  assert.equal(tituloParecido('contador', 'contadores externos'), false);
});

test('B2: parecidos ignora arquivados e limita a 3', () => {
  const lista = [
    C('1', { titulo: 'Contratar contador' }),
    C('2', { titulo: 'Contratar contador', arquivado: true }),
    C('3', { titulo: 'contratar contador.' }),
    C('4', { titulo: 'Contratar  contador' }),
    C('5', { titulo: 'CONTRATAR CONTADOR' }),
    C('6', { titulo: 'Pagar fornecedor' }),
  ];
  assert.deepEqual(parecidos('Contratar contador', lista).map((c) => c.id), ['1', '3', '4']);
});

test('B2: título vazio ou só palavras vazias não acha nada', () => {
  assert.equal(tituloParecido('de da do', 'de da do'), false);
  assert.equal(tituloParecido('', 'qualquer'), false);
});

test('sentinela B2: 7 casos', () => {});
