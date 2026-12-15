/**
 * Leituras de mensagens que as rotas de conversa compartilham: a última
 * mensagem de cada conversa, a borda da janela e os nomes das menções.
 *
 * Mudança intencional nº 3 (teto de 500): o `lastMessagesByConv` de hoje lia
 * TODAS as mensagens numa leitura de no máximo 500 e escolhia a mais recente
 * de cada conversa em memória; acima de 500, conversas ficavam sem prévia.
 * Aqui o Postgres escolhe (`DISTINCT ON`) só para as conversas pedidas, e o
 * resultado é o mesmo que o antigo daria se tudo coubesse na janela:
 *
 *   - "mais recente" = maior `String(timestamp || created_at || createdAt || "")`
 *     em comparação de TEXTO (por isso `COLLATE "C"`, que ordena como o `>` do
 *     JS para ISO), e no empate a gravação mais nova (`seq` maior: o findMany
 *     devolvia a mais nova primeiro e só trocava com `>` estrito);
 *   - o carimbo que não coube na coluna (ISO sem milissegundos, por exemplo)
 *     está em `extras` com o texto exato, e é esse texto que conta;
 *   - a conversa é `conversation_id || conversationId`.
 *
 * `media_data` sai mascarado: "1" quando há anexo, o valor falso como está
 * (`mascararCampos`, como 432 já pedia). Nenhum leitor de prévia usa o
 * conteúdo, só a existência (`m.media_data ? … : …`).
 */
import type { Pool, PoolClient } from 'pg'
import { T } from '../db/esquema.js'
import type { Linha } from '../db/tabela.js'
import type { Contexto } from '../nucleo/contexto.js'
import { digitos } from './telefone.js'

type Executor = Pool | PoolClient
type Obj = Record<string, any>

/** Texto de um campo de data como o objeto antigo o tinha: o de `extras` vence; senão a coluna em ISO. */
function textoDoCampo(campo: 'timestamp' | 'created_at'): string {
  const col = `"${campo}"`
  return `CASE WHEN extras ? '${campo}' THEN (CASE jsonb_typeof(extras->'${campo}')
      WHEN 'string' THEN extras->>'${campo}'
      WHEN 'number' THEN NULLIF(extras->>'${campo}', '0')
      ELSE NULL END)
    ELSE to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END`
}

/** `String(m.timestamp || m.created_at || m.createdAt || "")` em SQL (createdAt aqui = created_at). */
export const CHAVE_DE_RECENCIA = `COALESCE(NULLIF(${textoDoCampo('timestamp')}, ''), NULLIF(${textoDoCampo('created_at')}, ''), '')`

/** `m.conversation_id || m.conversationId` em SQL. */
const CONVERSA_DA_MENSAGEM = `COALESCE(NULLIF(conversation_id, ''), extras->>'conversationId')`

/** As colunas da mensagem, com `media_data` trocado pela marca de existência (sem ler o conteúdo). */
function colunasSemAnexo(): string {
  const cols = Object.keys(T.mensagens.colunas).map((c) =>
    c === 'media_data'
      ? `CASE WHEN media_data IS NULL THEN NULL WHEN octet_length(media_data) = 0 THEN '' ELSE '1' END AS media_data`
      : `"${c}"`,
  )
  return [...cols, 'extras', 'seq'].join(', ')
}

function falsoEmJs(v: unknown): boolean {
  return v === null || v === false || v === 0 || v === ''
}

/** Linha → objeto no formato de hoje, com o anexo mascarado como o `mascararCampos` da plataforma. */
function paraObjetoMascarado(row: Obj): Linha {
  const o = T.mensagens.paraObjeto(row)
  if ('media_data' in o && !falsoEmJs(o.media_data)) o.media_data = '1'
  return o
}

/** A conversa de uma mensagem, pela regra dos handlers. */
function conversaDe(m: Obj): string | null {
  return m.conversation_id || m.conversationId || null
}

/**
 * `lastMessagesByConv(Msg)` de 432 (3ad0d2bb; a 6ca70d8c dos outros 39
 * handlers é a mesma regra, sem chamador vivo): a última mensagem de cada
 * conversa pedida. Conversa sem mensagem fica fora do mapa.
 */
export async function ultimasPorConversa(db: Executor, convIds: string[]): Promise<Record<string, Linha>> {
  const ids = [...new Set(convIds.filter(Boolean).map(String))]
  if (!ids.length) return {}
  const r = await db.query(
    `SELECT DISTINCT ON (cid) * FROM (
       SELECT ${colunasSemAnexo()}, ${CONVERSA_DA_MENSAGEM} AS cid, ${CHAVE_DE_RECENCIA} AS chave
       FROM mensagens
       WHERE conversation_id = ANY($1::text[])
          OR (conversation_id = '' AND extras->>'conversationId' = ANY($1::text[]))
     ) x
     WHERE cid = ANY($1::text[])
     ORDER BY cid, chave COLLATE "C" DESC, seq DESC`,
    [ids],
  )
  const best: Record<string, Linha> = {}
  for (const row of r.rows) best[row.cid] = paraObjetoMascarado(row)
  return best
}

/**
 * `lastMessagesByConv(Msg, conversaId)` de 459 (0c93ad61): NÃO é a de maior
 * carimbo — é a ÚLTIMA GRAVADA (`findMany({ conversation_id, limit: 1 })`, e
 * a camada devolve a mais nova gravação primeiro). Sem nenhuma pelo
 * `conversation_id`, tenta `conversationId`. O mapa é chaveado pela conversa
 * da própria mensagem, como lá.
 */
export async function ultimaGravadaDaConversa(db: Executor, convId: string): Promise<Record<string, Linha>> {
  let r = await db.query(`SELECT ${colunasSemAnexo()} FROM mensagens WHERE conversation_id = $1 ORDER BY seq DESC LIMIT 1`, [String(convId)])
  if (!r.rows.length) {
    r = await db.query(
      `SELECT ${colunasSemAnexo()} FROM mensagens WHERE extras->'conversationId' = to_jsonb($1::text) ORDER BY seq DESC LIMIT 1`,
      [String(convId)],
    )
  }
  const best: Record<string, Linha> = {}
  for (const row of r.rows) {
    const m = paraObjetoMascarado(row)
    const cid = conversaDe(m)
    if (cid) best[cid] = m
  }
  return best
}

/**
 * A borda da janela de 432 (`loadDeps` f21cf8c6): a menor chave de recência
 * não vazia entre as mensagens lidas. Sem teto, "as lidas" são todas: é a
 * mensagem mais antiga do banco. Ver `serializarConversa` (`previa_indisponivel`).
 * Custa uma varredura de `mensagens`; só a lista (432) pede.
 */
export async function bordaDaJanela(db: Executor): Promise<string | null> {
  const r = await db.query(`SELECT min(chave COLLATE "C") AS borda FROM (SELECT ${CHAVE_DE_RECENCIA} AS chave FROM mensagens) x WHERE chave <> ''`)
  return (r.rows[0]?.borda as string | null) ?? null
}

// ── Menções (432 e 434) ─────────────────────────────────────────────────────

const MENCAO = /@\d{8,20}\b/

/** `_temMencao` (432, 434). */
export function temMencao(msgs: Array<Obj | null | undefined> | null | undefined): boolean {
  for (const m of msgs || []) if (MENCAO.test(String((m && m.body) || ''))) return true
  return false
}

export type NomesPorJid = Record<string, string>

/**
 * `_carregarNomes` (432, 434), devolvendo o mapa em vez de gravar no global
 * `_nomesPorJid`. Quem falou primeiro na ordem recebida dá o nome (mensagem
 * nossa leva o nome da conta, ou "Suporte Arara"); depois o cadastro de
 * contatos preenche o que falta, pelo LID e pelo telefone. Leitura que falha
 * é engolida, como lá.
 */
export async function carregarNomes(ctx: Pick<Contexto, 'plat'>, msgs: Obj[] | null | undefined): Promise<NomesPorJid> {
  const nomes: NomesPorJid = {}
  let nomeConta: string | null = null
  try {
    const cfg = ((await ctx.plat.models.SystemSettings.findMany({})) || []) as Obj[]
    nomeConta = (cfg[0] && cfg[0].waNomeDaConta) || null
  } catch {
    /* sem configuração */
  }
  for (const m of msgs || []) {
    const j = digitos(m.sender_jid || m.senderJid, 'dispositivo')
    if (!j) continue
    const fromMe = m.from_me != null ? m.from_me : m.fromMe
    if (fromMe) {
      if (!nomes[j]) nomes[j] = nomeConta || 'Suporte Arara'
      continue
    }
    const n = m.sender_name || m.senderName
    if (n && !nomes[j]) nomes[j] = String(n)
  }
  try {
    const Contato = ctx.plat.models.CompanyContact
    const cs = (Contato ? (await Contato.findMany({})) || [] : []) as Obj[]
    for (const c of cs) {
      if (!c.name || c.active === false) continue
      const a = digitos(c.lid, 'dispositivo')
      const b = digitos(c.whatsapp || c.phone, 'dispositivo')
      if (a && !nomes[a]) nomes[a] = String(c.name)
      if (b && !nomes[b]) nomes[b] = String(c.name)
    }
  } catch {
    /* sem contatos */
  }
  return nomes
}

/** As chaves que `comNomes` vai consultar para estes textos: o número e, até 13 dígitos, os 11 finais. */
function chavesDasMencoes(textos: string[]): string[] {
  const chaves = new Set<string>()
  for (const t of textos) {
    for (const m of String(t || '').matchAll(/@(\d{8,20})\b/g)) {
      chaves.add(m[1])
      if (m[1].length <= 13) chaves.add(m[1].slice(-11))
    }
  }
  return [...chaves]
}

/**
 * Os nomes de 432, onde a fonte era a JANELA INTEIRA de mensagens (todas, até
 * 500): sem teto, lê só as mensagens dos remetentes que alguma menção destes
 * textos cita, na mesma ordem (mais nova gravação primeiro), e roda
 * `carregarNomes` sobre elas. Para as chaves que `comNomes` consulta, o mapa
 * é o mesmo. Sem menção nenhuma, mapa vazio e nenhuma leitura (o `_temMencao`
 * de lá).
 */
export async function nomesDasMencoes(ctx: Pick<Contexto, 'plat' | 'db'>, textos: string[]): Promise<NomesPorJid> {
  const chaves = chavesDasMencoes(textos)
  if (!chaves.length) return {}
  const dig = `regexp_replace(split_part(regexp_replace(COALESCE(NULLIF(sender_jid, ''), extras->>'senderJid', ''), '@.*$', ''), ':', 1), '\\D', '', 'g')`
  const r = await ctx.db.query(`SELECT ${colunasSemAnexo()} FROM mensagens WHERE ${dig} = ANY($1::text[]) ORDER BY seq DESC`, [chaves])
  return carregarNomes(ctx, r.rows.map(paraObjetoMascarado))
}

/** `_comNomes` (432, 434): troca `@<número>` pelo nome, quando conhecido. */
export function comNomes(texto: unknown, nomes: NomesPorJid): string {
  return String(texto || '').replace(/@(\d{8,20})\b/g, (tudo, d: string) => {
    const n = (Object.prototype.hasOwnProperty.call(nomes, d) && nomes[d]) ||
      (d.length <= 13 && Object.prototype.hasOwnProperty.call(nomes, d.slice(-11)) && nomes[d.slice(-11)])
    return n ? '@' + n : tudo
  })
}
