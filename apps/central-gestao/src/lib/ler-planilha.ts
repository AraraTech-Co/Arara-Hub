/**
 * Lê no navegador a primeira aba de um .xlsx, ou um .csv, sem biblioteca.
 * O arquivo não sai do navegador. Fórmula vale o resultado que o Excel guardou, nunca é calculada.
 */

/** Arquivo que não dá para ler. A mensagem diz o motivo, em palavras de quem usa. */
export class NaoLe extends Error {}

export const TETO_BYTES = 5 * 1024 * 1024
/** Soma do que o .xlsx descompacta. Acima disso não é planilha de cartões. */
const TETO_DESCOMPACTADO = 60 * 1024 * 1024
const TETO_COLUNAS = 200

/** Célula lida: texto, ou número com a marca de que o Excel o mostra como data. */
export type Valor = { texto: string } | { numero: number; data: boolean } | null
export type Linha = { numero: number; celulas: Valor[] }
export type Planilha = { linhas: Linha[] }

export async function lerPlanilha(nome: string, bytes: Uint8Array): Promise<Planilha> {
  if (bytes.length === 0) throw new NaoLe('O arquivo está vazio.')
  if (bytes.length > TETO_BYTES) throw new NaoLe('O arquivo passa de 5 MB.')
  const ext = nome.toLowerCase().split('.').pop()
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw new NaoLe('Este arquivo tem senha ou está no formato antigo do Excel (.xls). Salve como .xlsx sem senha.')
  }
  if (ext === 'csv' || ext === 'txt') return lerCsv(bytes)
  if (ext === 'xlsx' || ext === 'xlsm') return lerXlsx(bytes)
  throw new NaoLe('Use um arquivo .xlsx ou .csv.')
}

// ---------- CSV ----------

function decodificar(bytes: Uint8Array): string {
  let t: string
  try {
    t = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    // Excel no Windows salva CSV em Windows-1252.
    t = new TextDecoder('windows-1252').decode(bytes)
  }
  // O TextDecoder já tira o BOM do UTF-8.
  return t
}

/** Separador da primeira linha, fora de aspas: o que mais aparece entre `;`, `,` e tabulação. */
function separador(t: string): string {
  const conta: Record<string, number> = { ';': 0, ',': 0, '\t': 0 }
  let aspas = false
  for (const ch of t) {
    if (ch === '"') aspas = !aspas
    else if (!aspas && (ch === '\n' || ch === '\r')) break
    else if (!aspas && ch in conta) conta[ch]++
  }
  return [';', ',', '\t'].reduce((a, b) => (conta[b] > conta[a] ? b : a))
}

export function lerCsv(bytes: Uint8Array): Planilha {
  const t = decodificar(bytes)
  const sep = separador(t)
  const linhas: Linha[] = []
  let celulas: Valor[] = []
  let campo = ''
  let aspas = false
  let numero = 1
  let inicio = 1
  const fecharCampo = () => {
    celulas.push(campo === '' ? null : { texto: campo })
    campo = ''
    if (celulas.length > TETO_COLUNAS) throw new NaoLe(`O arquivo tem mais de ${TETO_COLUNAS} colunas.`)
  }
  const fecharLinha = () => {
    fecharCampo()
    linhas.push({ numero: inicio, celulas })
    celulas = []
  }
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]
    if (aspas) {
      if (ch === '"' && t[i + 1] === '"') { campo += '"'; i++ }
      else if (ch === '"') aspas = false
      else {
        if (ch === '\n') numero++
        campo += ch
      }
    } else if (ch === '"' && campo === '') aspas = true
    else if (ch === sep) fecharCampo()
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && t[i + 1] === '\n') i++
      fecharLinha()
      numero++
      inicio = numero
    } else campo += ch
  }
  if (aspas) throw new NaoLe('O CSV tem aspas abertas que não fecham.')
  if (campo !== '' || celulas.length > 0) fecharLinha()
  return { linhas }
}

// ---------- ZIP ----------

type Entrada = { nome: string; metodo: number; inicio: number; tamanho: number; descompactado: number; cifrado: boolean }

const u16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8)
const u32 = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0

function indiceDoZip(b: Uint8Array): Map<string, Entrada> {
  let fim = -1
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
    if (u32(b, i) === 0x06054b50) { fim = i; break }
  }
  if (fim < 0) throw new NaoLe('O arquivo não é um .xlsx válido.')
  const total = u16(b, fim + 10)
  let p = u32(b, fim + 16)
  const mapa = new Map<string, Entrada>()
  for (let k = 0; k < total; k++) {
    if (p + 46 > b.length || u32(b, p) !== 0x02014b50) throw new NaoLe('O arquivo não é um .xlsx válido.')
    const flags = u16(b, p + 8)
    const metodo = u16(b, p + 10)
    const tamanho = u32(b, p + 20)
    const descompactado = u32(b, p + 24)
    const nLen = u16(b, p + 28)
    const extra = u16(b, p + 30)
    const coment = u16(b, p + 32)
    const local = u32(b, p + 42)
    const nome = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nLen))
    if (local + 30 > b.length || u32(b, local) !== 0x04034b50) throw new NaoLe('O arquivo não é um .xlsx válido.')
    const inicio = local + 30 + u16(b, local + 26) + u16(b, local + 28)
    if (inicio + tamanho > b.length) throw new NaoLe('O arquivo está incompleto.')
    mapa.set(nome, { nome, metodo, inicio, tamanho, descompactado, cifrado: (flags & 1) === 1 })
    p += 46 + nLen + extra + coment
  }
  let soma = 0
  for (const e of mapa.values()) soma += e.descompactado
  if (soma > TETO_DESCOMPACTADO) throw new NaoLe('O arquivo é grande demais para uma planilha de cartões.')
  return mapa
}

async function descompactar(b: Uint8Array, e: Entrada): Promise<string> {
  if (e.cifrado) throw new NaoLe('Este arquivo tem senha. Salve como .xlsx sem senha.')
  const dado = b.slice(e.inicio, e.inicio + e.tamanho)
  let saida: Uint8Array
  if (e.metodo === 0) saida = dado
  else if (e.metodo === 8) {
    try {
      const s = new Blob([dado]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
      saida = new Uint8Array(await new Response(s).arrayBuffer())
    } catch {
      throw new NaoLe('O arquivo está danificado.')
    }
  } else throw new NaoLe('O arquivo usa uma compressão que a Central não lê. Salve de novo como .xlsx.')
  if (saida.length > e.descompactado) throw new NaoLe('O arquivo está danificado.')
  return new TextDecoder().decode(saida)
}

// ---------- XML do Excel ----------

const ENTIDADES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
export function desescapar(s: string): string {
  return s
    .replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, e: string) => {
      if (e[0] !== '#') return ENTIDADES[e]
      const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
    })
    // Excel guarda caractere de controle como _x000D_; `_x005F_` escapa o próprio sublinhado.
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
}

function atributo(tag: string, nome: string): string | null {
  const m = new RegExp(`\\s${nome}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag)
  return m ? desescapar(m[2] ?? m[3]) : null
}

/** Texto de um `<si>` ou `<is>`: junta os `<t>`, sem a leitura fonética (`<rPh>`). */
function textoRico(xml: string): string {
  const semFonetica = xml.replace(new RegExp(`<${NOME_ELEMENTO}rPh[\\s>][\\s\\S]*?</${NOME_ELEMENTO}rPh>`, 'g'), '')
  let s = ''
  for (const m of semFonetica.matchAll(new RegExp(`<${NOME_ELEMENTO}t(?:\\s[^>]*?)?>([\\s\\S]*?)</${NOME_ELEMENTO}t>`, 'g'))) s += desescapar(m[1])
  return s
}

const NOME_ELEMENTO = '(?:[A-Za-z_][\\w.-]*:)?'
function elementos(xml: string, nome: string): string[] {
  const re = new RegExp(`<${NOME_ELEMENTO}${nome}(?:\\s[^>]*?)?(?:/>|>[\\s\\S]*?</${NOME_ELEMENTO}${nome}>)`, 'g')
  return xml.match(re) ?? []
}

/** Conteúdo do primeiro elemento `nome`; `undefined` se não houver ou se for vazio (`<v/>`). */
function conteudo(xml: string, nome: string): string | undefined {
  return new RegExp(`<${NOME_ELEMENTO}${nome}(?:\\s[^>]*?)?>([\\s\\S]*?)</${NOME_ELEMENTO}${nome}>`).exec(xml)?.[1]
}

/** Formatos internos do Excel que mostram data. */
const FORMATOS_DATA = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57])

/** Para cada estilo de célula (`s="n"`), se ele mostra o número como data. */
export function estilosDeData(xml: string): boolean[] {
  const proprios = new Map<number, boolean>()
  for (const f of elementos(xml, 'numFmt')) {
    const id = Number(atributo(f, 'numFmtId'))
    // Tira o que está entre aspas e colchetes (texto literal e cor) antes de procurar d, m ou y.
    const codigo = (atributo(f, 'formatCode') ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')
    proprios.set(id, /[dmy]/i.test(codigo))
  }
  const cellXfs = elementos(xml, 'cellXfs')[0] ?? ''
  return elementos(cellXfs, 'xf').map((x) => {
    const id = Number(atributo(x, 'numFmtId') ?? 0)
    return proprios.get(id) ?? FORMATOS_DATA.has(id)
  })
}

function colunaDaRef(ref: string | null, seguinte: number): number {
  const m = ref ? /^([A-Z]{1,3})\d+$/.exec(ref) : null
  if (!m) return seguinte
  let n = 0
  for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

export function lerAba(xml: string, compartilhados: string[], datas: boolean[]): Planilha {
  const linhas: Linha[] = []
  let seguinteLinha = 1
  for (const row of elementos(xml, 'row')) {
    const abre = /^<[^>]*>/.exec(row)![0]
    const r = Number(atributo(abre, 'r'))
    const numero = Number.isInteger(r) && r > 0 ? r : seguinteLinha
    seguinteLinha = numero + 1
    const celulas: Valor[] = []
    let seguinte = 0
    for (const c of elementos(row, 'c')) {
      const tag = /^<[^>]*>/.exec(c)![0]
      const col = colunaDaRef(atributo(tag, 'r'), seguinte)
      if (col >= TETO_COLUNAS) throw new NaoLe(`A planilha tem mais de ${TETO_COLUNAS} colunas.`)
      seguinte = col + 1
      const tipo = atributo(tag, 't') ?? 'n'
      const v = conteudo(c, 'v')
      let valor: Valor = null
      if (tipo === 'inlineStr') {
        const is = conteudo(c, 'is')
        valor = is === undefined ? null : { texto: textoRico(is) }
      } else if (v === undefined) valor = null
      else if (tipo === 's') {
        const s = compartilhados[Number(v)]
        if (s === undefined) throw new NaoLe('O arquivo está danificado.')
        valor = { texto: s }
      } else if (tipo === 'str') valor = { texto: desescapar(v) }
      else if (tipo === 'b') valor = { texto: v.trim() === '1' ? 'VERDADEIRO' : 'FALSO' }
      else {
        const n = Number(v)
        const estilo = Number(atributo(tag, 's') ?? 0)
        // Erro de fórmula (`t="e"`, como #N/A) não é número e cai aqui como texto.
        valor = Number.isFinite(n) && v.trim() !== '' ? { numero: n, data: datas[estilo] === true } : { texto: desescapar(v) }
      }
      while (celulas.length < col) celulas.push(null)
      celulas[col] = valor
    }
    linhas.push({ numero, celulas })
  }
  return { linhas }
}

/** Caminho da primeira aba, pelo workbook e suas relações. */
function primeiraAba(workbook: string, rels: string): string {
  const aba = elementos(workbook, 'sheet')[0]
  if (!aba) throw new NaoLe('A planilha não tem nenhuma aba.')
  const id = atributo(aba, 'r:id') ?? atributo(aba, 'id')
  const rel = elementos(rels, 'Relationship').find((x) => atributo(x, 'Id') === id)
  const alvo = rel ? atributo(rel, 'Target') : null
  if (!alvo) throw new NaoLe('O arquivo não é um .xlsx válido.')
  const caminho = alvo.startsWith('/') ? alvo.slice(1) : `xl/${alvo}`
  // Resolve `..` e `.` do caminho relativo.
  const partes: string[] = []
  for (const p of caminho.split('/')) {
    if (p === '..') partes.pop()
    else if (p && p !== '.') partes.push(p)
  }
  return partes.join('/')
}

export async function lerXlsx(bytes: Uint8Array): Promise<Planilha> {
  const zip = indiceDoZip(bytes)
  const ler = async (nome: string, obrigatorio: boolean) => {
    const e = zip.get(nome)
    if (!e) {
      if (obrigatorio) throw new NaoLe('O arquivo não é um .xlsx válido.')
      return ''
    }
    return descompactar(bytes, e)
  }
  if (zip.has('EncryptedPackage')) throw new NaoLe('Este arquivo tem senha. Salve como .xlsx sem senha.')
  const caminho = primeiraAba(await ler('xl/workbook.xml', true), await ler('xl/_rels/workbook.xml.rels', true))
  const compartilhados = elementos(await ler('xl/sharedStrings.xml', false), 'si').map(textoRico)
  const datas = estilosDeData(await ler('xl/styles.xml', false))
  return lerAba(await ler(caminho, true), compartilhados, datas)
}
