// Mutação de registrar.test.mjs. Rode numa CÓPIA (altera e restaura o script), com o mesmo
// DATABASE_URL do teste.
//   node scripts/faturamento/testes/mutacao-registrar.mjs   (de packages/api)
// Cada mutante é [nome, de, para]; `de` tem de aparecer exatamente uma vez.
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'

const ARQ = 'scripts/faturamento/registrar.mjs'
function roda() {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-isolation=none', '--test-timeout=300000', '--test-reporter=tap', 'scripts/faturamento/testes/registrar.test.mjs'], { encoding: 'utf8', timeout: 1_800_000, killSignal: 'SIGKILL' })
  const n = (k) => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1])
  return { pass: n('pass'), fail: n('fail'), skip: n('skipped'), canc: n('cancelled'), nome: (r.stdout.match(/^\s*not ok \d+ - (.+)$/m) || [])[1] }
}
const TOTAL = 17 // 16 casos + sentinela
const M = [
  ['aceita outro dono', "  if (app && app.ownerId !== dono.id) throw new Parado('o app já existe com outro dono')\n", ''],
  ['aceita app arquivado', '  if (app && app.status !== \'active\') throw', '  if (false) throw'],
  ['simulação grava o app', '  if (!app && aplicar) app = await', '  if (!app) app = await'],
  ['simulação grava a membership', "    if (aplicar) await db.appMembership.create", '    if (app) await db.appMembership.create'],
  ['membership nasce user', "data: { userId: dono.id, appId: app.id, role: 'admin' }", "data: { userId: dono.id, appId: app.id, role: 'user' }"],
  ['aceita conta desativada', "  if (dono.status !== 'active') throw", '  if (false) throw'],
  ['escolhe uma entre contas repetidas', '  if (contas.length > 1) throw', '  if (false) throw'],
  ['e-mail diferencia maiúsculas', "email: { equals: email, mode: 'insensitive' }", 'email: { equals: email }'],
  ['troca o papel do dono', "  else log.push(`membership do dono: MANTIDA", "  else if (await db.appMembership.update({ where: { id: m.id }, data: { role: 'admin' } })) log.push(`membership do dono: MANTIDA"],
  ['aceita argumento desconhecido', "  if (args.some((a, j) => j !== i && j !== i + 1 && a !== '--aplicar')) throw", '  if (false) throw'],
  ['saída com o id do dono', "`app ${SLUG}: ${faz} criar`", "`app ${SLUG}: ${faz} criar ${dono.id}`"],
]

const base = roda()
if (base.fail !== 0 || base.skip !== 0 || base.canc !== 0 || base.pass !== TOTAL) throw new Error('base ruim: ' + JSON.stringify(base))
const original = fs.readFileSync(ARQ, 'utf8')
let mortos = 0
const ruins = []
for (const [nome, de, para] of M) {
  if (original.split(de).length !== 2) { ruins.push(`NÃO APLICOU (${nome}): ${de.slice(0, 70)}`); continue }
  let r
  try {
    fs.writeFileSync(ARQ, original.replace(de, () => para))
    r = roda()
  } finally {
    fs.writeFileSync(ARQ, original)
  }
  if (r.fail > 0 && r.pass > 0 && r.pass + r.fail === TOTAL && r.nome) { mortos += 1; console.log('morto |', nome, '|', r.fail, 'falhas | ex.:', r.nome) }
  else ruins.push('VIVO: ' + nome + ' ' + JSON.stringify(r))
}
const restaurado = fs.readFileSync(ARQ, 'utf8') === original
const fim = roda()
console.log(`base ${base.pass} · mutantes ${M.length} · mortos ${mortos} · restaurado ${restaurado} · base no fim: ${fim.fail === 0 && fim.pass === base.pass ? 'verde' : 'RUIM'}`)
for (const x of ruins) console.log(x)
process.exit(ruins.length || fim.fail || !restaurado ? 1 : 0)
