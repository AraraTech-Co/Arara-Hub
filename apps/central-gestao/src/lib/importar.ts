/**
 * Importar cartões de uma planilha: ligar colunas a campos, conferir cada linha como o servidor
 * confere ao criar um cartão e montar a chave que impede criar duas vezes a mesma linha.
 */
import { ORIGENS, STATUS, type Status } from './nomes.ts'
import type { Linha, Planilha, Valor } from './ler-planilha.ts'
import { NaoLe } from './ler-planilha.ts'
import { gerarXlsx } from './planilha.ts'

export const TETO_LINHAS = 1000

export type Campo = 'titulo' | 'descricao' | 'status' | 'responsavel' | 'prazo' | 'origem_tipo' | 'origem_texto' | 'decisao' | 'evidencia'

/** Os nomes são os da planilha baixada da Central: um arquivo baixado volta sem ligar nada à mão. */
export const CAMPOS: { id: Campo; nome: string; outros: string[]; ajuda: string }[] = [
  { id: 'titulo', nome: 'Título', outros: ['titulo do cartao', 'cartao', 'assunto'], ajuda: 'Obrigatório. Até 200 caracteres, numa linha só.' },
  { id: 'descricao', nome: 'Descrição', outros: ['detalhes'], ajuda: 'Até 5.000 caracteres.' },
  { id: 'status', nome: 'Status', outros: ['situacao', 'coluna'], ajuda: 'Para decidir, Em andamento, Aguardando ou Concluído. Vazio vale Para decidir.' },
  { id: 'responsavel', nome: 'Responsável', outros: ['dono', 'responsavel pelo cartao'], ajuda: 'O nome igual ao da equipe da Central. Vazio fica sem responsável.' },
  { id: 'prazo', nome: 'Prazo', outros: ['data limite', 'vencimento'], ajuda: 'Data do Excel, DD/MM/AAAA ou AAAA-MM-DD.' },
  { id: 'origem_tipo', nome: 'Origem', outros: ['tipo de origem'], ajuda: 'Reunião, Área ou Outro.' },
  { id: 'origem_texto', nome: 'Detalhe da origem', outros: ['origem detalhe', 'de onde veio'], ajuda: 'Até 200 caracteres, numa linha só.' },
  { id: 'decisao', nome: 'Decisão', outros: [], ajuda: 'Até 5.000 caracteres.' },
  { id: 'evidencia', nome: 'Evidência', outros: ['evidencia do que foi entregue'], ajuda: 'Até 2.000 caracteres. Obrigatória quando o status é Concluído.' },
]

/** Comparação que ignora acento, caixa e espaço sobrando. */
export const normalizar = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

export type Ligacao = Partial<Record<Campo, number>>
export type Cabecalho = { numero: number; nomes: string[] }

/** A primeira linha com algo escrito é o cabeçalho; as linhas vazias depois dela não contam. */
export function separar(p: Planilha): { cabecalho: Cabecalho; linhas: Linha[] } {
  const cheias = p.linhas.filter((l) => l.celulas.some((c) => textoDe(c) !== ''))
  if (cheias.length === 0) throw new NaoLe('A planilha está vazia.')
  const [primeira, ...resto] = cheias
  if (resto.length === 0) throw new NaoLe('A planilha só tem o cabeçalho, sem nenhuma linha de cartão.')
  if (resto.length > TETO_LINHAS) throw new NaoLe(`A planilha tem ${resto.length} linhas. O limite é ${TETO_LINHAS} por vez.`)
  return { cabecalho: { numero: primeira.numero, nomes: primeira.celulas.map((c) => textoDe(c)) }, linhas: resto }
}

/** Liga cada campo à coluna de mesmo nome. Coluna sem par fica de fora; nome repetido fica para a pessoa escolher. */
export function ligarPorNome(nomes: string[]): Ligacao {
  const lig: Ligacao = {}
  for (const c of CAMPOS) {
    const aceitos = new Set([c.nome, ...c.outros].map(normalizar))
    const achadas = nomes.map((n, i) => (aceitos.has(normalizar(n)) ? i : -1)).filter((i) => i >= 0)
    if (achadas.length === 1) lig[c.id] = achadas[0]
  }
  return lig
}

/** Coluna ligada a dois campos é erro de quem ligou: a mesma célula não vira título e descrição. */
export function conferirLigacao(lig: Ligacao): string | null {
  if (lig.titulo === undefined) return 'Escolha a coluna do título.'
  const usadas = Object.values(lig).filter((v) => v !== undefined)
  if (new Set(usadas).size !== usadas.length) return 'Uma coluna está ligada a mais de um campo.'
  return null
}

function textoDe(v: Valor | undefined): string {
  if (!v) return ''
  if ('texto' in v) return v.texto
  // Data mostrada como o Excel mostra; outro número, sem formato.
  if (v.data) {
    const d = dataDoSerial(v.numero)
    if (d) return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`
  }
  return String(v.numero)
}

const ZERO = Date.UTC(1899, 11, 30)
function dataDoSerial(n: number): string | null {
  if (!Number.isFinite(n) || n < 1 || n > 2958465) return null
  return new Date(ZERO + n * 86400000).toISOString().slice(0, 10)
}
/** Só a data que existe: 31/02 não vira 03/03. */
function dataValida(a: number, m: number, d: number): string | null {
  const iso = `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  return a >= 1900 && new Date(Date.UTC(a, m - 1, d)).toISOString().slice(0, 10) === iso ? iso : null
}

/** Prazo da célula → AAAA-MM-DD. `undefined` = vazio; `null` = não é data. */
export function prazoDe(v: Valor | undefined): string | null | undefined {
  if (!v) return undefined
  if ('numero' in v) return v.data ? dataDoSerial(v.numero) : null
  const s = v.texto.trim()
  if (s === '') return undefined
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s)
  if (m) return dataValida(Number(m[3]), Number(m[2]), Number(m[1]))
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (m) return dataValida(Number(m[1]), Number(m[2]), Number(m[3]))
  return null
}

export type Pessoa = { id: string; name: string }
export type Existente = { titulo: string; arquivado: boolean }

export type Situacao = 'criar' | 'erro' | 'repetido'
export type LinhaPrevia = {
  numero: number
  situacao: Situacao
  /** Motivos do erro, ou de onde vem a repetição. */
  motivos: string[]
  dados: Record<string, unknown>
  titulo: string
  responsavel: string | null
  marcada: boolean
}

const CONTROLE = /[\u0000-\u001F\u007F]/
const CONTROLE_MULTILINHA = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g

function linhaUnica(s: string, nome: string, max: number, motivos: string[]): string | null {
  const t = s.replace(/\r\n?/g, '\n').trim()
  if (CONTROLE.test(t)) motivos.push(`${nome} tem quebra de linha ou caractere inválido.`)
  else if (t.length > max) motivos.push(`${nome} passa de ${max} caracteres.`)
  return t === '' ? null : t
}
function multilinha(s: string, nome: string, max: number, motivos: string[]): string | null {
  const t = s.replace(/\r\n?/g, '\n').replace(CONTROLE_MULTILINHA, '').trim()
  if (t.length > max) motivos.push(`${nome} passa de ${max} caracteres.`)
  return t === '' ? null : t
}
function opcao<T extends string>(s: string, lista: { id: T; nome: string }[], nome: string, motivos: string[]): T | null {
  const t = normalizar(s)
  if (t === '') return null
  const achada = lista.find((o) => normalizar(o.nome) === t || o.id === t)
  if (!achada) motivos.push(`${nome} “${s.trim()}” não existe. Use ${lista.map((o) => o.nome).join(', ')}.`)
  return achada ? achada.id : null
}

/** "Sem responsável" é como a planilha baixada mostra o cartão sem dono. */
const SEM_RESPONSAVEL = normalizar('Sem responsável')

/** Nome da célula → pessoa da equipe. Só o nome inteiro, sem palpite; nome que duas pessoas têm é erro. */
export function acharPessoa(s: string, equipe: Pessoa[], motivos: string[]): Pessoa | null {
  const t = normalizar(s)
  if (t === '' || t === SEM_RESPONSAVEL) return null
  const achadas = equipe.filter((p) => normalizar(p.name) === t)
  if (achadas.length === 1) return achadas[0]
  motivos.push(achadas.length === 0 ? `Ninguém na equipe se chama “${s.trim()}”.` : `Há ${achadas.length} pessoas chamadas “${s.trim()}” na equipe. Escolha o responsável depois, no cartão.`)
  return null
}

/**
 * Prévia linha a linha. Regras iguais às do servidor ao criar um cartão; o servidor confere tudo de novo.
 * Título já usado (num cartão ou numa linha acima) vem desmarcado: a pessoa decide.
 */
export function montarPrevia(linhas: Linha[], lig: Ligacao, equipe: Pessoa[], existentes: Existente[]): LinhaPrevia[] {
  const naBase = new Map<string, boolean>()
  for (const e of existentes) {
    const t = normalizar(e.titulo)
    naBase.set(t, (naBase.get(t) ?? true) && e.arquivado)
  }
  const noArquivo = new Map<string, number>()
  return linhas.map((l) => {
    const cel = (c: Campo) => (lig[c] === undefined ? undefined : l.celulas[lig[c]!])
    const txt = (c: Campo) => textoDe(cel(c))
    const motivos: string[] = []
    const dados: Record<string, unknown> = {}

    const titulo = linhaUnica(txt('titulo'), 'Título', 200, motivos)
    if (titulo === null) motivos.push('Falta o título.')
    else dados.titulo = titulo
    const descricao = multilinha(txt('descricao'), 'Descrição', 5000, motivos)
    if (descricao !== null) dados.descricao = descricao
    const decisao = multilinha(txt('decisao'), 'Decisão', 5000, motivos)
    if (decisao !== null) dados.decisao = decisao
    const evidencia = multilinha(txt('evidencia'), 'Evidência', 2000, motivos)
    if (evidencia !== null) dados.evidencia = evidencia
    const origemTexto = linhaUnica(txt('origem_texto'), 'Detalhe da origem', 200, motivos)
    if (origemTexto !== null) dados.origem_texto = origemTexto
    const origem = opcao(txt('origem_tipo'), ORIGENS, 'Origem', motivos)
    if (origem !== null) dados.origem_tipo = origem
    const status = opcao<Status>(txt('status'), STATUS, 'Status', motivos)
    if (status !== null) dados.status = status
    if (status === 'concluido' && evidencia === null) motivos.push('Para criar como Concluído, preencha a evidência.')
    const prazo = prazoDe(cel('prazo'))
    if (prazo === null) motivos.push(`Prazo “${txt('prazo').trim()}” não é uma data. Use DD/MM/AAAA.`)
    else if (prazo !== undefined) dados.prazo = prazo
    const pessoa = acharPessoa(txt('responsavel'), equipe, motivos)
    if (pessoa) dados.responsavel_id = pessoa.id

    let situacao: Situacao = motivos.length > 0 ? 'erro' : 'criar'
    // Linha com erro não será criada: não conta como título já usado para as de baixo.
    if (situacao === 'criar' && titulo !== null) {
      const t = normalizar(titulo)
      const acima = noArquivo.get(t)
      if (acima === undefined) noArquivo.set(t, l.numero)
      {
        const arquivado = naBase.get(t)
        if (arquivado !== undefined) {
          situacao = 'repetido'
          motivos.push(arquivado ? 'Já existe um cartão arquivado com este título.' : 'Já existe um cartão com este título.')
        } else if (acima !== undefined) {
          situacao = 'repetido'
          motivos.push(`O mesmo título está na linha ${acima}.`)
        }
      }
    }
    return { numero: l.numero, situacao, motivos, dados, titulo: titulo ?? '', responsavel: pessoa?.name ?? null, marcada: situacao === 'criar' }
  })
}

/** O que vai para o servidor: linha marcada e sem erro. A repetida só vai se a pessoa marcou. */
export const paraEnviar = (p: LinhaPrevia[]) => p.filter((l) => l.marcada && l.situacao !== 'erro')

/** Impressão digital do arquivo: o mesmo arquivo dá as mesmas chaves, em qualquer computador. */
export async function digital(bytes: Uint8Array): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))
  return Array.from(h.subarray(0, 20), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Chave de criação da linha: a mesma linha do mesmo arquivo nunca vira dois cartões. */
export const chaveDaLinha = (dig: string, numero: number) => `imp-${dig}-${numero}`

export type Resultado = 'criado' | 'ja_criado' | 'de_outra_pessoa' | 'recusado' | 'nao_enviado'
export type Envio = { numero: number; resultado: Resultado; mensagem?: string }
type Resposta = { repetido?: boolean }
type Falha = { status: number; codigo: string; message: string }

/**
 * Manda as linhas marcadas, `paralelas` de cada vez. Recusa do servidor fica na linha e as outras seguem.
 * Sem conexão, sessão perdida ou servidor fora: para de mandar, e o que não foi fica "não enviado".
 * Mandar de novo continua de onde parou, porque a chave de cada linha não muda.
 */
export async function enviar(
  linhas: LinhaPrevia[],
  dig: string,
  criar: (dados: Record<string, unknown>) => Promise<Resposta>,
  aoAvancar: (feitos: number) => void,
  paralelas = 4,
): Promise<{ envios: Envio[]; parou: Falha | null }> {
  const envios: Envio[] = linhas.map((l) => ({ numero: l.numero, resultado: 'nao_enviado' }))
  let parou: Falha | null = null
  let proxima = 0
  let feitos = 0
  async function trabalhador() {
    while (!parou && proxima < linhas.length) {
      const i = proxima++
      const l = linhas[i]
      try {
        const r = await criar({ ...l.dados, chave_criacao: chaveDaLinha(dig, l.numero) })
        envios[i] = { numero: l.numero, resultado: r && r.repetido ? 'ja_criado' : 'criado' }
      } catch (e) {
        const f = e as Falha
        if (f && f.status === 409 && f.codigo === 'chave_em_uso') envios[i] = { numero: l.numero, resultado: 'de_outra_pessoa', mensagem: 'Outra pessoa já importou esta linha deste arquivo.' }
        else if (f && f.status === 400) envios[i] = { numero: l.numero, resultado: 'recusado', mensagem: f.message }
        else {
          parou = parou ?? { status: f?.status ?? 0, codigo: f?.codigo ?? '', message: f?.message ?? 'Falha ao gravar.' }
          envios[i] = { numero: l.numero, resultado: 'nao_enviado', mensagem: f?.message }
        }
      }
      aoAvancar(++feitos)
    }
  }
  await Promise.all(Array.from({ length: Math.min(paralelas, linhas.length) }, trabalhador))
  return { envios, parou }
}

/** Contagem do resultado, para a tela dizer o que aconteceu. */
export function contar(envios: Envio[]): Record<Resultado, number> {
  const c: Record<Resultado, number> = { criado: 0, ja_criado: 0, de_outra_pessoa: 0, recusado: 0, nao_enviado: 0 }
  for (const e of envios) c[e.resultado]++
  return c
}

/** Planilha modelo: o cabeçalho que a Central reconhece e uma aba que explica cada coluna. */
export function modelo(): Uint8Array<ArrayBuffer> {
  return gerarXlsx([
    { nome: 'Cartões', colunas: CAMPOS.map((c) => ({ nome: c.nome, largura: c.id === 'titulo' || c.id === 'descricao' ? 45 : 20 })), linhas: [] },
    { nome: 'Como preencher', colunas: [{ nome: 'Coluna', largura: 20 }, { nome: 'Como preencher', largura: 90 }], linhas: CAMPOS.map((c) => [{ texto: c.nome }, { texto: c.ajuda }]) },
  ])
}
