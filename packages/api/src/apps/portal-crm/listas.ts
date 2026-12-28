/**
 * Listas de clientes e do pool lidas por inteiro, página a página.
 * Mesma regra e mesma resposta das rotas geradas que substituem.
 */
import type { HandlerCtx, StaticRoute } from '../../lib/handler-ctx.js'
import { lerTodos } from './funil.js'

type Registro = Record<string, unknown>

const semDono = (c: Registro) => c.ownerId == null || c.ownerId === ''
const minusculo = (v: unknown) => String(v ?? '').toLowerCase()

async function listarClientes(ctx: HandlerCtx) {
  const Client = ctx.models.Client
  if (!Client) return ctx.reply.status(500).send({ error: 'Model Client missing' })
  const q = (ctx.query ?? {}) as Registro
  const busca = q.q ? minusculo(q.q) : ''
  const tipo = q.tipo || q.type || ''
  const ownerId = q.ownerId
  const scopeOwner = q.scopeOwner
  const todos = await lerTodos(Client)
  const rows = todos.filter((c) => {
    if (ownerId === 'null' || ownerId === '__null__') {
      if (!semDono(c)) return false
    } else if (ownerId) {
      if (String(c.ownerId) !== String(ownerId)) return false
    } else if (scopeOwner) {
      if (semDono(c)) return false
      if (scopeOwner !== 'admin' && String(c.ownerId) !== String(scopeOwner)) return false
    } else if (semDono(c)) {
      return false
    }
    if ((tipo === 'lead' || tipo === 'cliente') && c.type !== tipo) return false
    if (!busca) return true
    return minusculo(c.name).includes(busca) || minusculo(c.company).includes(busca)
  })
  rows.sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
  return ctx.reply.send({ data: rows.slice(0, 200), count: rows.length })
}

async function listarPool(ctx: HandlerCtx) {
  const Client = ctx.models.Client
  if (!Client) return ctx.reply.status(500).send({ error: 'Model Client missing' })
  const q = (ctx.query as Registro | undefined)?.q ? minusculo((ctx.query as Registro).q) : ''
  const todos = await lerTodos(Client)
  const rows = todos.filter((c) => {
    if (c.type !== 'lead' || !semDono(c)) return false
    if (!q) return true
    const tags = Array.isArray(c.tags) ? c.tags.join(' ').toLowerCase() : ''
    return minusculo(c.name).includes(q) || minusculo(c.company).includes(q) || tags.includes(q)
  })
  return ctx.reply.send({ data: rows, count: rows.length })
}

const base = { authMode: 'actor', webhookSecretName: null, requiredPermissions: [] as string[], source: 'listas.ts' }

export const rotasDasListas: StaticRoute[] = [
  { ...base, module: 'crm-domain', method: 'GET', path: '/clients', handler: listarClientes },
  { ...base, module: 'crm-domain', method: 'GET', path: '/leads', handler: listarPool },
]

/** Tira das rotas geradas as que este arquivo substitui. */
export function semAsListasGeradas(rotas: StaticRoute[]): StaticRoute[] {
  const trocadas = new Set(rotasDasListas.map((r) => `${r.method} ${r.path}`))
  return rotas.filter((r) => !trocadas.has(`${r.method.toUpperCase()} ${r.path}`))
}
