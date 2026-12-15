/**
 * Os mapas que `serializarConversa` consulta (o `loadDeps` de hoje).
 *
 * `loadDeps` tinha 2 variantes; só uma tem chamador:
 *   - f21cf8c6 (432, a lista): é a que vem para cá, como `carregarDeps`;
 *   - 1bd27cd7 (copiada em 40 handlers): nenhum deles chama. Ela lia as 9
 *     tabelas inteiras; o resultado, para as conversas serializadas, é o
 *     mesmo de `carregarDeps`.
 * `loadDepsDaConversa` (433 sem última mensagem; 459 com a última GRAVADA)
 * vem como `carregarDepsDaConversa`, com a diferença virando parâmetro.
 *
 * O que muda de propósito (mudança nº 3, teto de 500): as tabelas do
 * WhatsApp (setores, motivos, etiquetas, vínculos de etiqueta, mensagens) são
 * lidas só para os ids que as conversas citam, sem teto. Para as conversas
 * pedidas, os mapas dão o mesmo `serializeConv` que a leitura inteira daria
 * abaixo de 500 linhas.
 *
 * O que fica como estava: as tabelas da plataforma (Profile, Company,
 * CompanyContact, Ticket) continuam lidas pela camada da plataforma, do mesmo
 * jeito que 432 lia — inteiras (com o teto dela), ou por id até 150 ids, com
 * o remendo dos chamados quando a leitura vem cortada em 500.
 *
 * Cache: 432 guardava 60 s, em `globalThis`, os índices de equipe, setores,
 * empresas, motivos e etiquetas. Aqui `CacheDeEstaveis` (opcional) guarda só
 * os da plataforma (equipe e empresas); setores, motivos e etiquetas vêm do
 * banco próprio a cada chamada, por id — nunca mais velhos que o banco.
 */
import type { Pool, PoolClient } from 'pg'
import { T } from '../db/esquema.js'
import type { Linha, Tabela } from '../db/tabela.js'
import type { Contexto, ModelApi } from '../nucleo/contexto.js'
import { bordaDaJanela, ultimaGravadaDaConversa, ultimasPorConversa } from './mensagens.js'
import type { Deps } from './serializar.js'
import { indexarPorId, juntarPorRecencia } from './util.js'

type Executor = Pool | PoolClient
type Obj = Record<string, any>

/** Teto de leitura da plataforma: exatamente 500 devolvidos = tabela cortada (432 `_TETO_LEITURA`). */
export const TETO_LEITURA = 500
/** Chamados faltantes buscados um a um quando a leitura vem cortada (432 `_TETO_CHAMADOS_AVULSOS`). */
export const TETO_CHAMADOS_AVULSOS = 60
/** Até quantos ids distintos a busca é por id (432 `_TETO_BUSCAS_POR_ID`). */
export const TETO_BUSCAS_POR_ID = 150
/** Buscas por id em voo ao mesmo tempo (432 `_BUSCAS_AO_MESMO_TEMPO`). */
export const BUSCAS_AO_MESMO_TEMPO = 10
/** Validade do cache das tabelas estáveis (432 `_TTL_DEPS_MS`). */
export const TTL_DEPS_MS = 60 * 1000

/** O cache de 432 (`_caixaDeDeps`/`_estavelIndexada`): índice montado, por nome, com validade. */
export class CacheDeEstaveis {
  private caixa = new Map<string, { em: number; indice: Record<string, Obj> }>()

  async indexada(nome: string, modelo: ModelApi | undefined, agoraMs: number): Promise<Record<string, Obj>> {
    if (!modelo) return {}
    const guardado = this.caixa.get(nome)
    if (guardado && agoraMs - guardado.em < TTL_DEPS_MS) return guardado.indice
    // Leitura que lança derruba a chamada e não entra no cache (como lá).
    const indice = indexarPorId((await modelo.findMany({})) as Obj[])
    this.caixa.set(nome, { em: agoraMs, indice })
    return indice
  }
}

/** `_idsCitados` (432): ids distintos do campo (ou do apelido camelCase), na ordem. */
export function idsCitados(rows: Obj[] | null | undefined, campo: string, campoCamel: string): string[] {
  const vistos = new Set<string>()
  const ids: string[] = []
  for (const r0 of rows || []) {
    const r = r0 || {}
    const id = r[campo] || r[campoCamel] || null
    if (!id || vistos.has(id)) continue
    vistos.add(id)
    ids.push(String(id))
  }
  return ids
}

/**
 * `_buscarPorId` (432): `findById` em lotes de 10; busca que falha, não acha
 * ou volta sem id fica fora do índice (a conversa aparece sem o vínculo).
 */
export async function buscarPorId(modelo: ModelApi, ids: string[]): Promise<Record<string, Obj>> {
  const indice: Record<string, Obj> = {}
  for (let i = 0; i < ids.length; i += BUSCAS_AO_MESMO_TEMPO) {
    const lote = ids.slice(i, i + BUSCAS_AO_MESMO_TEMPO)
    const achados = await Promise.allSettled(lote.map((id) => Promise.resolve().then(() => modelo.findById(id))))
    for (const res of achados) {
      if (res.status !== 'fulfilled' || !res.value || !(res.value as Obj).id) continue
      indice[(res.value as Obj).id] = res.value as Obj
    }
  }
  return indice
}

/** Linhas de uma tabela do WhatsApp pelos ids, como índice por id. */
async function porIds(db: Executor, t: Tabela, ids: string[]): Promise<Record<string, Linha>> {
  const unicos = [...new Set(ids.filter(Boolean).map(String))]
  if (!unicos.length) return {}
  const r = await db.query(`SELECT * FROM "${t.nome}" WHERE id = ANY($1::text[]) ORDER BY seq DESC`, [unicos])
  return indexarPorId(r.rows.map((row) => t.paraObjeto(row)))
}

/** Vínculos de etiqueta das conversas, mais nova gravação primeiro (a ordem do `ConvTag.findMany({})`). */
async function vinculosDeEtiqueta(db: Executor, convIds: string[]): Promise<Linha[]> {
  const ids = [...new Set(convIds.filter(Boolean).map(String))]
  if (!ids.length) return []
  const r = await db.query(
    `SELECT * FROM conversa_tags
     WHERE conversation_id = ANY($1::text[]) OR extras->>'conversationId' = ANY($1::text[])
     ORDER BY seq DESC`,
    [ids],
  )
  return r.rows.map((row) => T.conversaTags.paraObjeto(row))
}

export type OpcoesDeps = {
  /** Calcular a borda da janela (só a lista, 432, usa: `previa_indisponivel`). */
  bordaJanela?: boolean
  /** O cache de 60 s de equipe e empresas. Sem ele, lê a cada chamada. */
  cache?: CacheDeEstaveis
}

/**
 * `loadDeps(m, slug, rows)` de 432 (f21cf8c6), para as conversas `rows`.
 */
export async function carregarDeps(ctx: Contexto, rows: Obj[], op: OpcoesDeps = {}): Promise<Deps> {
  const convIds = rows.map((r) => r && r.id).filter(Boolean) as string[]
  const lastByConv = await ultimasPorConversa(ctx.db, convIds)
  const borda = op.bordaJanela ? await bordaDaJanela(ctx.db) : null
  const agoraMs = ctx.relogio.agora()
  const M = ctx.plat.models

  const estavel = (nome: string, modelo: ModelApi | undefined) =>
    op.cache ? op.cache.indexada(nome, modelo, agoraMs) : modelo ? modelo.findMany({}).then((l) => indexarPorId(l as Obj[])) : Promise.resolve({})
  const profiles = await estavel('profiles', M.Profile)
  const depts = await porIds(ctx.db, T.departamentos, idsCitados(rows, 'department_id', 'departmentId'))
  const companies = await estavel('companies', M.Company)
  const closes = await porIds(ctx.db, T.motivos, idsCitados(rows, 'close_reason_id', 'closeReasonId'))

  // Contatos: por id até 150 ids; acima, a tabela inteira (432).
  let contacts: Record<string, Obj> = {}
  if (M.CompanyContact) {
    const idsC = idsCitados(rows, 'company_contact_id', 'companyContactId')
    contacts = idsC.length <= TETO_BUSCAS_POR_ID ? await buscarPorId(M.CompanyContact, idsC) : indexarPorId((await M.CompanyContact.findMany({})) as Obj[])
  }

  // Chamados: por id até 150 ids; acima, a tabela inteira e, se ela vier
  // cortada (exatamente 500), os que faltam um a um, até 60 (432).
  let tickets: Record<string, Obj> = {}
  const idsT = idsCitados(rows, 'ticket_id', 'ticketId')
  if (M.Ticket && idsT.length <= TETO_BUSCAS_POR_ID) {
    tickets = await buscarPorId(M.Ticket, idsT)
  } else if (M.Ticket) {
    const lidos = ((await M.Ticket.findMany({})) || []) as Obj[]
    tickets = indexarPorId(lidos)
    if (lidos.length === TETO_LEITURA) {
      const faltando: string[] = []
      const jaPedido = new Set<string>()
      for (const r0 of rows || []) {
        const cr = r0 || {}
        const tid = cr.ticket_id || cr.ticketId || null
        if (!tid || tickets[tid] || jaPedido.has(tid)) continue
        jaPedido.add(tid)
        faltando.push(tid)
      }
      const alvos = faltando.slice(0, TETO_CHAMADOS_AVULSOS)
      if (alvos.length) {
        const Ticket = M.Ticket
        const achados = await Promise.allSettled(alvos.map((id) => Ticket.findById(String(id))))
        for (const res of achados) {
          if (res.status !== 'fulfilled' || !res.value || !(res.value as Obj).id) continue
          tickets[(res.value as Obj).id] = res.value as Obj
        }
      }
    }
  }

  const convTags = await vinculosDeEtiqueta(ctx.db, convIds)
  const tags = await porIds(ctx.db, T.tags, convTags.map((l) => (l.tag_id || l.tagId) as string))
  return { bordaJanela: borda, lastByConv, profiles, depts, companies, contacts, tickets, closes, tags, convTags }
}

export type OpcoesDepsDaConversa = {
  /**
   * `nenhuma`: 433 (o painel lateral não lê `last_message`; sai `null`).
   * `gravacao`: 459 (a ÚLTIMA GRAVADA da conversa, não a de maior carimbo).
   */
  ultima: 'nenhuma' | 'gravacao'
}

/**
 * `loadDepsDaConversa` (806bdd05 em 433, d24f8c49 em 459): só o que esta
 * conversa cita, um `findById` por mapa. Leitura que lança derruba a chamada
 * (lá não havia try).
 */
export async function carregarDepsDaConversa(ctx: Contexto, c: Obj, op: OpcoesDepsDaConversa): Promise<Deps> {
  const lastByConv = op.ultima === 'gravacao' ? await ultimaGravadaDaConversa(ctx.db, c.id) : {}
  const M = ctx.plat.models
  const um = async (Model: ModelApi | undefined, id: unknown): Promise<Record<string, Obj>> => {
    const o: Record<string, Obj> = {}
    if (!Model || !id) return o
    const r = (await Model.findById(String(id))) as Obj | null
    if (r) o[r.id] = r
    return o
  }
  const umDaqui = async (t: Tabela, id: unknown): Promise<Record<string, Obj>> => {
    const o: Record<string, Obj> = {}
    if (!id) return o
    const r = await t.porId(ctx.db, String(id))
    if (r) o[r.id] = r
    return o
  }
  const profiles = await um(M.Profile, c.assigned_to_id || c.assignedToId)
  const depts = await umDaqui(T.departamentos, c.department_id || c.departmentId)
  const companies = await um(M.Company, c.company_id || c.companyId)
  const contacts = await um(M.CompanyContact, c.company_contact_id || c.companyContactId)
  const tickets = await um(M.Ticket, c.ticket_id || c.ticketId)
  const closes = await umDaqui(T.motivos, c.close_reason_id || c.closeReasonId)
  const convTags = juntarPorRecencia(
    await T.conversaTags.buscar(ctx.db, { conversation_id: c.id }),
    await T.conversaTags.buscar(ctx.db, { conversationId: c.id }),
  )
  const tags: Record<string, Obj> = {}
  const vistos = new Set<string>()
  for (const l of convTags) {
    const tagId = (l.tag_id || l.tagId) as string
    if (!tagId || vistos.has(tagId)) continue
    vistos.add(tagId)
    const t = await T.tags.porId(ctx.db, String(tagId))
    if (t) tags[t.id] = t
  }
  return { lastByConv, profiles, depts, companies, contacts, tickets, closes, tags, convTags }
}
