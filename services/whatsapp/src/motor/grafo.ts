/**
 * O grafo do fluxo: o que o motor (485), o simulador (490k) e o editor (450,
 * 451, 462, 482, 483) repetiam, cada um na sua cópia, e agora existe uma vez.
 *
 *   - `indexar`, `textoDoMenu`, `escolher`, `normal`, `validarResposta`: as
 *     cópias de 485 e 490k são iguais (o simulador dizia ser "cópia do motor");
 *   - `ordenarFluxos`/`fluxoNoAr`: a regra de qual fluxo está no ar (485) e a
 *     ordem da lista do editor (450) — a mesma comparação;
 *   - `validarGrafo`: idêntico em 462 e 483 (mesmo texto);
 *   - `GRAFO_PADRAO`: o fluxo-semente de 450, 451 e 482.
 */

type Obj = Record<string, any>

export type No = { id: string; type?: string; data?: Obj; [k: string]: unknown }
export type Grafo = { root?: string; nodes: No[]; edges?: Obj[]; [k: string]: unknown }
export type GrafoIndexado = { porId: Record<string, No>; saidas: Record<string, string> }

/** O fluxo que 450 semeia e 451/482 usam como rascunho padrão (o mesmo literal nos três). */
export const GRAFO_PADRAO: Grafo = {
  root: 'inicio',
  nodes: [
    { id: 'inicio', type: 'menu', position: { x: 0, y: 0 }, data: { label: 'Início', text: 'Olá! Como podemos ajudar?', options: [{ id: 'atendente', label: 'Falar com um atendente' }] } },
    { id: 'atendente', type: 'handoff', position: { x: 280, y: 0 }, data: { label: 'Atendente — suporte', text: 'Certo! Já estou chamando um atendente para continuar com você.', area: 'suporte' } },
  ],
  edges: [{ id: 'inicio--opt:atendente--atendente', source: 'inicio', target: 'atendente', sourceHandle: 'opt:atendente', label: 'Falar com um atendente' }],
}

/** Uma cópia nova do padrão (cada gravação leva o seu objeto). */
export function grafoPadrao(): Grafo {
  return structuredClone(GRAFO_PADRAO)
}

/** `porId` e `saidas` (`origem|porta` → destino; porta ausente é `next`). */
export function indexar(g: Grafo): GrafoIndexado {
  const porId: Record<string, No> = {}
  for (const n of g.nodes) porId[n.id] = n
  const saidas: Record<string, string> = {}
  for (const e of g.edges || []) saidas[e.source + '|' + (e.sourceHandle || 'next')] = e.target
  return { porId, saidas }
}

export function normal(s: unknown): string {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
}

export function textoDoMenu(no: No): string {
  const data = no.data as Obj
  const linhas = [data.text || '']
  const ops = data.options || []
  for (let i = 0; i < ops.length; i++) linhas.push(i + 1 + '. ' + ops[i].label)
  if (ops.length) linhas.push('\nResponda com o número da opção.')
  return linhas.join('\n')
}

/** Casa a resposta pelo `rowId` da lista, pelo número ou pelo texto da opção. */
export function escolher(no: No, resposta: unknown): Obj | null {
  const ops: Obj[] = (no.data as Obj).options || []
  const cru = String(resposta || '').trim()
  // Laços por índice, como lá: `options` que não é array não lança.
  for (let r = 0; r < ops.length; r++) if (String(ops[r].id) === cru) return ops[r]
  const soNumero = cru.replace(/[^0-9]/g, '')
  if (soNumero && soNumero.length <= 2) {
    const idx = parseInt(soNumero, 10) - 1
    if (idx >= 0 && idx < ops.length) return ops[idx]
  }
  const alvo = normal(cru)
  if (!alvo) return null
  for (let i = 0; i < ops.length; i++) {
    const rot = normal(ops[i].label)
    if (rot === alvo || (alvo.length >= 4 && rot.indexOf(alvo) >= 0)) return ops[i]
  }
  return null
}

/** Os validadores da pergunta (`_VALIDACOES` de 485 = `_VALIDA_SIM` de 490k): devolvem o valor limpo ou `null`. */
export const VALIDACOES: Record<string, (t: unknown) => string | null> = {
  qualquer: (t) => String(t || '').trim() || null,
  numero: (t) => {
    const so = String(t || '').replace(/[^0-9]/g, '')
    return so ? so : null
  },
  email: (t) => {
    const v = String(t || '').trim().toLowerCase()
    return /^[^@\s]+@[^@\s.]+\.[^@\s]{2,}$/.test(v) ? v : null
  },
  telefone: (t) => {
    const so = String(t || '').replace(/[^0-9]/g, '')
    if (so.length === 10 || so.length === 11) return '55' + so
    if (so.length === 12 || so.length === 13) return so
    return null
  },
  cnpj: (t) => {
    const so = String(t || '').replace(/[^0-9]/g, '')
    if (so.length !== 14) return null
    const calc = (base: string, pesos: number[]) => {
      let soma = 0
      for (let i = 0; i < pesos.length; i++) soma += parseInt(base[i], 10) * pesos[i]
      const r = soma % 11
      return r < 2 ? 0 : 11 - r
    }
    const d1 = calc(so, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])
    const d2 = calc(so, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])
    if (parseInt(so[12], 10) !== d1 || parseInt(so[13], 10) !== d2) return null
    return so
  },
}

export function validarResposta(no: No, texto: unknown): string | null {
  const regra = String((no.data && no.data.validacao) || 'qualquer')
  // `hasOwnProperty`: a cópia antiga fazia `_VALIDACOES[regra] || qualquer`, e
  // uma regra "constructor" pegaria a função do protótipo. Com o objeto literal
  // de lá, `({}).constructor` é `Object`, que devolve um objeto (não-null) para
  // qualquer texto: o mesmo que aqui fazemos com `herdada`.
  const fn = Object.prototype.hasOwnProperty.call(VALIDACOES, regra) ? VALIDACOES[regra] : herdada(regra)
  return fn(texto)
}

/** O que `objeto[regra]` devolveria por herança (as regras sem validador próprio caem em `qualquer`). */
function herdada(regra: string): (t: unknown) => any {
  const f = (({} as Obj)[regra])
  return typeof f === 'function' ? (t: unknown) => f(t) : VALIDACOES.qualquer
}

/** A ordem do editor e do motor: prioridade, depois o mais antigo, depois o id. */
export function compararFluxos(a: Obj, b: Obj): number {
  const pa = Number(a.priority || 0)
  const pb = Number(b.priority || 0)
  if (pa !== pb) return pa - pb
  const ca = String(a.created_at || a.createdAt || '')
  const cb = String(b.created_at || b.createdAt || '')
  if (ca !== cb) return ca < cb ? -1 : 1
  return String(a.id) < String(b.id) ? -1 : 1
}

/** O fluxo no ar: entre os habilitados e publicados, o primeiro na ordem acima. */
export function fluxoNoAr(fluxos: Obj[]): Obj | null {
  const cand = fluxos.filter((f) => f && f.enabled !== false && f.published)
  cand.sort(compararFluxos)
  return cand[0] || null
}

// ── Validação do grafo (462, 483; espelho de validarGrafo() do front) ───────

const TIPOS: Record<string, 1> = { menu: 1, content: 1, handoff: 1, condition: 1, tag: 1, question: 1, delay: 1, assistant: 1, random: 1, integration: 1 }

export function validarGrafo(g: any): { erros: string[]; avisos: string[] } {
  const erros: string[] = []
  const avisos: string[] = []
  if (!g || typeof g !== 'object' || Array.isArray(g)) return { erros: ['O fluxo não é um objeto.'], avisos: [] }
  if (!Array.isArray(g.nodes) || !g.nodes.length) return { erros: ['O fluxo não tem nenhum card.'], avisos: [] }
  if (g.edges !== undefined && !Array.isArray(g.edges)) return { erros: ['As ligações do fluxo não são uma lista.'], avisos: [] }
  // Objeto comum, como lá: `porId["constructor"]` é verdadeiro por herança e
  // acusa "dois cards" num card chamado assim — a cópia é literal.
  const porId: Obj = {}
  for (let i = 0; i < g.nodes.length; i++) {
    const n = g.nodes[i]
    const onde = 'card ' + (i + 1)
    if (!n || typeof n !== 'object') { erros.push(onde + ': não é um objeto.'); continue }
    const id = String(n.id == null ? '' : n.id)
    if (!id) { erros.push(onde + ': está sem id.'); continue }
    if (porId[id]) { erros.push('há dois cards com o id "' + id + '".'); continue }
    porId[id] = n
    if (!n.type || !(TIPOS as Obj)[String(n.type)]) {
      erros.push('card "' + id + '": tipo "' + String(n.type) + '" não existe.')
      continue
    }
    if (!n.data || typeof n.data !== 'object') { erros.push('card "' + id + '": está sem conteúdo.'); continue }
    if (n.type === 'menu') {
      const ops = n.data.options
      if (!Array.isArray(ops) || !ops.length) {
        erros.push('menu "' + id + '": menu sem opção nenhuma não deixa o cliente escolher nada.')
      } else {
        const vistos: Obj = {}
        for (let o = 0; o < ops.length; o++) {
          const op = ops[o] || {}
          const oid = String(op.id == null ? '' : op.id)
          if (!oid) { erros.push('menu "' + id + '": a opção ' + (o + 1) + ' está sem id.'); continue }
          if (vistos[oid]) { erros.push('menu "' + id + '": duas opções com o id "' + oid + '".'); continue }
          vistos[oid] = 1
          if (!String(op.label || '').trim()) erros.push('menu "' + id + '": a opção "' + oid + '" está sem texto.')
        }
      }
      if (!String(n.data.text || '').trim()) avisos.push('menu "' + id + '": está sem a pergunta.')
    }
    if ((n.type === 'content' || n.type === 'handoff') && !String(n.data.text || '').trim()) {
      avisos.push('card "' + id + '": está sem mensagem.')
    }
    if (n.type === 'menu' || n.type === 'question') {
      const sr = n.data.semRespostaMin
      if (sr !== undefined && sr !== null && String(sr) !== '') {
        const srn = Number(sr)
        if (!isFinite(srn) || Math.floor(srn) !== srn || srn < 0 || srn > 1440) {
          erros.push('card "' + id + '": o prazo de espera pela resposta precisa ser um número inteiro de 0 a 1440 minutos (0 = espera para sempre).')
        }
      }
    }
    if (n.type === 'question') {
      if (!String(n.data.text || '').trim()) {
        erros.push('pergunta "' + id + '": está sem a pergunta — o cliente não saberia o que responder.')
      }
      const tt = n.data.tentativas
      if (tt !== undefined && (!isFinite(Number(tt)) || Number(tt) < 1)) {
        erros.push('pergunta "' + id + '": o número de tentativas precisa ser 1 ou mais.')
      }
    }
  }
  const raiz = g.root ? String(g.root) : g.nodes[0] && String(g.nodes[0].id)
  if (!raiz || !porId[raiz]) erros.push('o fluxo não tem começo: a raiz aponta para um card que não existe.')

  const saidas: Obj = {}
  for (let e = 0; e < (g.edges || []).length; e++) {
    const ed = g.edges[e] || {}
    const de = String(ed.source == null ? '' : ed.source)
    const para = String(ed.target == null ? '' : ed.target)
    if (!porId[de]) { erros.push('ligação ' + (e + 1) + ': sai de um card que não existe ("' + de + '").'); continue }
    if (!porId[para]) { erros.push('ligação ' + (e + 1) + ': vai para um card que não existe ("' + para + '").'); continue }
    saidas[de + '|' + (ed.sourceHandle || 'next')] = para
  }
  if (erros.length) return { erros, avisos }

  for (const k in porId) {
    const no = porId[k]
    if (no.type === 'menu' || no.type === 'question') {
      const p = Number((no.data && no.data.semRespostaMin) || 0)
      const temSaida = !!saidas[k + '|timeout']
      if (p > 0 && !temSaida) {
        avisos.push('card "' + k + '": espera ' + p + ' min por resposta, mas a saída "sem resposta" não está ligada — nada vai acontecer quando o prazo vencer.')
      }
      if (!(p > 0) && temSaida) {
        avisos.push('card "' + k + '": a saída "sem resposta" está ligada, mas o card não tem prazo de espera — esse caminho nunca vai ser usado.')
      }
    }
    if (no.type === 'menu') {
      const ops2 = no.data.options || []
      for (const op of ops2) {
        if (!saidas[k + '|opt:' + op.id]) {
          avisos.push('menu "' + k + '": a opção "' + (op.label || op.id) + '" não leva a nenhum card — quem escolher vai para uma pessoa.')
        }
      }
    }
    if (no.type === 'condition') {
      if (!saidas[k + '|true']) avisos.push('condição "' + k + '": a saída Sim não está ligada; o fluxo para aí.')
      if (!saidas[k + '|false']) avisos.push('condição "' + k + '": a saída Não não está ligada; o fluxo para aí.')
    }
  }
  const vistos2: Obj = {}
  const fila: unknown[] = [raiz]
  while (fila.length) {
    const atual = fila.shift() as string
    if (!atual || vistos2[atual]) continue
    vistos2[atual] = 1
    for (const chave in saidas) if (chave.slice(0, chave.lastIndexOf('|')) === atual) fila.push(saidas[chave])
  }
  for (const k2 in porId) if (!vistos2[k2]) avisos.push('card "' + k2 + '": não é alcançável a partir do começo do fluxo.')
  return { erros, avisos }
}
