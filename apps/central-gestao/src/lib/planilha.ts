/**
 * Monta um .xlsx no navegador, sem biblioteca: um ZIP sem compressão com os XML do Excel.
 * Texto vai sempre como texto, nunca como fórmula; data vai como data do Excel.
 */
export type Coluna<T> = { nome: string; largura: number; tipo?: 'texto' | 'data' | 'instante'; valor: (linha: T) => string | null | undefined }
export type Aba = { nome: string; colunas: { nome: string; largura: number }[]; linhas: Celula[][] }
export type Celula = { texto: string } | { serial: number; hora: boolean } | null

/** Limite do Excel por célula. */
const TETO_CELULA = 32767
const CORTE = '… (texto cortado: passa do limite do Excel)'
const DIA = 86400000
const ZERO = Date.UTC(1899, 11, 30)

/** AAAA-MM-DD → número de dias do Excel. Data que não existe devolve `null`. */
export function serialDaData(d: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d)
  if (!m) return null
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return new Date(t).toISOString().slice(0, 10) === d ? (t - ZERO) / DIA : null
}

const SP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
/** Instante em UTC → dia e hora de São Paulo no Excel. */
export function serialDoInstante(iso: string): number | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const p = Object.fromEntries(SP.formatToParts(d).map((x) => [x.type, Number(x.value)]))
  return (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ZERO) / DIA
}

/** Uma linha por registro, na ordem das colunas. Data que não se lê vira texto, para não sumir. */
export function montarAba<T>(nome: string, colunas: Coluna<T>[], registros: T[]): Aba {
  return {
    nome,
    colunas: colunas.map(({ nome, largura }) => ({ nome, largura })),
    linhas: registros.map((r) =>
      colunas.map((c) => {
        const v = c.valor(r)
        if (v === null || v === undefined || v === '') return null
        const serial = c.tipo === 'data' ? serialDaData(v) : c.tipo === 'instante' ? serialDoInstante(v) : null
        return serial === null ? { texto: v } : { serial, hora: c.tipo === 'instante' }
      }),
    ),
  }
}

/** Texto seguro dentro do XML. `_x0041_` é código para o Excel: o sublinhado é escapado para o texto sair igual. */
export function textoXml(s: string): string {
  const limpo = s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  const cabe = limpo.length > TETO_CELULA ? limpo.slice(0, TETO_CELULA - CORTE.length) + CORTE : limpo
  return cabe
    .replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 0 → A, 26 → AA. */
export function letra(i: number): string {
  return (i >= 26 ? letra(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26))
}

// Estilos, na ordem de `cellXfs`: 1 cabeçalho, 2 texto, 3 data, 4 data e hora.
// `quotePrefix` mantém o texto como texto também quando a pessoa edita a célula no Excel.
const ESTILOS = `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy\\ hh:mm"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" quotePrefix="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`

const texto = (ref: string, estilo: number, t: string) => `<c r="${ref}" s="${estilo}" t="inlineStr"><is><t xml:space="preserve">${textoXml(t)}</t></is></c>`

function folhaXml(a: Aba): string {
  const ultima = `${letra(a.colunas.length - 1)}${a.linhas.length + 1}`
  const linhas = a.linhas.map((l, i) => {
    const n = i + 2
    const celulas = l.map((c, j) => {
      const ref = `${letra(j)}${n}`
      if (!c) return ''
      return 'texto' in c ? texto(ref, 2, c.texto) : `<c r="${ref}" s="${c.hora ? 4 : 3}"><v>${c.serial}</v></c>`
    })
    return `<row r="${n}">${celulas.join('')}</row>`
  })
  return (
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${ultima}"/>` +
    `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<cols>${a.colunas.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.largura}" customWidth="1"/>`).join('')}</cols>` +
    `<sheetData><row r="1">${a.colunas.map((c, i) => texto(`${letra(i)}1`, 1, c.nome)).join('')}</row>${linhas.join('')}</sheetData>` +
    `<autoFilter ref="A1:${ultima}"/></worksheet>`
  )
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(b: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** ZIP só com armazenamento (método 0). Data fixa: o mesmo conteúdo gera o mesmo arquivo. */
function zip(arquivos: [string, string][]): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder()
  const partes: Uint8Array[] = []
  const central: Uint8Array[] = []
  let posicao = 0
  for (const [nome, conteudo] of arquivos) {
    const n = enc.encode(nome)
    const b = enc.encode(conteudo)
    // Campos comuns ao cabeçalho local e ao do índice: versão, opções, método, hora, data, CRC, tamanhos, nome, extra.
    const comum = new DataView(new ArrayBuffer(26))
    comum.setUint16(0, 20, true)
    comum.setUint16(8, 0x21, true)
    comum.setUint32(10, crc32(b), true)
    comum.setUint32(14, b.length, true)
    comum.setUint32(18, b.length, true)
    comum.setUint16(22, n.length, true)
    const c = new Uint8Array(comum.buffer)
    const local = new Uint8Array(30 + n.length)
    local.set([0x50, 0x4b, 3, 4])
    local.set(c, 4)
    local.set(n, 30)
    const indice = new Uint8Array(46 + n.length)
    indice.set([0x50, 0x4b, 1, 2, 20, 0])
    indice.set(c, 6)
    new DataView(indice.buffer).setUint32(42, posicao, true)
    indice.set(n, 46)
    partes.push(local, b)
    central.push(indice)
    posicao += local.length + b.length
  }
  const tamanho = central.reduce((s, p) => s + p.length, 0)
  const fim = new DataView(new ArrayBuffer(22))
  fim.setUint32(0, 0x06054b50, true)
  fim.setUint16(8, arquivos.length, true)
  fim.setUint16(10, arquivos.length, true)
  fim.setUint32(12, tamanho, true)
  fim.setUint32(16, posicao, true)
  const saida = new Uint8Array(posicao + tamanho + 22)
  let i = 0
  for (const p of [...partes, ...central, new Uint8Array(fim.buffer)]) {
    saida.set(p, i)
    i += p.length
  }
  return saida
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const DOC = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PAC = 'http://schemas.openxmlformats.org/package/2006'
const TIPO = 'application/vnd.openxmlformats-officedocument.spreadsheetml'

export function gerarXlsx(abas: Aba[]): Uint8Array<ArrayBuffer> {
  const n = abas.map((_, i) => i + 1)
  return zip([
    ['[Content_Types].xml', `${XML}<Types xmlns="${PAC}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TIPO}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${TIPO}.styles+xml"/>${n.map((i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="${TIPO}.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${XML}<Relationships xmlns="${PAC}/relationships"><Relationship Id="rId1" Type="${DOC}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${XML}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${DOC}"><sheets>${abas.map((a, i) => `<sheet name="${textoXml(a.nome)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${XML}<Relationships xmlns="${PAC}/relationships">${n.map((i) => `<Relationship Id="rId${i}" Type="${DOC}/worksheet" Target="worksheets/sheet${i}.xml"/>`).join('')}<Relationship Id="rId${abas.length + 1}" Type="${DOC}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', XML + ESTILOS],
    ...abas.map((a, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, XML + folhaXml(a)]),
  ])
}
