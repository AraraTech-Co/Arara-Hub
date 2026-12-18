/**
 * A camada de models da plataforma (packages/api/src/lib/models.ts), em
 * memória, no que o resultado dos handlers depende:
 *   - findMany: filtro por igualdade exata de JSON (tipo conta: "1" ≠ 1),
 *     null casa ausente, teto 500, limit/offset, mais nova gravação primeiro,
 *     `mascararCampos` preservando a falsidade;
 *   - findById/update/delete: acham pela chave da linha e, sem ela, por data.id;
 *   - update regrava `{...existente, ...novo}`;
 *   - create devolve `{ id: chave, ...data }` (data.id vence).
 * Não valida o schema (zod): a bancada compara comportamento, não cadastro.
 */
import type { ModelApi } from '../../src/nucleo/contexto.js'

type Registro = { pk: string; data: Record<string, unknown>; seq: number; criadoEm: number; atualizadoEm: number }

const META = new Set(['mascararCampos', 'limit', 'offset', 'page', 'pageSize', 'perPage', 'sort', 'order', 'orderBy', 'q', 'search', 'include', 'fields'])

function igualJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

function falsoEmJs(v: unknown): boolean {
  return v === null || v === false || v === 0 || v === ''
}



export class Camada {
  private seq = 0

  /** `agora`: o instante das gravações (createdAt/updatedAt do registro, como a plataforma carimba). */
  constructor(private readonly agora: number) {}

  private instante(v: unknown, padrao: number): number {
    const n = typeof v === 'string' ? Date.parse(v) : NaN
    return Number.isFinite(n) ? n : padrao
  }
  readonly registros = new Map<string, Registro[]>()
  /** Chamadas feitas, por model: para a bancada medir leituras. */
  readonly chamadas: Array<{ model: string; op: string; arg: unknown }> = []

  semear(model: string, linhas: Array<Record<string, unknown>>): void {
    const lista = this.registros.get(model) ?? []
    for (const l of linhas) {
      const criadoEm = this.instante(l.created_at, this.agora)
      lista.push({ pk: 'pk_' + (++this.seq), data: structuredClone(l), seq: this.seq, criadoEm, atualizadoEm: this.instante(l.updated_at, criadoEm) })
    }
    this.registros.set(model, lista)
  }

  /** As linhas de um model, na ordem de gravação, como o handler as leria. */
  linhas(model: string): Array<Record<string, unknown>> {
    return (this.registros.get(model) ?? []).map((r) => ({ ...structuredClone(r.data), id: (typeof r.data.id === 'string' && r.data.id) || r.pk }))
  }

  private achar(model: string, id: string): Registro | undefined {
    const lista = this.registros.get(model) ?? []
    return lista.find((r) => r.pk === id) ?? lista.find((r) => r.data.id === id)
  }

  private saida(r: Registro): Record<string, unknown> {
    const data = structuredClone(r.data)
    return { ...data, id: (typeof data.id === 'string' && data.id) || r.pk, createdAt: new Date(r.criadoEm), updatedAt: new Date(r.atualizadoEm) }
  }

  api(model: string): ModelApi {
    return {
      findMany: async (filtro: Record<string, unknown> = {}) => {
        this.chamadas.push({ model, op: 'findMany', arg: filtro })
        const takeRaw = filtro.limit ?? filtro.pageSize ?? filtro.perPage
        const take = Math.min(500, Math.max(1, Number(takeRaw) || 500))
        const offset = Math.max(0, Number(filtro.offset) || 0)
        const campos = Object.keys(filtro).filter((k) => !META.has(k))
        const mascarar = Array.isArray(filtro.mascararCampos) ? (filtro.mascararCampos as string[]) : []
        const lista = (this.registros.get(model) ?? []).slice().sort((a, b) => b.seq - a.seq)
        return lista
          .filter((r) => campos.every((k) => (filtro[k] === null ? r.data[k] === undefined || r.data[k] === null : igualJson(r.data[k], filtro[k]))))
          .slice(offset, offset + take)
          .map((r) => {
            const o = this.saida(r)
            for (const c of mascarar) if (c in o && !falsoEmJs(o[c])) o[c] = '1'
            return o
          })
      },
      findById: async (id: string) => {
        this.chamadas.push({ model, op: 'findById', arg: id })
        const r = this.achar(model, String(id))
        return r ? this.saida(r) : null
      },
      create: async (data: Record<string, unknown>) => {
        this.chamadas.push({ model, op: 'create', arg: data })
        const lista = this.registros.get(model) ?? []
        const r: Registro = { pk: 'pk_' + (++this.seq), data: structuredClone(data), seq: this.seq, criadoEm: this.agora, atualizadoEm: this.agora }
        lista.push(r)
        this.registros.set(model, lista)
        return { id: r.pk, ...structuredClone(r.data), createdAt: new Date(r.criadoEm), updatedAt: new Date(r.atualizadoEm) }
      },
      update: async (id: string, data: Record<string, unknown>) => {
        this.chamadas.push({ model, op: 'update', arg: { id, data } })
        const r = this.achar(model, String(id))
        if (!r) throw new Error(`portal-suporte-${model} not found: ${id}`)
        r.data = structuredClone({ ...r.data, ...data })
        r.atualizadoEm = this.agora
        return this.saida(r)
      },
      delete: async (id: string) => {
        this.chamadas.push({ model, op: 'delete', arg: id })
        const lista = this.registros.get(model) ?? []
        const r = this.achar(model, String(id))
        if (!r) throw new Error(`portal-suporte-${model} not found: ${id}`)
        lista.splice(lista.indexOf(r), 1)
        return { ok: true as const }
      },
    }
  }

  /** Os models pelos nomes curtos que os handlers usam. Model sem linhas também existe. */
  models(nomes: string[]): Record<string, ModelApi> {
    const out: Record<string, ModelApi> = {}
    for (const n of nomes) out[n] = this.api(n)
    return out
  }
}

/** Os models do WhatsApp e a tabela nova de cada um. */
export const MODELS_WA = {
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
} as const

/** Models da plataforma que as rotas do WhatsApp leem ou gravam. */
export const MODELS_PLATAFORMA = [
  'Profile', 'Sessao', 'SupportSchedule', 'SystemSettings', 'Ticket', 'TicketSequence', 'ActivityLog',
  'OwnerHistory', 'Attachment', 'CompanyContact', 'ClientUser', 'Unit', 'Company', 'PushNaFila',
  'PushInscricao', 'PushPreferencia',
]
