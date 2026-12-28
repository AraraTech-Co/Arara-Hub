/**
 * Busca do CRM (F2 do PRD v2): nome, empresa, cidade, ramo, tags, CNPJ e telefone,
 * com escopo pool, funil ou todos. Lê a base inteira e filtra aqui: a camada só
 * compara por igualdade.
 */
import type { HandlerCtx, StaticRoute } from '../../lib/handler-ctx.js'
import { etapaDe, lerTodos } from './funil.js'

type Registro = Record<string, unknown>

export const ESCOPOS = ['pool', 'funil', 'todos'] as const
type Escopo = (typeof ESCOPOS)[number]
const MAX_ITENS = 200
const MIN_DIGITOS = 6

export const soDigitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')
export const normalizar = (v: unknown) =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()

const semDono = (c: Registro) => c.ownerId == null || c.ownerId === ''

export function escopoDe(c: Registro): 'pool' | 'funil' | 'outro' {
  if (c.type === 'lead' && semDono(c)) return 'pool'
  if (!semDono(c) && !c.parentId) return 'funil'
  return 'outro'
}

/** Casa o registro com o termo: texto sem acento e, com 6 ou mais dígitos, CNPJ por prefixo e telefone. */
export function casa(c: Registro, termo: string, ramo: string): boolean {
  const texto = normalizar(termo)
  if (!texto) return true
  const campos = [c.name, c.company, c.empresa, c.cidade, ramo, Array.isArray(c.tags) ? c.tags.join(' ') : '']
  if (campos.some((v) => normalizar(v).includes(texto))) return true
  const digitos = soDigitos(termo)
  if (digitos.length < MIN_DIGITOS) return false
  if (soDigitos(c.cnpj).startsWith(digitos)) return true
  return [c.phone, c.whatsapp].some((v) => soDigitos(v).includes(digitos))
}

async function buscar(ctx: HandlerCtx) {
  const { Client, Ramo, Profile } = ctx.models
  if (!Client) return ctx.reply.status(500).send({ error: 'Model Client missing' })
  const q = (ctx.query ?? {}) as Registro
  const escopo = (q.escopo === undefined || q.escopo === '' ? 'todos' : String(q.escopo)) as Escopo
  if (!(ESCOPOS as readonly string[]).includes(escopo)) {
    return ctx.reply.status(400).send({ error: 'Escopo inválido: use pool, funil ou todos' })
  }
  const termo = String(q.q ?? '')

  const [todos, ramos, perfis] = await Promise.all([
    lerTodos(Client),
    Ramo ? lerTodos(Ramo) : Promise.resolve([] as Registro[]),
    Profile ? lerTodos(Profile) : Promise.resolve([] as Registro[]),
  ])
  const nomeDoRamo = new Map(ramos.map((r) => [String(r.id), String(r.nome ?? '')]))
  const nomeDoDono = new Map(perfis.map((p) => [String(p.id), String(p.fullName ?? p.email ?? '')]))
  const porId = new Map(todos.map((c) => [String(c.id), c]))

  const achados = todos.filter((c) => {
    const e = escopoDe(c)
    if (escopo !== 'todos' && e !== escopo) return false
    return casa(c, termo, c.ramoId ? (nomeDoRamo.get(String(c.ramoId)) ?? '') : '')
  })
  achados.sort((a, b) => normalizar(a.name).localeCompare(normalizar(b.name)))

  const data = achados.slice(0, MAX_ITENS).map((c) => {
    // Filial mostra a etapa da matriz, como no funil.
    const matriz = c.parentId ? porId.get(String(c.parentId)) : undefined
    const dono = semDono(c) ? null : String(c.ownerId)
    return {
      id: c.id,
      name: c.name ?? null,
      company: c.company ?? c.empresa ?? null,
      cnpj: c.cnpj ?? null,
      cidade: c.cidade ?? null,
      uf: c.uf ?? null,
      ramo: c.ramoId ? (nomeDoRamo.get(String(c.ramoId)) ?? null) : null,
      type: c.type ?? null,
      filial: !!c.parentId,
      escopo: escopoDe(c),
      etapa: etapaDe(matriz ?? c),
      dono: dono ? { id: dono, nome: nomeDoDono.get(dono) || null } : null,
    }
  })
  return ctx.reply.send({ data, count: achados.length })
}

export const rotasDaBusca: StaticRoute[] = [
  {
    module: 'crm-busca',
    method: 'GET',
    path: '/busca',
    authMode: 'actor',
    webhookSecretName: null,
    requiredPermissions: [],
    handler: buscar,
  },
]
