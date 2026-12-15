/**
 * Registra a Central de Gestão na plataforma: app, models, membership e Profile.
 *
 * Por padrão SIMULA: mostra o plano e não grava. Grava só com --aplicar, tudo numa transação.
 *   node registrar.mjs --pessoas -            # lista em JSON pela entrada padrão
 *   node registrar.mjs --pessoas lista.json   # ou por arquivo
 *
 * Lista (fora do repositório):
 *   [{ "userId", "email", "name", "role": "admin"|"membro",
 *      "dono": true?, "reativar": true?, "trocarPapel": true? }]
 * - A conta é lida pelo userId e o e-mail gravado tem de ser idêntico; divergência para tudo.
 * - Perfil inativo, ou perfil cuja membership foi removida, só volta com "reativar";
 *   papel existente só muda com "trocarPapel".
 * - Quem tem acesso e não está na lista é mostrado, nunca removido.
 * Contas e app ficam travados (FOR UPDATE) até o fim. Membership e Profile não: a API pode mudá-los
 * ao mesmo tempo. Só "PARADO" garante que nada foi gravado; em outro erro, falha de conexão ou
 * cancelamento, rode a simulação antes de repetir.
 * A saída não traz e-mail, nome nem id inteiro de ninguém.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const SLUG = 'central-gestao'
export const NOME_APP = 'Central de Gestão'
const PERFIL = `${SLUG}-Profile`
const TRAVA = 7420261130
const AQUI = path.dirname(fileURLToPath(import.meta.url))
const CAMPOS = new Set(['userId', 'email', 'name', 'role', 'dono', 'reativar', 'trocarPapel'])

export class Parado extends Error {}

export function validarPessoas(bruto) {
  if (!Array.isArray(bruto) || bruto.length === 0) throw new Parado('a lista deve ser um array não vazio')
  const ids = new Set()
  const emails = new Set()
  const lista = bruto.map((o, i) => {
    const n = `pessoa ${i + 1}`
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Parado(`${n}: item inválido`)
    if (Object.keys(o).some((k) => !CAMPOS.has(k))) throw new Parado(`${n}: campo desconhecido`)
    if (typeof o.userId !== 'string' || !/^[A-Za-z0-9_-]{3,100}$/.test(o.userId)) throw new Parado(`${n}: userId obrigatório`)
    const email = typeof o.email === 'string' ? o.email.trim().toLowerCase() : ''
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Parado(`${n}: e-mail inválido`)
    const name = typeof o.name === 'string' ? o.name.trim() : ''
    if (!name || name.length > 120) throw new Parado(`${n}: name obrigatório (até 120)`)
    if (o.role !== 'admin' && o.role !== 'membro') throw new Parado(`${n}: role deve ser "admin" ou "membro"`)
    for (const k of ['dono', 'reativar', 'trocarPapel']) {
      if (o[k] !== undefined && typeof o[k] !== 'boolean') throw new Parado(`${n}: ${k} deve ser booleano`)
    }
    if (ids.has(o.userId) || emails.has(email)) throw new Parado(`${n}: repetida na lista`)
    ids.add(o.userId)
    emails.add(email)
    return { n, userId: o.userId, email, name, role: o.role, dono: o.dono === true, reativar: o.reativar === true, trocarPapel: o.trocarPapel === true }
  })
  const donos = lista.filter((p) => p.dono)
  if (donos.length !== 1) throw new Parado('marque exatamente uma pessoa com "dono": true')
  if (donos[0].role !== 'admin') throw new Parado('o dono precisa ter role "admin"')
  return lista
}

export function lerModels() {
  return JSON.parse(fs.readFileSync(path.join(AQUI, 'models.json'), 'utf8'))
}

// O jsonb não preserva a ordem das chaves: compara na forma canônica.
function canonico(v) {
  if (Array.isArray(v)) return v.map(canonico)
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonico(v[k])]))
  return v
}
const igual = (a, b) => JSON.stringify(canonico(a)) === JSON.stringify(canonico(b))

// Valores vindos do banco não vão crus para um log público.
const conhecido = (papel) => (['user', 'support', 'developer', 'admin'].includes(papel) ? papel : 'outro')
const final = (id) => (/^[A-Za-z0-9]{12,}$/.test(id) ? id.slice(-4) : '????')

/** Cria os models que faltam e atualiza o schema dos que mudaram. Sem app, só simula a criação. */
async function publicarModels(db, app, aplicar, log) {
  const faz = aplicar ? 'feito' : 'faria'
  for (const m of lerModels()) {
    const name = `${SLUG}-${m.name}`
    const d = app ? await db.modelDef.findUnique({ where: { appId_name: { appId: app.id, name } } }) : null
    if (d && igual(d.schema, m.schema)) {
      log.push(`model ${name}: sem mudança`)
      continue
    }
    log.push(`model ${name}: ${faz} ${d ? 'atualizar o schema' : 'criar'}`)
    if (!aplicar) continue
    if (d) await db.modelDef.update({ where: { id: d.id }, data: { schema: m.schema, version: { increment: 1 } } })
    else await db.modelDef.create({ data: { appId: app.id, name, schema: m.schema, version: 1 } })
  }
}

/** Só os models: exige o app já criado e ativo; não lê nem mexe em pessoas, memberships ou Profiles. */
async function executarTabelas(db, aplicar) {
  const log = []
  await db.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${TRAVA})`)
  await db.$queryRawUnsafe('SELECT id FROM apps WHERE slug = $1 FOR UPDATE', SLUG)
  const app = await db.app.findUnique({ where: { slug: SLUG } })
  if (!app) throw new Parado('o app ainda não existe: rode com a lista de pessoas')
  if (app.status !== 'active') throw new Parado(`o app existe com status ${app.status}`)
  log.push(`app ${SLUG}: já existe (pessoas e perfis não são lidos nem alterados)`)
  await publicarModels(db, app, aplicar, log)
  log.push(aplicar ? 'GRAVADO.' : 'SIMULAÇÃO: nada foi gravado.')
  return log
}

async function executar(db, pessoas, aplicar) {
  const log = []
  const faz = aplicar ? 'feito' : 'faria'
  await db.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${TRAVA})`)

  await db.$queryRawUnsafe('SELECT id FROM users WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE', pessoas.map((p) => p.userId))
  await db.$queryRawUnsafe('SELECT id FROM apps WHERE slug = $1 FOR UPDATE', SLUG)
  for (const p of pessoas) {
    const u = await db.user.findUnique({ where: { id: p.userId }, select: { id: true, email: true, status: true } })
    if (!u) throw new Parado(`${p.n}: conta não encontrada pelo userId`)
    if (u.email.toLowerCase() !== p.email) throw new Parado(`${p.n}: userId e e-mail não são da mesma conta`)
    if (u.status !== 'active') throw new Parado(`${p.n}: conta desativada na plataforma`)
  }
  const dono = pessoas.find((p) => p.dono)

  let app = await db.app.findUnique({ where: { slug: SLUG } })
  if (app && app.ownerId !== dono.userId) throw new Parado('o app já existe com outro dono')
  if (app && app.status !== 'active') throw new Parado(`o app existe com status ${app.status}`)
  log.push(app ? `app ${SLUG}: já existe, dono confere` : `app ${SLUG}: ${faz} criar (dono ${dono.n})`)
  if (!app && aplicar) app = await db.app.create({ data: { slug: SLUG, name: NOME_APP, ownerId: dono.userId } })

  await publicarModels(db, app, aplicar, log)

  for (const p of pessoas) {
    const papel = p.role === 'admin' ? 'admin' : 'user'
    const onde = app ? { userId_appId: { userId: p.userId, appId: app.id } } : null
    const m = onde ? await db.appMembership.findUnique({ where: onde }) : null
    const perfis = app ? await db.modelRecord.findMany({ where: { appId: app.id, modelName: PERFIL, data: { path: ['id'], equals: p.userId } } }) : []
    if (perfis.length > 1) throw new Parado(`${p.n}: mais de um Profile; corrija antes`)
    const r = perfis[0]
    if (!m && r && !p.reativar) log.push(`membership ${p.n}: MANTIDA removida (já existe Profile; use "reativar")`)
    else if (!m) {
      log.push(`membership ${p.n}: ${faz} criar (${papel})`)
      if (aplicar) await db.appMembership.create({ data: { userId: p.userId, appId: app.id, role: papel } })
    } else if (m.role === papel) log.push(`membership ${p.n}: já existe`)
    else if (!p.trocarPapel) log.push(`membership ${p.n}: MANTIDO como ${conhecido(m.role)} (a lista pede ${papel}; use "trocarPapel")`)
    else {
      log.push(`membership ${p.n}: ${faz} trocar ${conhecido(m.role)} → ${papel}`)
      if (aplicar) await db.appMembership.update({ where: onde, data: { role: papel } })
    }

    if (!r) {
      log.push(`Profile ${p.n}: ${faz} criar (${p.role}, ativo)`)
      if (aplicar) await db.modelRecord.create({ data: { appId: app.id, modelName: PERFIL, data: { id: p.userId, name: p.name, role: p.role, active: true } } })
      continue
    }
    const novo = { ...r.data }
    const notas = []
    if (r.data.name !== p.name) {
      novo.name = p.name
      notas.push('nome')
    }
    if (r.data.active !== true) {
      if (p.reativar) {
        novo.active = true
        notas.push('reativar')
      } else log.push(`Profile ${p.n}: MANTIDO inativo (use "reativar")`)
    }
    if (r.data.role !== p.role) {
      if (p.trocarPapel) {
        novo.role = p.role
        notas.push(`papel → ${p.role}`)
      } else log.push(`Profile ${p.n}: MANTIDO com o papel atual (a lista pede ${p.role}; use "trocarPapel")`)
    }
    log.push(notas.length ? `Profile ${p.n}: ${faz} atualizar (${notas.join(', ')})` : `Profile ${p.n}: sem mudança`)
    if (notas.length && aplicar) await db.modelRecord.update({ where: { id: r.id }, data: { data: novo } })
  }

  if (app) {
    const naLista = new Set(pessoas.map((p) => p.userId))
    const ms = await db.appMembership.findMany({ where: { appId: app.id }, select: { userId: true } })
    const ps = await db.modelRecord.findMany({ where: { appId: app.id, modelName: PERFIL, data: { path: ['active'], equals: true } } })
    const fora = new Set([...ms.map((m) => m.userId), ...ps.map((r) => String(r.data.id))].filter((id) => !naLista.has(id)))
    log.push(`fora da lista com acesso: ${fora.size}`)
    for (const id of fora) log.push(`FORA DA LISTA: conta …${final(id)}`)
  }
  log.push(aplicar ? 'GRAVADO.' : 'SIMULAÇÃO: nada foi gravado.')
  return log
}

/** Uma transação só: ou grava tudo, ou nada. A trava impede duas execuções juntas. */
export function registrar(prisma, pessoas, aplicar) {
  return prisma.$transaction((tx) => executar(tx, pessoas, aplicar === true), { timeout: 30000, maxWait: 10000 })
}

/** Só os models, na mesma transação com trava. */
export function registrarTabelas(prisma, aplicar) {
  return prisma.$transaction((tx) => executarTabelas(tx, aplicar === true), { timeout: 30000, maxWait: 10000 })
}

async function conectar(f) {
  const { PrismaClient } = await import('@prisma/client')
  const prisma = new PrismaClient()
  try {
    for (const l of await f(prisma)) console.log(l)
  } finally {
    await prisma.$disconnect().catch(() => {})
  }
}

async function main() {
  const args = process.argv.slice(2)
  if (args.includes('--so-tabelas')) {
    if (args.some((a) => a !== '--so-tabelas' && a !== '--aplicar')) throw new Parado('use --so-tabelas (e --aplicar) sozinho, sem --pessoas')
    return conectar((prisma) => registrarTabelas(prisma, args.includes('--aplicar')))
  }
  const i = args.indexOf('--pessoas')
  if (i < 0 || !args[i + 1]) throw new Parado('use --pessoas - (entrada padrão) ou --pessoas arquivo.json')
  const desconhecido = args.some((a, j) => j !== i && j !== i + 1 && a !== '--aplicar')
  if (desconhecido) throw new Parado('argumento desconhecido')
  const texto = fs.readFileSync(args[i + 1] === '-' ? 0 : args[i + 1], 'utf8')
  let bruto
  try {
    bruto = JSON.parse(texto)
  } catch {
    throw new Parado('a lista não é um JSON válido') // sem repetir o conteúdo na saída
  }
  const pessoas = validarPessoas(bruto)
  return conectar((prisma) => registrar(prisma, pessoas, args.includes('--aplicar')))
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main().catch((e) => {
    // Erro do banco pode citar valores: só o código vai para a saída.
    const cod = /^[A-Za-z0-9_]{1,40}$/.test((e && (e.code || e.name)) || '') ? e.code || e.name : 'desconhecido'
    console.error(e instanceof Parado ? `PARADO, nada gravado: ${e.message}` : `ERRO (${cod}), resultado incerto: rode a simulação para conferir`)
    process.exitCode = 1
  })
}
