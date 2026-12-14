// Onda 4, fatia 1: baixar em Excel o que a tela mostra.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { crc32 } from 'node:zlib';
import { gerarXlsx, letra, montarAba, serialDaData, serialDoInstante, textoXml } from '../src/lib/planilha.ts';
import { abaDaLista, colunasCartao, colunasMarketing, conferir, exigirEquipe, lerTudo, montarArquivo, NaoExporta, recorteDaLista, recorteDoMarketing, recorteDoQuadro } from '../src/lib/exportar.ts';

const nomeDe = (id) => (id ? `Nome ${id}` : 'Sem responsável');
const cartao = (x = {}) => ({
  id: 'c1', titulo: 'Contratar', descricao: null, status: 'aguardando', responsavel_id: 'p1', apoios_ids: ['p2', 'p3'],
  proximo_passo: { texto: 'Ligar', responsavel_id: 'p2', data: '2026-12-20' }, evidencia: null, marco: 'aplicado_no_cliente', legado_a_revisar: false,
  prazo: '2026-12-15', origem_tipo: 'reuniao', origem_texto: 'Semanal', referencia_url: 'https://ex.test/antigo',
  vinculos: [{ id: 'v1', tipo: 'tck', codigo: 'TCK001002', url: 'https://ex.test/1', principal: true }, { id: 'v2', tipo: 'externo', codigo: null, url: 'https://ex.test/2', principal: false }],
  decisao: null, criado_por: 'p1', criado_em: '2026-12-01T02:30:00.000Z', alterado_por: 'p1', alterado_em: '2026-12-10T12:00:00.000Z', concluido_em: null,
  arquivado: false, arquivado_em: null, versao: 1, vencido: true, ...x,
});
const mkt = (x = {}) => ({ id: 'm1', titulo: 'Post', descricao: 'd', status: 'planejado', responsavel_id: null, data_referencia: '2026-12-05', criado_por: 'p1', criado_em: '2026-12-01T12:00:00.000Z', alterado_por: 'p1', alterado_em: '2026-12-02T12:00:00.000Z', versao: 1, ...x });
const tck = (x = {}) => ({ tipo: 'tck', id: 't1', codigo: 'TCK000001', titulo: 'Erro', status_nome: 'Em Triagem', responsavel: null, previsao: '2026-12-09', criado_em: '2026-12-01T12:00:00.000Z', atualizado_em: '2026-12-02T12:00:00.000Z', url: 'https://ex.test/t1', ...x });

/** Lê o ZIP pelo índice, conferindo o CRC e o cabeçalho de cada arquivo. */
function abrir(bytes) {
  const b = Buffer.from(bytes);
  const fim = b.length - 22;
  assert.equal(b.readUInt32LE(fim), 0x06054b50, 'fim do ZIP');
  const n = b.readUInt16LE(fim + 10);
  assert.equal(b.readUInt16LE(fim + 8), n);
  let p = b.readUInt32LE(fim + 16);
  assert.equal(p + b.readUInt32LE(fim + 12), fim, 'o índice termina onde o fim começa');
  const r = {};
  for (let i = 0; i < n; i++) {
    assert.equal(b.readUInt32LE(p), 0x02014b50);
    const tam = b.readUInt32LE(p + 24), nl = b.readUInt16LE(p + 28), loc = b.readUInt32LE(p + 42);
    const nome = b.toString('utf8', p + 46, p + 46 + nl);
    assert.equal(b.readUInt32LE(loc), 0x04034b50);
    assert.deepEqual(b.subarray(loc + 4, loc + 30), b.subarray(p + 6, p + 32), 'cabeçalho local igual ao do índice');
    assert.equal(b.toString('utf8', loc + 30, loc + 30 + nl), nome);
    const c = b.subarray(loc + 30 + nl, loc + 30 + nl + tam);
    assert.equal(b.readUInt32LE(p + 16), crc32(c), `CRC de ${nome}`);
    r[nome] = c.toString('utf8');
    p += 46 + nl;
  }
  return r;
}
const textos = (xml) => [...xml.matchAll(/<t xml:space="preserve">([^<]*)<\/t>/g)].map((m) => m[1]);
const coluna = (aba, nome, i = 0) => aba.linhas[i][aba.colunas.findIndex((c) => c.nome === nome)];

test('data vira o dia do Excel; data que não existe, não', () => {
  assert.equal(serialDaData('2026-12-14'), 46370);
  assert.equal(serialDaData('2024-02-29'), 45351);
  assert.equal(serialDaData('2026-02-30'), null);
  assert.equal(serialDaData('14/12/2026'), null);
});

test('instante vira o dia e a hora de São Paulo', () => {
  assert.equal(serialDoInstante('2026-12-01T02:30:00.000Z'), 46356 + 23.5 / 24, '30/11 às 23:30');
  assert.equal(serialDoInstante('2026-12-01T03:00:00.000Z'), 46357, 'meia-noite é o começo do dia');
  assert.equal(serialDoInstante('ontem'), null);
});

test('texto perigoso continua texto e o XML não quebra', () => {
  assert.equal(textoXml('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  assert.equal(textoXml('a\u0000b\u000bc\td\r\ne\rf\uffff'), 'abc\td\ne\nf');
  assert.equal(textoXml('_x0041_ e _x004_'), '_x005F_x0041_ e _x004_');
  const longo = textoXml('é'.repeat(40000));
  assert.equal(longo.length, 32767);
  assert.ok(longo.endsWith('(texto cortado: passa do limite do Excel)'));
  assert.equal(textoXml('é'.repeat(32767)).length, 32767);
  assert.doesNotMatch(textoXml('é'.repeat(32767)), /cortado/);
  const col = [{ nome: 'T', largura: 10, valor: (x) => x }];
  const xml = abrir(gerarXlsx([montarAba('A', col, ['=1+1', '+1', '-1', '@x', '2026-12-14'])]))['xl/worksheets/sheet1.xml'];
  assert.deepEqual(textos(xml), ['T', '=1+1', '+1', '-1', '@x', '2026-12-14']);
  assert.doesNotMatch(xml, /<f[ >]/, 'nenhuma fórmula');
  assert.equal((xml.match(/s="2" t="inlineStr"/g) ?? []).length, 5);
  const estilos = abrir(gerarXlsx([montarAba('A', col, ['x'])]))['xl/styles.xml'];
  assert.ok(estilos.includes('<cellStyle name="Normal" xfId="0" builtinId="0"/>'), 'sem estilo padrão o leitor avisa');
  const xfs = estilos.split('<cellXfs')[1].match(/<xf [^>]*>/g);
  assert.match(xfs[2], /quotePrefix="1"/, 'editar a célula não vira fórmula');
  assert.match(xfs[3], /numFmtId="164"/);
  assert.match(xfs[4], /numFmtId="165"/);
});

test('letra da coluna', () => assert.deepEqual([0, 25, 26, 51, 52, 701, 702].map(letra), ['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA']));

test('célula no lugar certo: vazia não desloca, data ilegível vira texto', () => {
  const col = [{ nome: 'A', largura: 10, valor: (x) => x.a }, { nome: 'B', largura: 20, tipo: 'data', valor: (x) => x.b }, { nome: 'C', largura: 5, tipo: 'instante', valor: (x) => x.c }];
  const x = abrir(gerarXlsx([montarAba('Um & dois', col, [{ a: '', b: '2026-12-14', c: '2026-12-01T03:00:00.000Z' }, { a: 'x', b: 'sem data', c: null }])]));
  const f = x['xl/worksheets/sheet1.xml'];
  assert.ok(f.includes('<row r="2"><c r="B2" s="3"><v>46370</v></c><c r="C2" s="4"><v>46357</v></c></row>'), f);
  assert.ok(f.includes('<row r="3"><c r="A3" s="2" t="inlineStr"><is><t xml:space="preserve">x</t></is></c><c r="B3" s="2" t="inlineStr"><is><t xml:space="preserve">sem data</t></is></c></row>'));
  assert.ok(f.includes('<autoFilter ref="A1:C3"/>') && f.includes('<dimension ref="A1:C3"/>'));
  assert.ok(f.includes('<col min="2" max="2" width="20" customWidth="1"/>'));
  assert.ok(x['xl/workbook.xml'].includes('name="Um &amp; dois"'));
});

test('cartão: cada campo na sua coluna', () => {
  const a = montarAba('Kanban', colunasCartao(nomeDe), [cartao(), cartao({ id: 'c2', status: 'concluido', vencido: false, responsavel_id: null, apoios_ids: [], proximo_passo: null, vinculos: [], referencia_url: null, concluido_em: '2026-12-10T12:00:00.000Z', origem_tipo: null, marco: null, descricao: 'D', decisao: 'E', evidencia: 'F' })]);
  const v = (n, i = 0) => { const c = coluna(a, n, i); return c && ('texto' in c ? c.texto : c.serial); };
  assert.deepEqual(a.colunas.map((c) => [c.nome, v(c.nome)]), [
    ['Título', 'Contratar'], ['Status', 'Aguardando'], ['Responsável', 'Nome p1'], ['Apoios', 'Nome p2, Nome p3'], ['Prazo', 46371], ['Vencido', 'Sim'],
    ['Próximo passo', 'Ligar'], ['Quem faz o próximo passo', 'Nome p2'], ['Data do próximo passo', 46376], ['Origem', 'Reunião'], ['Detalhe da origem', 'Semanal'],
    ['Descrição', null], ['Decisão', null], ['Evidência', null], ['Marco', 'Aplicado no cliente'],
    ['Vínculos', 'Chamado (TCK) TCK001002 https://ex.test/1 (principal)\nExterno https://ex.test/2\nhttps://ex.test/antigo'],
    ['Criado em', 46356 + 23.5 / 24], ['Atualizado em', 46366.375], ['Concluído em', null],
  ]);
  assert.deepEqual(['Status', 'Responsável', 'Apoios', 'Vencido', 'Próximo passo', 'Quem faz o próximo passo', 'Origem', 'Marco', 'Vínculos', 'Concluído em', 'Descrição', 'Decisão', 'Evidência'].map((n) => v(n, 1)),
    ['Concluído', 'Sem responsável', null, 'Não', null, null, null, null, null, 46366.375, 'D', 'E', 'F']);
});

test('marketing e chamado: cada campo na sua coluna', () => {
  const linha = (a) => a.linhas[0].map((c, i) => [a.colunas[i].nome, c && ('texto' in c ? c.texto : c.serial)]);
  assert.deepEqual(linha(montarAba('M', colunasMarketing(nomeDe), [mkt()])), [['Título', 'Post'], ['Status', 'Planejado'], ['Responsável', 'Sem responsável'], ['Data de referência', 46361], ['Descrição', 'd'], ['Criado em', 46357.375], ['Atualizado em', 46358.375]]);
  assert.deepEqual(linha(abaDaLista([tck()], nomeDe)), [['Código', 'TCK000001'], ['Título', 'Erro'], ['Status', 'Em Triagem'], ['Responsável', 'Sem responsável'], ['Previsão', 46365], ['Criado em', 46357.375], ['Atualizado em', 46358.375], ['Link', 'https://ex.test/t1']]);
});

test('a lista usa as colunas do tipo que ela traz', () => {
  assert.equal(abaDaLista([{ tipo: 'cartao', id: 'c1', registro: cartao() }], nomeDe).colunas.length, 19);
  assert.equal(abaDaLista([{ tipo: 'marketing', id: 'm1', registro: mkt() }], nomeDe).colunas.length, 7);
  assert.equal(abaDaLista([tck({ tipo: 'dev' }), tck({ id: 't2' })], nomeDe).linhas.length, 2);
});

test('só vira arquivo a leitura completa', () => {
  const r = (n, x = {}) => ({ itens: Array.from({ length: n }, (_, i) => ({ id: String(i) })), total: n, ...x });
  assert.equal(conferir(r(3)).length, 3);
  assert.equal(conferir(r(3, { incompleto: false })).length, 3);
  assert.throws(() => conferir(r(3, { incompleto: true })), /limite de leitura/);
  assert.throws(() => conferir(r(3, { total: 4 })), /mudou durante a leitura/);
  assert.throws(() => conferir({ itens: [{ id: 'a' }, { id: 'a' }], total: 2 }), /mudou durante a leitura/);
  assert.throws(() => conferir(r(0)), (e) => e instanceof NaoExporta && /Não há registros/.test(e.message));
  assert.throws(() => exigirEquipe([]), /lista de pessoas não carregou/);
  assert.doesNotThrow(() => exigirEquipe([{}]));
});

test('a lista é lida inteira, do começo; página que falha derruba tudo', async () => {
  const pedidos = [];
  const pagina = (offset) => { pedidos.push(offset); return Promise.resolve({ state: 'ok', reason_code: null, total: 5, itens: [0, 1].map((i) => tck({ id: `t${offset + i}` })).slice(0, 5 - offset), proximo_offset: offset + 2 < 5 ? offset + 2 : null }); };
  const r = await lerTudo(pagina);
  assert.deepEqual(pedidos, [0, 2, 4]);
  assert.deepEqual(r.itens.map((i) => i.id), ['t0', 't1', 't2', 't3', 't4']);
  assert.equal(r.proximo_offset, null);
  await assert.rejects(lerTudo((o) => (o ? Promise.resolve({ state: 'indisponivel', reason_code: 'leitura_incompleta', total: null, itens: [], proximo_offset: null }) : pagina(0))), (e) => e instanceof NaoExporta && /A leitura não terminou/.test(e.message));
  let n = 0;
  const parado = await lerTudo(() => { assert.ok(++n <= 5, 'laço'); return Promise.resolve({ state: 'ok', reason_code: null, total: 9, itens: [tck({ id: `x${n}` })], proximo_offset: 1 }); });
  assert.equal(parado.itens.length, 2, 'página que não anda encerra; o total acusa a falta');
});

test('o recorte sai em palavras', () => {
  const f = { status: '', responsavel: '', papel: 'dono', vencidos: false, q: '', arquivados: false };
  assert.equal(recorteDoQuadro(f, nomeDe), 'Cartões não arquivados');
  assert.equal(recorteDoQuadro({ ...f, arquivados: true, q: ' abc ', responsavel: 'p1', papel: 'qualquer', status: 'aguardando', vencidos: true }, nomeDe), 'Cartões arquivados; título com “abc”; responsável ou apoio: Nome p1; status: Aguardando; só vencidos');
  assert.equal(recorteDoQuadro({ ...f, responsavel: 'p1', papel: 'apoio' }, nomeDe), 'Cartões não arquivados; apoio: Nome p1');
  assert.equal(recorteDoQuadro({ ...f, responsavel: 'p1', papel: undefined }, nomeDe), 'Cartões não arquivados; responsável: Nome p1');
  assert.equal(recorteDoQuadro({ ...f, responsavel: 'nenhum' }, nomeDe), 'Cartões não arquivados; sem responsável');
  assert.equal(recorteDoMarketing('', ' '), 'Registros de marketing');
  assert.equal(recorteDoMarketing('planejado', ' x '), 'Registros de marketing; título com “x”; status: Planejado');
  assert.equal(recorteDaLista({ area: 'Kanban', label: 'Vencidos', universe: 'U', periodo: null }), 'Kanban · Vencidos. U.');
  assert.equal(recorteDaLista({ area: 'Kanban', label: 'Concluídos', universe: 'U', periodo: { mes: '2026-12' } }), 'Kanban · Concluídos · dezembro de 2026. U.');
});

test('o arquivo: nome com o dia de São Paulo, registros e aba Sobre', () => {
  const a = montarArquivo('kanban', montarAba('Kanban', colunasCartao(nomeDe), [cartao()]), 'Recorte & tal', new Date('2026-12-15T01:30:00.000Z'));
  assert.equal(a.nome, 'central-kanban-2026-12-14.xlsx');
  const x = abrir(a.conteudo);
  assert.deepEqual(Object.keys(x), ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']);
  const sobre = textos(x['xl/worksheets/sheet2.xml']);
  assert.deepEqual(sobre.slice(0, 7), ['Item', 'Valor', 'Recorte', 'Recorte &amp; tal', 'Registros', '1', 'Lido em']);
  assert.match(sobre[7], /^14\/12\/2026, 22:30 \(horário de São Paulo\)$/);
});

// Ligação das telas: o comportamento foi usado em laboratório; aqui fica a trava de regressão.
test('as três telas releem com o filtro atual, conferem e exigem a equipe', () => {
  const le = (f) => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
  const corpo = (s) => { const i = s.indexOf('async function preparar()'); assert.ok(i > 0); return s.slice(i, s.indexOf('\n  }\n', i)); };
  const k = corpo(le('App.tsx')), m = corpo(le('Marketing.tsx')), l = corpo(le('Lista.tsx'));
  assert.match(k, /const f = \{ \.\.\.filtros, q: busca \}\n    const r = await api\.cartoes\(f\)/);
  assert.match(k, /recorteDoQuadro\(f, nomeDe\)/);
  assert.match(m, /api\.marketing\(\{ status, q: busca \}\)/);
  assert.match(m, /recorteDoMarketing\(status, busca\)/);
  assert.match(l, /lerTudo\(\(offset\) => api\.lista\(pedido\.indicador, pedido\.mes, offset\)\)/);
  for (const c of [k, m, l]) assert.ok(c.indexOf('setDados(r)') > c.indexOf('conferir(r)'), 'a tela só troca pelo que foi para o arquivo');
  for (const c of [k, m, l]) { assert.match(c, /const linhas = conferir\(r\)/); assert.match(c, /exigirEquipe\(membros\)/); }
});
