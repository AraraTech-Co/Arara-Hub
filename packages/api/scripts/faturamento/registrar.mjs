/**
 * Registra o app `faturamento` na plataforma: o app (só identidade, sem models nem chave)
 * e a membership `admin` do dono.
 *
 * Por padrão SIMULA: mostra o plano e não grava. Grava só com --aplicar, numa transação.
 *   node registrar.mjs --dono <e-mail da conta>
 *   node registrar.mjs --dono <e-mail da conta> --aplicar
 *
 * - O dono é achado pelo e-mail, sem diferenciar maiúsculas. Sem conta, mais de uma, conta desativada
 *   ou app que já existe com outro dono: PARADO, nada gravado.
 * - Rodar de novo não duplica e não troca o dono. Membership do dono com outro papel é mantida.
 * - Nenhuma outra membership é criada, alterada ou removida.
 * A saída não traz e-mail, nome nem id inteiro de ninguém.
 */
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'

export const SLUG = 'faturamento'
export const NOME_APP = 'Faturamento'
const TRAVA = 7420261207

export class Parado extends Error {}

export function lerArgs(args) {
  const i = args.indexOf('--dono')
  if (i < 0 || !args[i + 1] || args[i + 1].startsWith('--')) throw new Parado('use --dono <e-mail da conta>')
  if (args.some((a, j) => j !== i && j !== i + 1 && a !== '--aplicar')) throw new Parado('argumento desconhecido')
  const email = args[i + 1].trim().toLowerCase()
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Parado('e-mail inválido')
  return { email, aplicar: args.includes('--aplicar') }
}

const conhecido = (papel) => (['user', 'support', 'developer', 'admin'].includes(papel) ? papel : 'outro')

async function executar(db, email, aplicar) {
  const log = []
  const faz = aplicar ? 'feito' : 'faria'
  await db.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${TRAVA})`)

  // Contas antigas podem ter o e-mail com maiúsculas: compara sem diferenciar, e duas contas
  // com o mesmo e-mail nessa comparação param tudo em vez de escolher uma.
  const contas = await db.user.findMany({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true, status: true }, take: 2 })
  if (contas.length === 0) throw new Parado('nenhuma conta com esse e-mail')
  if (contas.length > 1) throw new Parado('mais de uma conta com esse e-mail (maiúsculas/minúsculas); corrija antes')
  const dono = contas[0]
  if (dono.status !== 'active') throw new Parado('a conta do dono está desativada')
  await db.$queryRawUnsafe('SELECT id FROM users WHERE id = $1 FOR UPDATE', dono.id)
  await db.$queryRawUnsafe('SELECT id FROM apps WHERE slug = $1 FOR UPDATE', SLUG)

  let app = await db.app.findUnique({ where: { slug: SLUG } })
  if (app && app.ownerId !== dono.id) throw new Parado('o app já existe com outro dono')
  if (app && app.status !== 'active') throw new Parado(`o app existe com status ${app.status}`) // enum active|archived
  log.push(app ? `app ${SLUG}: já existe, dono confere` : `app ${SLUG}: ${faz} criar`)
  if (!app && aplicar) app = await db.app.create({ data: { slug: SLUG, name: NOME_APP, ownerId: dono.id } })

  const m = app ? await db.appMembership.findUnique({ where: { userId_appId: { userId: dono.id, appId: app.id } } }) : null
  if (!m) {
    log.push(`membership do dono: ${faz} criar (admin)`)
    if (aplicar) await db.appMembership.create({ data: { userId: dono.id, appId: app.id, role: 'admin' } })
  } else if (m.role === 'admin') log.push('membership do dono: já existe (admin)')
  else log.push(`membership do dono: MANTIDA como ${conhecido(m.role)} (o dono administra o app de qualquer forma)`)

  if (app) log.push(`memberships no app: ${await db.appMembership.count({ where: { appId: app.id } })}`)
  log.push(aplicar ? 'GRAVADO.' : 'SIMULAÇÃO: nada foi gravado.')
  return log
}

/** Uma transação só: ou grava tudo, ou nada. A trava impede duas execuções juntas. */
export function registrar(prisma, email, aplicar) {
  return prisma.$transaction((tx) => executar(tx, email, aplicar === true), { timeout: 30000, maxWait: 10000 })
}

async function main() {
  const { email, aplicar } = lerArgs(process.argv.slice(2))
  const { PrismaClient } = await import('@prisma/client')
  const prisma = new PrismaClient()
  try {
    for (const l of await registrar(prisma, email, aplicar)) console.log(l)
  } finally {
    await prisma.$disconnect().catch(() => {})
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main().catch((e) => {
    // Erro do banco pode citar valores: só o código vai para a saída.
    const cod = /^[A-Za-z0-9_]{1,40}$/.test((e && (e.code || e.name)) || '') ? e.code || e.name : 'desconhecido'
    console.error(e instanceof Parado ? `PARADO, nada gravado: ${e.message}` : `ERRO (${cod}), resultado incerto: rode a simulação para conferir`)
    process.exitCode = 1
  })
}
