// Onda 4, fatia 2: importar cartões de uma planilha.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateRawSync } from 'node:zlib';
import { lerPlanilha, lerCsv, estilosDeData, desescapar, NaoLe, TETO_BYTES } from '../src/lib/ler-planilha.ts';
import { CAMPOS, paraEnviar, acharPessoa, chaveDaLinha, conferirLigacao, contar, digital, enviar, ligarPorNome, modelo, montarPrevia, normalizar, prazoDe, separar, TETO_LINHAS } from '../src/lib/importar.ts';
import { gerarXlsx, montarAba } from '../src/lib/planilha.ts';
import { colunasCartao } from '../src/lib/exportar.ts';
import { mundo, A, B } from '../../../packages/api/scripts/central-gestao/testes/_camada.mjs';

const enc = (s) => new TextEncoder().encode(s);

/** ZIP como o Excel grava: compressão deflate, cabeçalho local e diretório central. */
function zip(arquivos, { metodo = 8, flags = 0 } = {}) {
  const partes = [];
  const central = [];
  let pos = 0;
  for (const [nome, conteudo] of arquivos) {
    const cru = typeof conteudo === 'string' ? enc(conteudo) : conteudo;
    const dado = metodo === 8 ? deflateRawSync(cru) : cru;
    const n = enc(nome);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(flags, 6); local.writeUInt16LE(metodo, 8);
    local.writeUInt32LE(crc32(cru), 14); local.writeUInt32LE(dado.length, 18); local.writeUInt32LE(cru.length, 22); local.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(flags, 8); c.writeUInt16LE(metodo, 10);
    c.writeUInt32LE(crc32(cru), 16); c.writeUInt32LE(dado.length, 20); c.writeUInt32LE(cru.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(pos, 42);
    partes.push(local, n, dado);
    central.push(c, n);
    pos += 30 + n.length + dado.length;
  }
  const tc = central.reduce((s, b) => s + b.length, 0);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(arquivos.length, 8); fim.writeUInt16LE(arquivos.length, 10); fim.writeUInt32LE(tc, 12); fim.writeUInt32LE(pos, 16);
  return new Uint8Array(Buffer.concat([...partes, ...central, fim]));
}

const NS = 'xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
/** Planilha no jeito do Excel: textos compartilhados, estilo de data, prefixo `x:` e a aba certa na segunda posição do pacote. */
function xlsxDoExcel(linhasXml, { compartilhados = [], extra = [] } = {}) {
  return zip([
    ['[Content_Types].xml', '<Types/>'],
    ['xl/workbook.xml', `<x:workbook ${NS}><x:sheets><x:sheet name="Cartões" sheetId="7" r:id="rId9"/><x:sheet name="Outra" sheetId="1" r:id="rId1"/></x:sheets></x:workbook>`],
    ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId9" Target="/xl/worksheets/../worksheets/sheet2.xml"/></Relationships>'],
    ['xl/styles.xml', '<x:styleSheet><x:numFmts count="2"><x:numFmt numFmtId="164" formatCode="dd/mm/yyyy;@"/><x:numFmt numFmtId="165" formatCode="&quot;R$&quot;\\ #,##0.00"/></x:numFmts><x:cellXfs count="4"><x:xf numFmtId="0"/><x:xf numFmtId="164" applyNumberFormat="1"/><x:xf numFmtId="14"/><x:xf numFmtId="165"/></x:cellXfs></x:styleSheet>'],
    ['xl/sharedStrings.xml', `<x:sst>${compartilhados.map((s) => `<x:si>${s}</x:si>`).join('')}</x:sst>`],
    ['xl/worksheets/sheet1.xml', '<x:worksheet><x:sheetData><x:row r="1"><x:c r="A1" t="inlineStr"><x:is><x:t>aba errada</x:t></x:is></x:c></x:row></x:sheetData></x:worksheet>'],
    ['xl/worksheets/sheet2.xml', `<x:worksheet><x:sheetData>${linhasXml}</x:sheetData></x:worksheet>`],
    ...extra,
  ]);
}

const texto = (s) => ({ texto: s });
const linha = (numero, ...cel) => ({ numero, celulas: cel.map((c) => (c === null ? null : typeof c === 'string' ? texto(c) : c)) });

test('CSV: separador, aspas, quebra dentro da célula, BOM e número da linha no arquivo', () => {
  const csv = '\ufeffTítulo;Descrição;Prazo\r\n"Ligar; cliente";"linha 1\nlinha 2";15/12/2026\r\n\r\n"Ele disse ""sim""";;\r\núltima;x;';
  const p = lerCsv(enc(csv));
  assert.deepEqual(p.linhas.map((l) => l.numero), [1, 2, 4, 5, 6], 'a célula com quebra ocupa duas linhas do arquivo');
  assert.deepEqual(p.linhas[0].celulas, [texto('Título'), texto('Descrição'), texto('Prazo')]);
  assert.deepEqual(p.linhas[1].celulas, [texto('Ligar; cliente'), texto('linha 1\nlinha 2'), texto('15/12/2026')]);
  assert.deepEqual(p.linhas[2].celulas, [null], 'linha vazia continua contada');
  assert.deepEqual(p.linhas[3].celulas, [texto('Ele disse "sim"'), null, null]);
  assert.deepEqual(p.linhas[4].celulas, [texto('última'), texto('x'), null]);
});

test('CSV: vírgula e tabulação, Windows-1252 e aspas sem fechar', () => {
  assert.deepEqual(lerCsv(enc('a,b,c;d\n1,2')).linhas[0].celulas, [texto('a'), texto('b'), texto('c;d')]);
  assert.deepEqual(lerCsv(enc('a,b;c\n1,2')).linhas[0].celulas, [texto('a,b'), texto('c')], 'empate fica com o ponto e vírgula, padrão do Excel no Brasil');
  assert.deepEqual(lerCsv(enc('a\tb\n1\t2')).linhas[1].celulas, [texto('1'), texto('2')]);
  let aspas;
  assert.doesNotThrow(() => { aspas = lerCsv(enc('"a,b,c";d\n')) }, 'vírgula entre aspas não conta para o separador');
  assert.deepEqual(aspas.linhas[0].celulas, [texto('a,b,c'), texto('d')]);
  const w1252 = new Uint8Array([0x41, 0xe7, 0xe3, 0x6f, 0x3b, 0x80]); // "Ação;€"
  assert.deepEqual(lerCsv(w1252).linhas[0].celulas, [texto('Ação'), texto('€')]);
  assert.throws(() => lerCsv(enc('a;"b\n1;2')), (e) => e instanceof NaoLe && /aspas/.test(e.message));
  assert.throws(() => lerCsv(enc(Array(202).fill('x').join(';'))), (e) => e instanceof NaoLe && /colunas/.test(e.message));
});

test('xlsx do Excel: aba pela relação, compartilhados com rich text e fonética, datas pelo estilo, células puladas e vazias', async () => {
  const p = await lerPlanilha('Plano.XLSX', xlsxDoExcel(
    '<x:row r="1"><x:c r="A1" t="s"><x:v>0</x:v></x:c><x:c r="C1" t="s"><x:v>1</x:v></x:c></x:row>' +
    '<x:row r="3" spans="1:5"><x:c r="A3" t="s"><x:v>2</x:v></x:c><x:c r="B3" s="1"/><x:c r="C3" s="1"><x:v>46371</x:v></x:c><x:c r="D3" s="2"><x:v>46372.5</x:v></x:c><x:c r="E3" s="3"><x:v>10</x:v></x:c></x:row>' +
    '<x:row r="4"><x:c r="A4" t="str"><x:f>A3</x:f><x:v>A &amp;amp; B</x:v></x:c><x:c r="B4" t="b"><x:v>1</x:v></x:c><x:c r="C4" t="inlineStr"><x:is><x:t xml:space="preserve"> com espaço </x:t></x:is></x:c><x:c r="D4" t="e"><x:v>#N/A</x:v></x:c><x:c r="E4"><x:v>3.25</x:v></x:c><x:c r="F4" t="str"><x:f>"007"</x:f><x:v>007</x:v></x:c></x:row>' +
    '<x:row r="5"/>',
    { compartilhados: ['<x:t>Título</x:t>', '<x:r><x:t>Pra</x:t></x:r><x:r><x:rPr><x:b/></x:rPr><x:t>zo</x:t></x:r><x:rPh sb="0" eb="1"><x:t>PRAZO</x:t></x:rPh>', '<x:t>Linha&#10;dois_x000D_ &lt;ok&gt; &#x1F600;</x:t>'] },
  ));
  assert.deepEqual(p.linhas.map((l) => l.numero), [1, 3, 4, 5]);
  assert.deepEqual(p.linhas[0].celulas, [texto('Título'), null, texto('Prazo')], 'coluna B vazia no meio; fonética fora');
  assert.deepEqual(p.linhas[1].celulas, [texto('Linha\ndois\r <ok> 😀'), null, { numero: 46371, data: true }, { numero: 46372.5, data: true }, { numero: 10, data: false }], 'célula vazia autofechada não engole a seguinte');
  assert.deepEqual(p.linhas[2].celulas, [texto('A &amp; B'), texto('VERDADEIRO'), texto(' com espaço '), texto('#N/A'), { numero: 3.25, data: false }, texto('007')], 'fórmula que devolve texto continua texto, com o zero à esquerda');
  assert.deepEqual(p.linhas[3].celulas, []);
});

test('xlsx sem a referência da célula: colunas na ordem em que aparecem', async () => {
  const p = await lerPlanilha('a.xlsx', xlsxDoExcel('<x:row><x:c t="inlineStr"><x:is><x:t>a</x:t></x:is></x:c><x:c t="inlineStr"><x:is><x:t>b</x:t></x:is></x:c><x:c r="E1"><x:v>5</x:v></x:c><x:c><x:v>6</x:v></x:c></x:row><x:row><x:c><x:v>7</x:v></x:c></x:row>'));
  assert.deepEqual(p.linhas.map((l) => l.numero), [1, 2]);
  assert.deepEqual(p.linhas[0].celulas, [texto('a'), texto('b'), null, null, { numero: 5, data: false }, { numero: 6, data: false }]);
});

test('CSV pelo nome do arquivo, com extensão em maiúscula', async () => {
  const p = await lerPlanilha('Lista.CSV', enc('a;b')).catch((e) => assert.fail(`recusou o CSV: ${e.message}`));
  assert.deepEqual(p.linhas[0].celulas, [texto('a'), texto('b')]);
});

test('xlsx gerado pela própria Central volta igual, com as datas', async () => {
  const nomeDe = (id) => (id ? `Nome ${id}` : 'Sem responsável');
  const c = { id: 'c1', titulo: '=SOMA(A1)', descricao: 'a\nb', status: 'concluido', responsavel_id: 'p1', apoios_ids: [], proximo_passo: null, evidencia: 'feito', marco: null, prazo: '2026-12-31', origem_tipo: 'area', origem_texto: 'RH', referencia_url: null, vinculos: [], decisao: null, criado_por: 'p1', criado_em: '2026-12-01T02:30:00.000Z', alterado_por: 'p1', alterado_em: '2026-12-01T02:30:00.000Z', concluido_em: null, arquivado: false, arquivado_em: null, versao: 1, vencido: false };
  const p = await lerPlanilha('kanban.xlsx', gerarXlsx([montarAba('Kanban', colunasCartao(nomeDe), [c])])).catch((e) => assert.fail(`não leu o arquivo sem compressão: ${e.message}`));
  const { cabecalho, linhas } = separar(p);
  const lig = ligarPorNome(cabecalho.nomes);
  assert.deepEqual(Object.keys(lig).sort(), CAMPOS.map((x) => x.id).sort(), 'os 9 campos ligam sozinhos pelo nome da planilha baixada');
  const [l] = montarPrevia(linhas, lig, [{ id: 'p1', name: 'Nome p1' }], []);
  assert.equal(l.situacao, 'criar', l.motivos.join());
  assert.deepEqual(l.dados, { titulo: '=SOMA(A1)', descricao: 'a\nb', status: 'concluido', evidencia: 'feito', origem_tipo: 'area', origem_texto: 'RH', prazo: '2026-12-31', responsavel_id: 'p1' });
});

test('arquivo recusado antes da prévia, com o motivo', async () => {
  const recusa = async (nome, bytes, re) => assert.rejects(lerPlanilha(nome, bytes), (e) => e instanceof NaoLe && re.test(e.message), `${nome}: ${re}`);
  await recusa('a.xlsx', new Uint8Array(0), /vazio/);
  await recusa('a.xlsx', new Uint8Array(TETO_BYTES + 1), /5 MB/);
  await recusa('a.xlsx', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2]), /senha/);
  await recusa('a.pdf', enc('x'), /\.xlsx ou \.csv/);
  await recusa('a.xlsx', enc('não é zip, só texto qualquer com tamanho'), /não é um \.xlsx/);
  await recusa('a.xlsx', zip([['xl/workbook.xml', '<workbook/>']]), /não é um \.xlsx/);
  await recusa('a.xlsx', xlsxDoExcel('', { extra: [] }).slice(0, 200), /não é um \.xlsx|incompleto/);
  await recusa('a.xlsx', zip([['xl/workbook.xml', '<sheets><sheet r:id="rId1"/></sheets>'], ['xl/_rels/workbook.xml.rels', '<Relationship Id="rId1" Target="worksheets/sheet1.xml"/>'], ['xl/worksheets/sheet1.xml', '<sheetData/>']], { flags: 1 }), /senha/);
  await recusa('a.xlsx', zip([['EncryptedPackage', 'x']]), /senha/);
  await recusa('a.xlsx', zip([['xl/workbook.xml', '<workbook/>']], { metodo: 12 }), /compressão/);
  await recusa('a.xlsx', zip([['xl/workbook.xml', '<workbook/>'], ['xl/_rels/workbook.xml.rels', '<x/>']]), /nenhuma aba/);
  await recusa('a.xlsx', xlsxDoExcel('<x:row r="1"><x:c r="GS1" t="inlineStr"><x:is><x:t>a</x:t></x:is></x:c></x:row>'), /200 colunas/);
  await recusa('a.xlsx', xlsxDoExcel('<x:row r="1"><x:c r="A1" t="s"><x:v>5</x:v></x:c></x:row>'), /danificado/);
  // Diretório que declara mais do que uma planilha de cartões descompacta.
  const bomba = zip([['xl/workbook.xml', '<workbook/>']]);
  const dv = new DataView(bomba.buffer);
  const cd = bomba.length - 22 - 46 - 'xl/workbook.xml'.length;
  dv.setUint32(cd + 24, 70 * 1024 * 1024, true);
  await recusa('a.xlsx', bomba, /grande demais/);
  // Diretório que diz que o dado vai além do fim do arquivo.
  const curto = zip([['xl/workbook.xml', '<workbook/>']]);
  new DataView(curto.buffer).setUint32(curto.length - 22 - 46 - 'xl/workbook.xml'.length + 20, 1e6, true);
  await recusa('a.xlsx', curto, /incompleto/);
  // Descompactado maior do que o diretório declara.
  const mente = zip([['xl/workbook.xml', '<sheets><sheet r:id="a"/></sheets>' + ' '.repeat(400)], ['xl/_rels/workbook.xml.rels', '<Relationship Id="a" Target="s.xml"/>'], ['xl/s.xml', '<sheetData/>']]);
  new DataView(mente.buffer).setUint32(mente.length - 22 - 3 * 46 - 'xl/workbook.xml'.length - 'xl/_rels/workbook.xml.rels'.length - 'xl/s.xml'.length + 24, 10, true);
  await recusa('a.xlsx', mente, /danificado/);
  // Dado deflate corrompido.
  const ruim = zip([['xl/workbook.xml', '<sheets><sheet r:id="a"/></sheets>'], ['xl/_rels/workbook.xml.rels', '<Relationship Id="a" Target="s.xml"/>'], ['xl/s.xml', 'x'.repeat(500)]]);
  ruim[ruim.length - 22 - 3 * 46 - 'xl/workbook.xml'.length - 'xl/_rels/workbook.xml.rels'.length - 'xl/s.xml'.length - 5] ^= 0xff;
  await recusa('a.xlsx', ruim, /danificado|incompleto/);
});

test('estilo de data: formato próprio com d/m/y, interno do Excel, moeda e texto entre aspas não contam', () => {
  const xml = '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="[$-416]d &quot;de&quot; mmmm"/><numFmt numFmtId="165" formatCode="&quot;dia&quot; 0"/><numFmt numFmtId="166" formatCode="0.00%"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/><xf numFmtId="22"/><xf numFmtId="4"/></cellXfs></styleSheet>';
  assert.deepEqual(estilosDeData(xml), [false, true, false, false, true, false]);
  assert.equal(desescapar('a_x005F_x000D_b &amp;lt; &#0;'), 'a_x000D_b &lt; ');
});

test('cabeçalho: primeira linha escrita; linhas vazias fora; limite de linhas', () => {
  const p = { linhas: [linha(1, null), linha(2, 'Título', 'Prazo'), linha(3, null, ''), linha(4, 'A'), linha(7, '', 'x')] };
  const s = separar(p);
  assert.equal(s.cabecalho.numero, 2);
  assert.deepEqual(s.linhas.map((l) => l.numero), [4, 7]);
  assert.throws(() => separar({ linhas: [linha(1, null)] }), /vazia/);
  assert.throws(() => separar({ linhas: [linha(1, 'Título')] }), /só tem o cabeçalho/);
  const muitas = { linhas: [linha(1, 'Título'), ...Array.from({ length: TETO_LINHAS + 1 }, (_, i) => linha(i + 2, `t${i}`))] };
  assert.throws(() => separar(muitas), new RegExp(`${TETO_LINHAS + 1} linhas`));
  muitas.linhas.pop();
  assert.doesNotThrow(() => separar(muitas), 'exatamente o limite passa');
  assert.equal(separar(muitas).linhas.length, TETO_LINHAS);
});

test('ligar colunas: nome sem acento e caixa, nome repetido fica para a pessoa, coluna em dois campos é erro', () => {
  const lig = ligarPorNome(['  TITULO ', 'situação', 'Dono', 'Prazo', 'Prazo', 'x']);
  assert.deepEqual(lig, { titulo: 0, status: 1, responsavel: 2 });
  assert.equal(conferirLigacao({}), 'Escolha a coluna do título.');
  assert.equal(conferirLigacao({ titulo: 0, descricao: 0 }), 'Uma coluna está ligada a mais de um campo.');
  assert.equal(conferirLigacao({ titulo: 0, descricao: 1 }), null);
});

test('prazo: data do Excel, DD/MM/AAAA, AAAA-MM-DD; data impossível e número comum são erro', () => {
  assert.equal(prazoDe({ numero: 46387, data: true }), '2026-12-31');
  assert.equal(prazoDe({ numero: 46387.99, data: true }), '2026-12-31', 'hora não muda o dia');
  assert.equal(prazoDe({ numero: 46387, data: false }), null);
  assert.equal(prazoDe({ numero: 0, data: true }), null);
  assert.equal(prazoDe(texto('5/1/2027')), '2027-01-05');
  assert.equal(prazoDe(texto(' 2027-01-05 ')), '2027-01-05');
  assert.equal(prazoDe(texto('31/02/2027')), null);
  assert.equal(prazoDe(texto('2027-13-01')), null);
  assert.equal(prazoDe(texto('amanhã')), null);
  assert.equal(prazoDe(texto('01/01/1899')), null);
  assert.equal(prazoDe(texto('  ')), undefined);
  assert.equal(prazoDe(null), undefined);
});

test('responsável: nome inteiro, sem acento nem caixa; desconhecido e homônimo são erro; "Sem responsável" fica sem', () => {
  const eq = [{ id: 'p1', name: 'Ana Souza' }, { id: 'p2', name: 'João Lima' }, { id: 'p3', name: 'João  Lima' }, { id: 'p4', name: 'Bia' }];
  const m = [];
  assert.equal(acharPessoa(' ana  SOUZA ', eq, m)?.id, 'p1');
  assert.equal(acharPessoa('Ana', eq, m), null);
  assert.equal(acharPessoa('joao lima', eq, m), null);
  assert.equal(acharPessoa('Sem responsável', eq, m), null);
  assert.equal(acharPessoa('', eq, m), null);
  assert.deepEqual(m, ['Ninguém na equipe se chama “Ana”.', 'Há 2 pessoas chamadas “joao lima” na equipe. Escolha o responsável depois, no cartão.']);
  assert.equal(normalizar(' Ação  É '), 'acao e');
});

const LIG = { titulo: 0, descricao: 1, status: 2, responsavel: 3, prazo: 4, origem_tipo: 5, origem_texto: 6, decisao: 7, evidencia: 8 };
const EQUIPE = [{ id: A, name: 'Pessoa A' }, { id: B, name: 'Pessoa B' }];

test('prévia: cada linha diz se cria, por que não cria, ou de onde vem a repetição', () => {
  const linhas = [
    linha(2, 'Contratar', 'desc', 'em andamento', 'pessoa b', '20/12/2026', 'Reunião', 'Semanal', 'sim', null),
    linha(3, null, 'sem título'),
    linha(4, 'Duas\nlinhas', null, 'Pausado', 'Fulano', 'ontem', 'Feira', 'x'.repeat(201)),
    linha(5, 'Feito', null, 'Concluído'),
    linha(6, 'contratar'),
    linha(7, 'Antigo'),
    linha(8, 'Ativo e arquivado'),
    linha(9, 'Novo', 'd'.repeat(5001), null, null, null, null, null, 'e'.repeat(5001), 'f'.repeat(2001)),
    linha(10, 'Novo'),
    linha(11, 'Repete erro', null, 'xx'),
    linha(12, 'Repete erro'),
    linha(13, 'x'.repeat(200), 'a\u0001b', 'para_decidir', '', '', 'outro'),
    linha(14, 'CONTRATAR'),
    linha(15, 'Ativo antes', { numero: 46387, data: true }),
  ];
  const ex = [{ titulo: 'Antigo', arquivado: true }, { titulo: 'ATIVO e arquivado', arquivado: true }, { titulo: 'Ativo e arquivado', arquivado: false }, { titulo: 'Ativo antes', arquivado: false }, { titulo: 'ativo antes', arquivado: true }];
  const p = montarPrevia(linhas, LIG, EQUIPE, ex);
  const ver = (n) => p.find((l) => l.numero === n);
  assert.equal(ver(2).situacao, 'criar');
  assert.deepEqual(ver(2).dados, { titulo: 'Contratar', descricao: 'desc', decisao: 'sim', origem_texto: 'Semanal', origem_tipo: 'reuniao', status: 'em_andamento', prazo: '2026-12-20', responsavel_id: B });
  assert.equal(ver(2).responsavel, 'Pessoa B');
  assert.deepEqual(ver(3).motivos, ['Falta o título.']);
  assert.deepEqual(ver(4).motivos, [
    'Título tem quebra de linha ou caractere inválido.', 'Detalhe da origem passa de 200 caracteres.', 'Origem “Feira” não existe. Use Reunião, Área, Outro.',
    'Status “Pausado” não existe. Use Para decidir, Em andamento, Aguardando, Concluído.', 'Prazo “ontem” não é uma data. Use DD/MM/AAAA.', 'Ninguém na equipe se chama “Fulano”.',
  ]);
  assert.deepEqual(ver(5).motivos, ['Para criar como Concluído, preencha a evidência.']);
  assert.deepEqual([ver(6).situacao, ver(6).motivos], ['repetido', ['O mesmo título está na linha 2.']]);
  assert.deepEqual([ver(7).situacao, ver(7).motivos], ['repetido', ['Já existe um cartão arquivado com este título.']]);
  assert.deepEqual([ver(8).situacao, ver(8).motivos], ['repetido', ['Já existe um cartão com este título.']], 'um ativo com o mesmo título vale mais que o arquivado');
  assert.deepEqual(ver(9).motivos, ['Descrição passa de 5000 caracteres.', 'Decisão passa de 5000 caracteres.', 'Evidência passa de 2000 caracteres.']);
  assert.equal(ver(10).situacao, 'criar', 'a linha 9 tem erro e não será criada: o título não conta como usado');
  assert.equal(ver(12).situacao, 'criar');
  assert.equal(ver(13).situacao, 'criar', '200 caracteres passam; controle tirado da descrição');
  assert.equal(ver(13).dados.descricao, 'ab');
  assert.deepEqual(ver(14).motivos, ['O mesmo título está na linha 2.'], 'a terceira vez aponta a primeira, não a segunda');
  assert.deepEqual(ver(15).motivos, ['Já existe um cartão com este título.'], 'ativo vale mais que arquivado em qualquer ordem');
  assert.equal(ver(15).dados.descricao, '31/12/2026', 'data numa coluna de texto vai como o Excel mostra');
  assert.deepEqual(p.map((l) => l.marcada), p.map((l) => l.situacao === 'criar'), 'só a linha que cria vem marcada');
});

test('contrato com o servidor: o que a prévia aceita a rota cria; o que ela recusa a rota também recusa', async () => {
  const linhas = [
    linha(2, 'Contratar', 'desc\r\nmais', 'Aguardando', 'Pessoa A', { numero: 46387, data: true }, 'Área', 'Financeiro', 'ok', null),
    linha(3, '  Espaços  ', null, 'concluido', null, '2027-02-28', null, null, null, 'entregue'),
    linha(4, 'x'.repeat(200), 'a\u0001b'),
    linha(5, 'x'.repeat(201)),
    linha(6, 'Fim', null, 'Concluído'),
    linha(8, 'Tab\tno título'),
    linha(9, 'Origem', null, null, null, null, null, 'a'.repeat(201)),
  ];
  const p = montarPrevia(linhas, LIG, EQUIPE, []);
  // Prazo, status, origem e responsável que não se leem são erro só da tela: o valor nem é mandado.
  assert.deepEqual(p.map((l) => l.situacao), ['criar', 'criar', 'criar', 'erro', 'erro', 'erro', 'erro']);
  const w = mundo();
  const dig = await digital(enc('arquivo'));
  for (const l of p) {
    const r = await w.chamar('POST', '/cartoes', { body: { ...l.dados, chave_criacao: chaveDaLinha(dig, l.numero), ...(l.dados.titulo ? {} : { titulo: '' }) } });
    if (l.situacao === 'criar') {
      assert.equal(r.status, 201, `linha ${l.numero}: ${JSON.stringify(r.body)}`);
      for (const [k, v] of Object.entries(l.dados)) assert.equal(r.body.cartao[k], k === 'descricao' ? v.replace(/\r\n?/g, '\n') : v, `linha ${l.numero}, ${k}`);
    } else {
      assert.equal(r.status, 400, `linha ${l.numero} deveria ser recusada também no servidor: ${JSON.stringify(r.body)}`);
    }
  }
});

test('chave da linha: o mesmo arquivo dá a mesma chave, aceita pelo servidor; outro arquivo, outra chave', async () => {
  const d1 = await digital(enc('um'));
  assert.equal(d1, await digital(enc('um')));
  assert.notEqual(d1, await digital(enc('dois')));
  assert.match(d1, /^[0-9a-f]{40}$/);
  const k = chaveDaLinha(d1, 1000000);
  assert.match(k, /^[A-Za-z0-9-]{8,100}$/, 'formato que o POST /cartoes aceita');
  assert.equal(chaveDaLinha(d1, 2), `imp-${d1}-2`);
});

test('importar o mesmo arquivo duas vezes cria 0 na segunda; outra pessoa recebe "já importada"', async () => {
  const w = mundo();
  const linhas = Array.from({ length: 31 }, (_, i) => linha(i + 2, `Cartão ${i + 1}`));
  const dig = await digital(enc('planilha de 31'));
  const como = (user) => async (dados) => {
    const r = await w.chamar('POST', '/cartoes', { body: dados, user });
    if (r.status >= 400) throw { status: r.status, codigo: r.body.erro, message: r.body.mensagem };
    return r.body;
  };
  const p1 = montarPrevia(linhas, LIG, EQUIPE, []);
  const r1 = await enviar(p1, dig, como(undefined), () => {});
  assert.deepEqual(contar(r1.envios), { criado: 31, ja_criado: 0, de_outra_pessoa: 0, recusado: 0, nao_enviado: 0 });
  assert.equal(w.models.Cartao.todos ? w.models.Cartao.todos().length : (await w.chamar('GET', '/cartoes')).body.total, 31);

  const r2 = await enviar(p1, dig, como(undefined), () => {});
  assert.deepEqual(contar(r2.envios), { criado: 0, ja_criado: 31, de_outra_pessoa: 0, recusado: 0, nao_enviado: 0 });
  const r3 = await enviar(p1, dig, como({ id: B, roles: [] }), () => {});
  assert.deepEqual(contar(r3.envios), { criado: 0, ja_criado: 0, de_outra_pessoa: 31, recusado: 0, nao_enviado: 0 });
  assert.equal((await w.chamar('GET', '/cartoes')).body.total, 31, 'nenhum cartão a mais');

  // Contraste: o mesmo conteúdo em outro arquivo cria de novo — quem avisa é a repetição de título.
  const outra = montarPrevia(linhas, LIG, EQUIPE, (await w.chamar('GET', '/cartoes')).body.itens);
  assert.ok(outra.every((l) => l.situacao === 'repetido' && !l.marcada));
});

test('envio: recusa fica na linha e segue; sem conexão para, e mandar de novo continua de onde parou', async () => {
  const w = mundo();
  const linhas = montarPrevia(Array.from({ length: 12 }, (_, i) => linha(i + 2, `T${i}`)), LIG, EQUIPE, []);
  const dig = await digital(enc('rede'));
  let chamadas = 0;
  let cair = true;
  const criar = async (dados) => {
    chamadas++;
    if (dados.titulo === 'T3') throw { status: 400, codigo: 'campo_invalido', message: 'Responsável não é membro ativo da Central.' };
    if (cair && dados.titulo === 'T6') throw { status: 0, codigo: 'rede', message: 'Sem conexão com o servidor. Tente de novo.' };
    const r = await w.chamar('POST', '/cartoes', { body: dados });
    return r.body;
  };
  const avancos = [];
  const r1 = await enviar(linhas, dig, criar, (n) => avancos.push(n), 1);
  assert.deepEqual(r1.envios.map((e) => e.resultado), ['criado', 'criado', 'criado', 'recusado', 'criado', 'criado', 'nao_enviado', 'nao_enviado', 'nao_enviado', 'nao_enviado', 'nao_enviado', 'nao_enviado']);
  assert.equal(r1.envios[3].mensagem, 'Responsável não é membro ativo da Central.');
  assert.deepEqual(r1.parou, { status: 0, codigo: 'rede', message: 'Sem conexão com o servidor. Tente de novo.' });
  assert.equal(chamadas, 7, 'depois da queda nada mais é mandado');
  assert.deepEqual(avancos, [1, 2, 3, 4, 5, 6, 7]);
  cair = false;
  const r2 = await enviar(linhas, dig, criar, () => {}, 4);
  assert.deepEqual(contar(r2.envios), { criado: 6, ja_criado: 5, de_outra_pessoa: 0, recusado: 1, nao_enviado: 0 });
  assert.equal(r2.parou, null);
  assert.equal((await w.chamar('GET', '/cartoes')).body.total, 11);
});

test('envio em paralelo: no máximo 4 ao mesmo tempo, todas as linhas uma vez só', async () => {
  const linhas = montarPrevia(Array.from({ length: 30 }, (_, i) => linha(i + 2, `T${i}`)), LIG, EQUIPE, []);
  let agora = 0;
  let pico = 0;
  const vistas = [];
  const r = await enviar(linhas, 'd', async (dados) => {
    agora++; pico = Math.max(pico, agora);
    vistas.push(dados.chave_criacao);
    await new Promise((ok) => setTimeout(ok, 2));
    agora--;
    return {};
  }, () => {});
  assert.equal(pico, 4);
  assert.equal(new Set(vistas).size, 30);
  assert.equal(vistas.length, 30);
  assert.equal(contar(r.envios).criado, 30);
  assert.deepEqual((await enviar([], 'd', async () => ({}), () => {})).envios, []);
});

test('sessão perdida ou sem permissão para tudo, sem tentar o resto', async () => {
  for (const status of [401, 403, 409, 503]) {
    const linhas = montarPrevia(Array.from({ length: 5 }, (_, i) => linha(i + 2, `T${i}`)), LIG, EQUIPE, []);
    let n = 0;
    const r = await enviar(linhas, 'd', async () => { n++; throw { status, codigo: 'x', message: 'm' }; }, () => {}, 1);
    assert.equal(n, 1, String(status));
    assert.equal(r.parou.status, status);
    assert.equal(contar(r.envios).nao_enviado, 5);
  }
});

test('modelo: abre com o cabeçalho que liga os 9 campos e explica cada coluna', async () => {
  const p = await lerPlanilha('modelo.xlsx', modelo());
  assert.deepEqual(p.linhas.length, 1);
  assert.deepEqual(ligarPorNome(p.linhas[0].celulas.map((c) => c.texto)), Object.fromEntries(CAMPOS.map((c, i) => [c.id, i])));
});

test('só vai para o servidor a linha marcada e sem erro, mesmo que a tela marque uma com erro', () => {
  const p = montarPrevia([linha(2, 'A'), linha(3, null), linha(4, 'a'), linha(5, 'B')], LIG, EQUIPE, []);
  p[1].marcada = true;
  p[2].marcada = true;
  p[3].marcada = false;
  assert.deepEqual(paraEnviar(p).map((l) => l.numero), [2, 4]);
});
