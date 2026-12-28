/**
 * Saneamento e backfill de `Ticket.github_issue_key` ANTES do índice único da
 * sync GitHub → Kanban Dev
 * (packages/api/prisma/manual/2026-12-28-indices-github-issue-sync.sql).
 *
 * O bug: `findMany({})` da plataforma devolve só 500 linhas, então a sync via
 * cards antigos e criava duplicatas por `github_repo + github_issue_number`.
 * Antes de criar o índice único é preciso eliminar essas duplicatas e gravar a
 * chave canônica "<REPO>#<NUMERO>" em todos os cards vinculados a uma Issue.
 *
 * Uso (DATABASE_URL do banco de produção):
 *   node github-kanban-duplicatas.mjs                 # relatório (padrão, só leitura)
 *   node github-kanban-duplicatas.mjs --relatorio     # idem
 *   node github-kanban-duplicatas.mjs --aplicar       # apaga só duplicatas seguras + backfill
 *   node github-kanban-duplicatas.mjs --aplicar --confirmar=id1,id2
 *   node github-kanban-duplicatas.mjs --verificar     # confere antes do CREATE UNIQUE INDEX
 *
 * "Segura" = card criado pela sync (`source: github_sync`), sem chamado de
 * origem, sem PR, sem log/histórico e sem vínculo de projeto, em no_status ou
 * backlog. Qualquer outra duplicata SÓ é apagada se o id do registro for passado
 * explicitamente em --confirmar. Nada é apagado sem --aplicar.
 */
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()
const SLUG = 'portal-suporte'
const TICKET = `${SLUG}-Ticket`
const LOG = `${SLUG}-ActivityLog`
const DEP = `${SLUG}-CardDependencia`
const ATIV = `${SLUG}-ProjetoAtividade`
const SEM_MEXER = new Set(['no_status', 'backlog'])
const PROGRESSO = new Set([
  'em_desenvolvimento', 'desenvolvimento_finalizado', 'pronto_para_teste',
  'em_teste', 'em_testes', 'teste_aprovado', 'aplicado_no_cliente',
])

const modo = process.argv.includes('--aplicar')
  ? 'aplicar'
  : process.argv.includes('--verificar') ? 'verificar' : 'relatorio'
const argConfirmar = (process.argv.find((a) => a.startsWith('--confirmar=')) || '').slice('--confirmar='.length)
const confirmar = new Set(argConfirmar.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean))

function chaveDe(d) {
  const repo = String(d.github_repo || '').trim().toUpperCase()
  const num = d.github_issue_number
  if (!repo || num == null || num === '') return null
  return `${repo}#${num}`
}

function idDe(d, storageId) {
  return String(d.id || storageId)
}

async function main() {
  const app = await prisma.app.findUnique({ where: { slug: SLUG } })
  if (!app) {
    console.error(`App ${SLUG} não encontrado`)
    process.exit(1)
  }
  const registros = await prisma.modelRecord.findMany({
    where: { appId: app.id, modelName: TICKET },
  })
  const linhas = registros.map((r) => ({ storageId: r.id, d: (r.data || {}) }))
  console.log(`cards Ticket: ${linhas.length}`)

  const contar = (modelName, campo, id) => prisma.modelRecord.count({
    where: { appId: app.id, modelName, data: { path: [campo], equals: id } },
  })
  const referencias = async (id) => {
    const [logs, depsO, depsD, ativ] = await Promise.all([
      contar(LOG, 'ticket_id', id),
      contar(DEP, 'origem_ticket_id', id),
      contar(DEP, 'destino_ticket_id', id),
      prisma.$queryRawUnsafe(
        `SELECT count(*)::int AS n FROM model_records
          WHERE app_id = $1 AND model_name = $2 AND data::text LIKE $3`,
        app.id, ATIV, `%${id}%`,
      ).then((r) => Number(r[0]?.n || 0)),
    ])
    return { logs, deps: depsO + depsD, ativ }
  }

  // ── Agrupa por Issue do GitHub ─────────────────────────────────────────────
  const grupos = new Map()
  for (const item of linhas) {
    const chave = chaveDe(item.d)
    if (!chave) continue
    if (!grupos.has(chave)) grupos.set(chave, [])
    grupos.get(chave).push(item)
  }

  const duplicatas = []
  const pendentes = []
  const paraApagar = []
  const canonicalPorChave = new Map()
  const idsApagados = new Set()

  for (const [chave, itens] of grupos) {
    const pontuados = await Promise.all(itens.map(async (item) => {
      const id = idDe(item.d, item.storageId)
      const ref = await referencias(id)
      const d = item.d
      let pontos = 0
      if (d.origem_ticket_id) pontos += 4
      if (d.pull_request_url) pontos += 3
      if (PROGRESSO.has(String(d.status))) pontos += 2
      if (ref.logs > 0) pontos += 1
      if (ref.deps + ref.ativ > 0) pontos += 2
      return { ...item, id, ref, pontos }
    }))
    pontuados.sort((a, b) => {
      if (b.pontos !== a.pontos) return b.pontos - a.pontos
      const ca = String(a.d.created_at || '')
      const cb = String(b.d.created_at || '')
      if (ca !== cb) return ca < cb ? -1 : 1
      return String(a.id).localeCompare(String(b.id))
    })
    const manter = pontuados[0]
    canonicalPorChave.set(chave, manter)
    if (pontuados.length < 2) continue
    duplicatas.push({ chave, manter, remover: pontuados.slice(1) })
    for (const r of pontuados.slice(1)) {
      const seguro = r.d.source === 'github_sync' &&
        !r.d.origem_ticket_id && !r.d.pull_request_url &&
        SEM_MEXER.has(String(r.d.status)) &&
        r.ref.logs === 0 && r.ref.deps === 0 && r.ref.ativ === 0
      if (seguro || confirmar.has(r.id) || confirmar.has(r.storageId)) paraApagar.push(r)
      else pendentes.push(r)
    }
  }

  console.log(`Issues vinculadas: ${grupos.size} · grupos duplicados: ${duplicatas.length} · duplicatas: ${duplicatas.reduce((n, g) => n + g.remover.length, 0)}`)
  if (modo !== 'verificar') {
    for (const g of duplicatas) {
      console.log(`\n${g.chave}`)
      const fmt = (x, marca) => `  ${marca} ${x.id} (Dev: ${x.d.dev_ticket_number || x.d.ticket_number || '—'}, ` +
        `status: ${x.d.status || '—'}, source: ${x.d.source || '—'}, ` +
        `origem: ${x.d.origem_ticket_id || 'não'}, PR: ${x.d.pull_request_url ? 'sim' : 'não'}, ` +
        `logs: ${x.ref.logs}, vínculos: ${x.ref.deps + x.ref.ativ}, pontos: ${x.pontos})`
      console.log(fmt(g.manter, 'MANTER '))
      for (const r of g.remover) {
        const seguro = paraApagar.includes(r)
        console.log(fmt(r, seguro ? 'APAGAR ' : 'REVISAR'))
      }
    }
    if (pendentes.length) {
      console.log(`\n${pendentes.length} duplicata(s) com histórico/vínculo exigem --confirmar=<ids>:`)
      console.log('  ' + pendentes.map((p) => p.id).join(','))
    }
  }

  if (modo === 'aplicar') {
    for (const r of paraApagar) {
      await prisma.modelRecord.delete({ where: { id: r.storageId } })
      idsApagados.add(r.id)
      idsApagados.add(r.storageId)
    }
    console.log(`\nApagadas ${paraApagar.length} duplicata(s).`)

    // Backfill da chave canônica nos cards canônicos sobreviventes.
    let backfill = 0
    for (const [chave, item] of canonicalPorChave) {
      if (idsApagados.has(item.id) || idsApagados.has(item.storageId)) continue
      if (item.d.github_issue_key === chave) continue
      await prisma.modelRecord.update({
        where: { id: item.storageId },
        data: { data: { ...item.d, github_issue_key: chave } },
      })
      backfill++
    }
    console.log(`Backfill de github_issue_key: ${backfill} card(s).`)
    if (pendentes.length) {
      console.log(`ATENÇÃO: ${pendentes.length} duplicata(s) pendentes de revisão — NÃO crie o índice único ainda.`)
    }
  }

  // ── Verificação final (também roda após --aplicar) ─────────────────────────
  const sobreviventes = linhas.filter((l) => !idsApagados.has(l.id) && !idsApagados.has(l.storageId))
  const vistos = new Set()
  let duplasRestantes = 0
  let semChave = 0
  let chaveErrada = 0
  for (const item of sobreviventes) {
    const chave = chaveDe(item.d)
    if (!chave) continue
    if (vistos.has(chave)) duplasRestantes++
    vistos.add(chave)
    if (!item.d.github_issue_key) semChave++
    else if (item.d.github_issue_key !== chave) chaveErrada++
  }
  const porNumeroDev = new Map()
  for (const item of sobreviventes) {
    const n = String(item.d.dev_ticket_number || item.d.ticket_number || '')
    if (!n.startsWith('DEV-')) continue
    porNumeroDev.set(n, (porNumeroDev.get(n) || 0) + 1)
  }
  const numsDuplicados = [...porNumeroDev].filter(([, n]) => n > 1)
  console.log(`\nVerificação: duplicatas por Issue=${duplasRestantes}, sem github_issue_key=${semChave}, ` +
    `chave divergente=${chaveErrada}, DEV-##### duplicados=${numsDuplicados.length}`)
  if (numsDuplicados.length) console.log('  DEV duplicados: ' + numsDuplicados.map(([n, c]) => `${n}(${c})`).join(', '))
  const pronto = duplasRestantes === 0 && semChave === 0 && chaveErrada === 0
  console.log(pronto
    ? 'PRONTO: pode aplicar packages/api/prisma/manual/2026-12-28-indices-github-issue-sync.sql'
    : 'NÃO PRONTO: resolva o que restou antes do CREATE UNIQUE INDEX')
  if (!pronto && modo === 'verificar') process.exit(1)
  await prisma.$disconnect()
}

main().catch(async (e) => {
  console.error(e)
  await prisma.$disconnect()
  process.exit(1)
})
