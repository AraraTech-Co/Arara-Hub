/**
 * Copia o histórico do WhatsApp da plataforma (`model_records`) para o banco
 * próprio. SÓ LÊ a plataforma (a sessão é aberta em modo somente leitura); no
 * banco `whatsapp`, grava por id (rodar de novo atualiza, não duplica).
 *
 *   node dist/services/whatsapp/scripts/copiar-historico.js            copia
 *   node dist/services/whatsapp/scripts/copiar-historico.js --contar   só conta, não grava
 *
 * Variáveis: DATABASE_URL (plataforma, leitura), WA_DATABASE_URL (destino),
 * WA_APP_SLUG (padrão portal-suporte). Anexo em base64 que ainda estiver
 * dentro da linha vai para o disco (ARQUIVOS_DIR), como a API já faz com os
 * novos; marcador `arquivo:` é copiado como está.
 *
 * Campo `created_at`/`updated_at` ausente na linha recebe o carimbo do registro
 * (é o que o código de hoje lê quando o campo falta: `createdAt`/`updatedAt`).
 *
 * Ordem: por `created_at` da plataforma, então a ordem de gravação no banco
 * novo (`seq`) repete a ordem que o findMany de hoje devolve.
 *
 * Sai com código 1 se, no fim, algum model tiver menos linhas no destino que
 * na origem.
 */
import pg from 'pg'
import { T } from '../src/db/esquema.js'
import type { Tabela } from '../src/db/tabela.js'

/** Model de hoje → tabela nova. */
export const MAPA: Record<string, keyof typeof T> = {
  WhatsAppConversation: 'conversas',
  WhatsAppMessage: 'mensagens',
  WaConversationEvents: 'eventos',
  WaFlows: 'fluxos',
  WaConta: 'contas',
  WaTags: 'tags',
  WaConversationTags: 'conversaTags',
  WaInternalNotes: 'notas',
  WaAgentProfiles: 'agentes',
  WaAutomationRules: 'automacoes',
  WaCloseReasons: 'motivos',
  WaDepartments: 'departamentos',
  WaQuickReplies: 'respostasRapidas',
  WhatsAppGroup: 'grupos',
}

const LOTE = 500

export type Contagem = { model: string; origem: number; destino: number; gravadas: number; anexosParaDisco: number; semConversa: number }

function q(nome: string): string {
  return '"' + nome.split('"').join('""') + '"'
}

/** INSERT … ON CONFLICT (id) DO UPDATE, com a mesma separação coluna/extras do resto do serviço. */
async function gravarPorId(db: pg.Pool, t: Tabela, obj: Record<string, unknown>): Promise<void> {
  const { cols, extras } = t.separar(obj)
  const nomes = Object.keys(cols)
  const valores = nomes.map((n) => cols[n])
  nomes.push('extras')
  valores.push(JSON.stringify(extras))
  const marc = nomes.map((n, i) => `$${i + 1}${t.colunas[n] === 'json' || n === 'extras' ? '::jsonb' : ''}`)
  // Coluna ausente no objeto volta a NULL: a linha fica igual à da origem.
  const todas = Object.keys(t.colunas).filter((c) => c !== 'id')
  const sets = todas.map((c) => (nomes.includes(c) ? `${q(c)} = EXCLUDED.${q(c)}` : `${q(c)} = NULL`))
  sets.push('extras = EXCLUDED.extras')
  await db.query(
    `INSERT INTO ${q(t.nome)} (${nomes.map(q).join(', ')}) VALUES (${marc.join(', ')}) ON CONFLICT (id) DO UPDATE SET ${sets.join(', ')}`,
    valores,
  )
}

export type Opcoes = {
  plataforma: pg.Pool
  destino: pg.Pool
  slug: string
  soContar: boolean
  /** Anexo em base64 dentro da linha → marcador `arquivo:`. */
  anexoParaDisco: (dataUri: string) => Promise<string>
  log: (linha: string) => void
}

export async function copiar(o: Opcoes): Promise<{ contagens: Contagem[]; naoMapeados: string[]; ok: boolean }> {
  const app = await o.plataforma.query(`SELECT id FROM apps WHERE slug = $1`, [o.slug])
  if (!app.rows[0]) throw new Error(`App "${o.slug}" não existe na plataforma`)
  const appId = app.rows[0].id as string

  // Models do WhatsApp na plataforma que este script não conhece: avisa, não ignora calado.
  const nomes = await o.plataforma.query(
    `SELECT DISTINCT model_name FROM model_records WHERE app_id = $1 AND (model_name ILIKE $2 OR model_name ILIKE $3)`,
    [appId, `${o.slug}-wa%`, `${o.slug}-whatsapp%`],
  )
  const conhecidos = new Set(Object.keys(MAPA).map((m) => `${o.slug}-${m}`))
  const naoMapeados = nomes.rows.map((r) => r.model_name as string).filter((n) => !conhecidos.has(n)).sort()
  if (naoMapeados.length) o.log(`ATENÇÃO: models do WhatsApp fora da cópia: ${naoMapeados.join(', ')}`)

  const contagens: Contagem[] = []
  for (const [model, tabela] of Object.entries(MAPA)) {
    const t = T[tabela]
    const nome = `${o.slug}-${model}`
    const c: Contagem = { model, origem: 0, destino: 0, gravadas: 0, anexosParaDisco: 0, semConversa: 0 }
    const total = await o.plataforma.query(`SELECT count(*)::int AS n FROM model_records WHERE app_id = $1 AND model_name = $2`, [appId, nome])
    c.origem = total.rows[0].n
    if (!o.soContar) {
      // Paginação por chave (created_at, id): estável mesmo com gravações acontecendo.
      let depoisDe: { em: Date; id: string } | null = null
      for (;;) {
        const r: pg.QueryResult = depoisDe
          ? await o.plataforma.query(
              `SELECT id, data, created_at, to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS criado_iso, to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS atualizado_iso FROM model_records WHERE app_id = $1 AND model_name = $2 AND (created_at, id) > ($3, $4) ORDER BY created_at, id LIMIT ${LOTE}`,
              [appId, nome, depoisDe.em, depoisDe.id],
            )
          : await o.plataforma.query(
              `SELECT id, data, created_at, to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS criado_iso, to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS atualizado_iso FROM model_records WHERE app_id = $1 AND model_name = $2 ORDER BY created_at, id LIMIT ${LOTE}`,
              [appId, nome],
            )
        if (!r.rows.length) break
        for (const row of r.rows) {
          const data = (row.data ?? {}) as Record<string, unknown>
          const obj: Record<string, unknown> = { ...data, id: (typeof data.id === 'string' && data.id) || row.id }
          // Linha sem os carimbos: o código de hoje cai no createdAt/updatedAt do
          // registro (`c.created_at || c.createdAt`); aqui o registro some, então
          // os carimbos dele entram no campo. `created_at` é timestamp sem fuso
          // gravado em UTC pela plataforma, daí o to_char.
          if (obj.created_at === undefined) obj.created_at = row.criado_iso
          if (obj.updated_at === undefined) obj.updated_at = row.atualizado_iso
          // `mensagens.conversation_id` é NOT NULL. Mensagem antiga só com o
          // apelido camelCase (ou sem nenhum) recebe '' — o mesmo que os leitores
          // novos esperam (ver conversas/mensagens.ts) — e é contada no relatório.
          if (tabela === 'mensagens' && (obj.conversation_id === undefined || obj.conversation_id === null)) {
            obj.conversation_id = ''
            c.semConversa++
          }
          for (const campo of t.arquivos) {
            const v = obj[campo]
            if (typeof v === 'string' && v.startsWith('data:')) {
              obj[campo] = await o.anexoParaDisco(v)
              c.anexosParaDisco++
            }
          }
          await gravarPorId(o.destino, t, obj)
          c.gravadas++
        }
        const ult = r.rows[r.rows.length - 1]
        depoisDe = { em: ult.created_at, id: ult.id }
      }
    }
    c.destino = await t.contar(o.destino)
    contagens.push(c)
    o.log(`${model.padEnd(22)} origem ${String(c.origem).padStart(7)}  destino ${String(c.destino).padStart(7)}  gravadas ${c.gravadas}${c.anexosParaDisco ? `  anexos para o disco ${c.anexosParaDisco}` : ''}${c.semConversa ? `  sem conversation_id ${c.semConversa}` : ''}`)
  }
  const ok = o.soContar || contagens.every((c) => c.destino >= c.origem)
  return { contagens, naoMapeados, ok }
}

async function principal(): Promise<void> {
  const soContar = process.argv.includes('--contar')
  const plat = (process.env.DATABASE_URL ?? '').trim()
  const wa = (process.env.WA_DATABASE_URL ?? '').trim()
  if (!plat || !wa) throw new Error('Defina DATABASE_URL (plataforma) e WA_DATABASE_URL (destino)')
  // Leitura de verdade: toda transação da sessão da plataforma é somente leitura.
  const plataforma = new pg.Pool({ connectionString: plat, max: 2, application_name: 'whatsapp-copia-leitura', options: '-c default_transaction_read_only=on' })
  const destino = new pg.Pool({ connectionString: wa, max: 2, application_name: 'whatsapp-copia' })
  const { gravarDataUri, marcadorDaChave } = await import('../../../packages/api/src/lib/arquivos-em-disco.js')
  try {
    const r = await copiar({
      plataforma, destino, soContar,
      slug: (process.env.WA_APP_SLUG ?? 'portal-suporte').trim() || 'portal-suporte',
      anexoParaDisco: async (v) => marcadorDaChave((await gravarDataUri(v)).chave),
      log: (l) => console.log(l),
    })
    if (!r.ok) {
      console.error('Cópia incompleta: algum model tem menos linhas no destino que na origem.')
      process.exitCode = 1
    }
  } finally {
    await plataforma.end()
    await destino.end()
  }
}

if (process.argv[1] && /copiar-historico\.(ts|js)$/.test(process.argv[1])) {
  principal().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1) })
}
