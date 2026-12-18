/**
 * Uma tabela do banco `whatsapp`, vista no FORMATO DE HOJE.
 *
 * As rotas novas trabalham com objetos que têm os mesmos nomes de campo do
 * JSON antigo (`conversation_id`, `remote_jid`, `updated_at` em ISO…). Isso
 * mantém a tradução de cada rota fiel e deixa a bancada de paridade comparar
 * o estado gravado dos dois lados sem tradução no meio.
 *
 * Como um objeto vira linha:
 *   - campo que tem coluna e cabe no tipo dela vai para a coluna;
 *   - campo sem coluna, ou que não cabe no tipo (data inválida, número em
 *     texto…), vai para `extras` com o valor exato — a cópia nunca perde dado;
 *   - `null` explícito é guardado como coluna NULL mais a marca `k: null` em
 *     `extras`; ausente é coluna NULL sem marca. Assim o objeto volta com a
 *     chave `null` quando foi gravada assim, e sem a chave quando nunca foi.
 *
 * Como uma linha vira objeto: `{ ...colunas, ...extras }`, datas em ISO, mais
 * os apelidos `createdAt`/`updatedAt` que a camada antiga também devolvia.
 *
 * Diferença deliberada em relação à camada antiga: `atualizar` grava SÓ os
 * campos do patch. A antiga regravava o registro inteiro (`{...existente,
 * ...novo}`), e duas gravações concorrentes apagavam campo uma da outra.
 */
import type { Pool, PoolClient } from 'pg'
import { conversorDeArquivos } from './arquivos.js'

export type Tipo = 'text' | 'bool' | 'int' | 'ts' | 'json'
export type Linha = Record<string, unknown> & { id: string }

type Executor = Pool | PoolClient

/** Opções de leitura. Sem `limite`, lê tudo o que casar (não há teto de 500). */
export type Leitura = {
  limite?: number
  offset?: number
  /** Coluna e direção, ex.: `created_at desc` (padrão: a mais nova primeiro, como a camada antiga). */
  ordem?: string
}

function q(nome: string): string {
  return '"' + nome.replace(/"/g, '""') + '"'
}

function dataValida(v: unknown): Date | null {
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v : null
  if (typeof v === 'string' && v.trim()) {
    const d = new Date(v)
    return Number.isFinite(d.getTime()) ? d : null
  }
  if (typeof v === 'number' && Number.isFinite(v)) return new Date(v)
  return null
}

/** O valor cabe na coluna? Devolve o valor convertido, ou `undefined` se não cabe. */
function paraColuna(tipo: Tipo, v: unknown): unknown {
  if (v === null || v === undefined) return null
  switch (tipo) {
    case 'text':
      return typeof v === 'string' ? v : undefined
    case 'bool':
      return typeof v === 'boolean' ? v : undefined
    case 'int':
      return typeof v === 'number' && Number.isInteger(v) ? v : undefined
    case 'ts': {
      // Só string ISO (ou Date) vira coluna: número e texto livre ficam em
      // `extras` com o valor exato, para voltarem iguais.
      if (typeof v === 'number') return undefined
      const d = dataValida(v)
      if (!d) return undefined
      // Só aceita se voltar IGUAL: '2026-01-01' viraria '2026-01-01T00:00:00.000Z'
      // e mudaria o que o código lê. Texto que não é ISO completo fica em extras.
      if (typeof v === 'string' && d.toISOString() !== v) return undefined
      return d
    }
    case 'json':
      return JSON.stringify(v)
  }
}

function deColuna(tipo: Tipo, v: unknown): unknown {
  if (v === null || v === undefined) return null
  if (tipo === 'ts') return v instanceof Date ? v.toISOString() : String(v)
  return v
}

export class Tabela {
  readonly colunas: Record<string, Tipo>
  /** Campos guardados em disco (ver `db/arquivos.ts`). */
  readonly arquivos: readonly string[]

  constructor(
    readonly nome: string,
    colunas: Record<string, Tipo>,
    opcoes: { arquivos?: string[] } = {},
  ) {
    this.colunas = { id: 'text', ...colunas }
    this.arquivos = opcoes.arquivos ?? []
  }

  private async paraGravar(obj: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!this.arquivos.length) return obj
    const saida = { ...obj }
    for (const k of this.arquivos) {
      if (typeof saida[k] === 'string') saida[k] = await conversorDeArquivos().paraGravar(saida[k])
    }
    return saida
  }

  /** Separa um objeto em colunas e extras. Chaves com `undefined` são ignoradas. */
  separar(obj: Record<string, unknown>): { cols: Record<string, unknown>; extras: Record<string, unknown>; nulas: string[] } {
    const cols: Record<string, unknown> = {}
    const extras: Record<string, unknown> = {}
    const nulas: string[] = []
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) continue
      if (k === 'extras' || k === 'createdAt' || k === 'updatedAt') continue
      const tipo = this.colunas[k]
      if (!tipo) {
        extras[k] = v
        continue
      }
      if (v === null) {
        cols[k] = null
        extras[k] = null
        continue
      }
      const conv = paraColuna(tipo, v)
      if (conv === undefined) {
        // Não cabe no tipo: o valor exato vai para extras, a coluna fica NULL.
        extras[k] = v
        nulas.push(k)
      } else {
        cols[k] = conv
      }
    }
    return { cols, extras, nulas }
  }

  paraObjeto(row: Record<string, unknown>): Linha {
    const out: Record<string, unknown> = {}
    const extras = (row.extras ?? {}) as Record<string, unknown>
    for (const [k, tipo] of Object.entries(this.colunas)) {
      // Coluna NULL sem marca em extras = campo que nunca foi gravado: fica fora.
      if (row[k] !== null && row[k] !== undefined) out[k] = deColuna(tipo, row[k])
    }
    for (const [k, v] of Object.entries(extras)) {
      // Um valor em extras com o nome de uma coluna é o `null` explícito ou o
      // valor que não cabia no tipo (a coluna ficou NULL, ou com o padrão, como
      // created_at): o valor exato é o de extras, e ele vence.
      out[k] = v
    }
    for (const k of this.arquivos) if (out[k] !== undefined) out[k] = conversorDeArquivos().paraLer(out[k])
    if ('created_at' in this.colunas) out.createdAt = out.created_at ?? null
    if ('updated_at' in this.colunas) out.updatedAt = out.updated_at ?? out.created_at ?? null
    return out as Linha
  }

  private ondeDe(filtro: Record<string, unknown>, params: unknown[]): string {
    const partes: string[] = []
    for (const [k, v] of Object.entries(filtro)) {
      if (v === undefined) continue
      const tipo = this.colunas[k]
      if (tipo) {
        if (v === null) {
          partes.push(`${q(k)} IS NULL`)
          continue
        }
        const conv = paraColuna(tipo, v)
        if (conv === undefined) {
          // Valor fora do tipo: só casa com o mesmo valor guardado em extras.
          params.push(JSON.stringify(v))
          partes.push(`extras->${lit(k)} = $${params.length}::jsonb`)
          continue
        }
        params.push(conv)
        partes.push(`${q(k)} = $${params.length}${tipo === 'json' ? '::jsonb' : ''}`)
      } else {
        if (v === null) {
          partes.push(`(extras->${lit(k)}) IS NULL OR extras->${lit(k)} = 'null'::jsonb`)
          continue
        }
        params.push(JSON.stringify(v))
        partes.push(`extras->${lit(k)} = $${params.length}::jsonb`)
      }
    }
    return partes.length ? 'WHERE ' + partes.map((p) => `(${p})`).join(' AND ') : ''
  }

  private ordemDe(ordem?: string): string {
    // Padrão: a mais nova gravação primeiro, a ordem do findMany de hoje.
    if (!ordem) return `${q('seq')} DESC`
    const [col, dir] = ordem.trim().split(/\s+/)
    if (!col || !(col in this.colunas || col === 'seq')) throw new Error(`Ordem inválida em ${this.nome}: ${ordem}`)
    const d = (dir || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC'
    return `${q(col)} ${d} NULLS LAST, ${q('seq')} ${d}`
  }

  async porId(db: Executor, id: string): Promise<Linha | null> {
    const r = await db.query(`SELECT * FROM ${q(this.nome)} WHERE id = $1`, [String(id)])
    return r.rows[0] ? this.paraObjeto(r.rows[0]) : null
  }

  async buscar(db: Executor, filtro: Record<string, unknown> = {}, leitura: Leitura = {}): Promise<Linha[]> {
    const params: unknown[] = []
    const onde = this.ondeDe(filtro, params)
    let sql = `SELECT * FROM ${q(this.nome)} ${onde} ORDER BY ${this.ordemDe(leitura.ordem)}`
    if (leitura.limite !== undefined) {
      params.push(Math.max(0, Math.floor(leitura.limite)))
      sql += ` LIMIT $${params.length}`
    }
    if (leitura.offset) {
      params.push(Math.max(0, Math.floor(leitura.offset)))
      sql += ` OFFSET $${params.length}`
    }
    const r = await db.query(sql, params)
    return r.rows.map((row) => this.paraObjeto(row))
  }

  async contar(db: Executor, filtro: Record<string, unknown> = {}): Promise<number> {
    const params: unknown[] = []
    const r = await db.query(`SELECT count(*)::int AS n FROM ${q(this.nome)} ${this.ondeDe(filtro, params)}`, params)
    return r.rows[0].n as number
  }

  /** Insere. Devolve `null` quando `ignorarConflito` e a linha já existia (pela chave única). */
  async criar(db: Executor, obj: Record<string, unknown>, opcoes: { ignorarConflito?: boolean } = {}): Promise<Linha | null> {
    if (!obj.id || typeof obj.id !== 'string') throw new Error(`${this.nome}.criar: id obrigatório`)
    const { cols, extras } = this.separar(await this.paraGravar(obj))
    const nomes = Object.keys(cols)
    const valores = nomes.map((n) => cols[n])
    nomes.push('extras')
    valores.push(JSON.stringify(extras))
    const marcadores = nomes.map((n, i) => `$${i + 1}${this.colunas[n] === 'json' || n === 'extras' ? '::jsonb' : ''}`)
    const conflito = opcoes.ignorarConflito ? ' ON CONFLICT DO NOTHING' : ''
    const r = await db.query(
      `INSERT INTO ${q(this.nome)} (${nomes.map(q).join(', ')}) VALUES (${marcadores.join(', ')})${conflito} RETURNING *`,
      valores,
    )
    return r.rows[0] ? this.paraObjeto(r.rows[0]) : null
  }

  /**
   * Grava só os campos do patch. Devolve a linha atualizada, ou `null` se o id
   * não existe (a camada antiga lançava; quem precisa do erro confere o null).
   */
  async atualizar(db: Executor, id: string, patch: Record<string, unknown>): Promise<Linha | null> {
    const { cols, extras, nulas } = this.separar(await this.paraGravar(patch))
    delete cols.id
    const sets: string[] = []
    const params: unknown[] = [String(id)]
    for (const [k, v] of Object.entries(cols)) {
      params.push(v)
      sets.push(`${q(k)} = $${params.length}${this.colunas[k] === 'json' ? '::jsonb' : ''}`)
    }
    for (const k of nulas) sets.push(`${q(k)} = NULL`)
    // Chave que agora cabe na coluna sai de extras; a que não cabe (ou é null
    // explícito) entra.
    const sairDeExtras = Object.keys(cols).filter((k) => cols[k] !== null)
    let expr = 'extras'
    if (sairDeExtras.length) {
      params.push(sairDeExtras)
      expr = `(${expr} - $${params.length}::text[])`
    }
    if (Object.keys(extras).length) {
      params.push(JSON.stringify(extras))
      expr = `(${expr} || $${params.length}::jsonb)`
    }
    if (expr !== 'extras') sets.push(`extras = ${expr}`)
    if (!sets.length) return this.porId(db, id)
    const r = await db.query(`UPDATE ${q(this.nome)} SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, params)
    return r.rows[0] ? this.paraObjeto(r.rows[0]) : null
  }

  async apagar(db: Executor, id: string): Promise<boolean> {
    const r = await db.query(`DELETE FROM ${q(this.nome)} WHERE id = $1`, [String(id)])
    return (r.rowCount ?? 0) > 0
  }
}

/** Literal SQL seguro para uma chave de extras (só [A-Za-z0-9_]; o resto é recusado). */
function lit(chave: string): string {
  if (!/^[A-Za-z0-9_]+$/.test(chave)) throw new Error(`Chave inválida para filtro: ${chave}`)
  return `'${chave}'`
}
