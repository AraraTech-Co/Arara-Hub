'use client'

// Painel lateral do card Dev — mesmo do Kanban Dev, reutilizado no Roadmap.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { TicketAttachments, type AttachmentItem } from '@/components/tickets/ticket-attachments'
import { TicketInternalComments, type InternalComment } from '@/components/tickets/ticket-internal-comments'
import { getPriorityLabel } from '@/lib/ticket-priority'
import { podeReestimar, prazoDoCard, SITUACAO_PRAZO_LABEL } from '@/lib/dev-prazo'
import {
  ESFORCO_OPCOES, esforcoValido, labelEsforco, previsaoDeEsforco,
  type EsforcoEntrega,
} from '@/lib/dev-esforco'
import { useAuth } from '@/lib/arara/AuthProvider'
import { hasMinRole } from '@/lib/arara/auth-storage'
import {
  DEV_EXIGE, DEV_LABELS, corpoDaTrocaDeResponsavel, numeroDev, pendenciasDoCard,
  type DevStatus, type PendenciaId,
} from '@/lib/kanban-dev'
import { AVISO_SEM_HISTORICO, historicoFalhou } from '@/lib/tickets/atribuicao'
import {
  carregarDescricaoCompleta, carregarOrigem, kanbanDevApi,
  type OrigemPacote, type Versao, type Reprovacao,
} from '@/lib/api/kanban-dev'
import { araraFetch } from '@/lib/arara/client'
import { TrocarServidorTeste } from '@/components/kanban-dev/trocar-servidor-teste'
import { ehServidorTeste, labelServidorTeste, travaTeste } from '@/lib/servidores-teste'

export type CardKanbanDev = {
  id: string
  ticket_number?: string | null
  dev_ticket_number?: string | null
  devTicketNumber?: string | null
  title?: string | null
  status: DevStatus
  priority?: string | null
  category?: string | null
  /** Todos os tipos do card; `category` é o principal. */
  categorias?: string[] | null
  company_name?: string | null
  origem_ticket_id?: string | null
  /** Número do chamado de suporte que gerou o card (escalação). */
  origem_ticket_number?: string | null
  migrado?: boolean
  version?: string | null
  /** Slug do servidor de teste enquanto em Pronto p/ Teste ou Em Testes. */
  environment?: string | null
  previsao_entrega?: string | null
  inicio_planejado?: string | null
  /** Dependência aberta no projeto — o quadro não move o card. */
  bloqueado_projeto?: boolean | null
  esforco_entrega?: EsforcoEntrega | string | null
  /** Ordem manual da coluna (POST /tickets/reorder). */
  position?: number | null
  assignee?: { id: string; full_name?: string | null } | null
  created_at?: string
  description?: string | null
  pull_request_url?: string | null
  /** Produto SGC|PDV|SGI (filtro / sync GitHub). */
  product?: string | null
  /** Projeto do módulo Projetos (pendurado no Roadmap). */
  projeto_id?: string | null
  /** Espelho opcional do GET /tickets/kanban (quando o servidor enriquece). */
  projeto_cor?: string | null
  projeto_codigo?: string | null
  projeto_nome?: string | null
  /** Issue vinculada no GitHub (docs/github-kanban-sync.md). */
  github_repo?: string | null
  github_issue_number?: number | null
  github_issue_url?: string | null
  github_sync_status?: 'pending' | 'ok' | 'error' | string | null
  github_sync_error?: string | null
  /** A pendência que segura o card em Pausado; limpa quando ele sai de lá. */
  motivo_pausa?: string | null
  declaracoes?: { etapa: string; texto: string; autor?: string | null; em?: string }[]
  reprovacoes?: (Reprovacao & { autor?: string | null; em?: string })[]
  /** @deprecated preferir origem_ticket_number */
  origem_numero?: string | null
  /** Chamado de origem, resolvido pelo servidor na leitura (onda 5). */
  origem?: {
    id: string
    ticket_number?: string | null
    status?: string | null
    source?: string | null
    sla?: { breached?: boolean; minutes_remaining?: number | null } | null
  } | null
}

/** Monta o card do painel a partir do GET /tickets/:id (e opcionalmente do CardDoProjeto). */
export async function carregarCardKanbanDev(
  ticketId: string,
  parcial?: Partial<CardKanbanDev>,
): Promise<CardKanbanDev> {
  const r = await araraFetch.get<Record<string, unknown>>(`/api/tickets/${ticketId}`)
  const t = ((r as { data?: Record<string, unknown> })?.data ?? r) as Record<string, unknown>
  const assigned = t.assigned_to ?? t.assignee_id
  const assigneeObj = t.assignee as { id?: string; full_name?: string | null } | null | undefined
  const assignee = assigneeObj?.id
    ? { id: String(assigneeObj.id), full_name: assigneeObj.full_name ?? null }
    : assigned
      ? { id: String(assigned), full_name: (t.assignee_name as string | null) ?? null }
      : null
  return {
    ...parcial,
    id: String(t.id || ticketId),
    ticket_number: (t.ticket_number as string | null) ?? parcial?.ticket_number ?? null,
    dev_ticket_number: (t.dev_ticket_number as string | null) ?? parcial?.dev_ticket_number ?? null,
    title: (t.title as string | null) ?? parcial?.title ?? null,
    status: String(t.status || parcial?.status || 'backlog') as DevStatus,
    priority: (t.priority as string | null) ?? parcial?.priority ?? null,
    category: (t.category as string | null) ?? parcial?.category ?? null,
    categorias: (t.categorias as string[] | null) ?? parcial?.categorias ?? null,
    company_name: (t.company_name as string | null) ?? parcial?.company_name ?? null,
    origem_ticket_id: (t.origem_ticket_id as string | null) ?? parcial?.origem_ticket_id ?? null,
    origem_ticket_number: (t.origem_ticket_number as string | null) ?? parcial?.origem_ticket_number ?? null,
    migrado: Boolean(t.migrado ?? parcial?.migrado),
    version: (t.version as string | null) ?? parcial?.version ?? null,
    environment: (t.environment as string | null) ?? parcial?.environment ?? null,
    previsao_entrega: (t.previsao_entrega as string | null) ?? parcial?.previsao_entrega ?? null,
    inicio_planejado: (t.inicio_planejado as string | null) ?? parcial?.inicio_planejado ?? null,
    bloqueado_projeto: Boolean(t.bloqueado_projeto ?? parcial?.bloqueado_projeto),
    esforco_entrega: (t.esforco_entrega as string | null) ?? parcial?.esforco_entrega ?? null,
    assignee: assignee ?? parcial?.assignee ?? null,
    created_at: (t.created_at as string | undefined) ?? parcial?.created_at,
    description: (t.description as string | null) ?? parcial?.description ?? null,
    pull_request_url: (t.pull_request_url as string | null) ?? parcial?.pull_request_url ?? null,
    product: (t.product as string | null) ?? parcial?.product ?? null,
    projeto_id: (t.projeto_id as string | null) ?? parcial?.projeto_id ?? null,
    github_repo: (t.github_repo as string | null) ?? parcial?.github_repo ?? null,
    github_issue_number: (t.github_issue_number as number | null) ?? parcial?.github_issue_number ?? null,
    github_issue_url: (t.github_issue_url as string | null) ?? parcial?.github_issue_url ?? null,
    github_sync_status: (t.github_sync_status as string | null) ?? parcial?.github_sync_status ?? null,
    github_sync_error: (t.github_sync_error as string | null) ?? parcial?.github_sync_error ?? null,
    motivo_pausa: (t.motivo_pausa as string | null) ?? parcial?.motivo_pausa ?? null,
    declaracoes: (t.declaracoes as CardKanbanDev['declaracoes']) ?? parcial?.declaracoes,
    reprovacoes: (t.reprovacoes as CardKanbanDev['reprovacoes']) ?? parcial?.reprovacoes,
    origem_numero: (t.origem_numero as string | null) ?? parcial?.origem_numero ?? null,
  }
}


/** Tipos do card: a lista nova, caindo para `category` nos cards antigos. */
export function tiposDoCard(card: CardKanbanDev): string[] {
  if (card.categorias?.length) return card.categorias
  return card.category ? [card.category] : []
}
/**
 * `YYYY-MM-DD` → `DD/MM/AAAA` pelo próprio texto. `new Date('2026-09-20')` é
 * meia-noite em UTC, e no Brasil a data aparecia como o dia ANTERIOR.
 */
export function dataCurta(valor: string): string {
  const m = String(valor).match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : new Date(valor).toLocaleDateString('pt-BR')
}

function duracaoCurta(min: number): string {
  const a = Math.abs(min)
  if (a < 60) return `${a}m`
  if (a < 24 * 60) return `${Math.round(a / 60)}h`
  return `${Math.round(a / (24 * 60))}d`
}

/** Selo único de prazo: SLA do chamado de origem, previsão de sprint ou ASAP. */
export function PrazoSelo({ card, vazio }: { card: CardKanbanDev; vazio?: string }) {
  const p = prazoDoCard(card)
  if (p.fonte === 'asap') {
    return (
      <span title="ASAP — entregar o mais cedo possível" className="rounded px-1.5 py-0.5 font-medium bg-sem-error text-sem-error-fg">
        ASAP
      </span>
    )
  }
  if (p.situacao === 'sem_prazo') {
    return vazio ? <span className="text-muted-foreground/70">{vazio}</span> : null
  }
  const cor =
    p.situacao === 'vencido' ? 'bg-sem-error text-sem-error-fg'
      : p.situacao === 'em_risco' ? 'bg-sem-warning text-sem-warning-fg'
        : 'bg-muted text-muted-foreground'
  const texto =
    p.fonte === 'sla'
      ? p.situacao === 'vencido'
        ? 'SLA vencido'
        : `SLA ${p.minutos !== null ? duracaoCurta(p.minutos) : ''}`.trim()
      : `prev. ${dataCurta(card.previsao_entrega || '')}${p.situacao === 'vencido' ? ' · atrasada' : ''}`
  const titulo =
    p.fonte === 'sla'
      ? `${SITUACAO_PRAZO_LABEL[p.situacao]} — SLA do chamado de origem`
      : `${SITUACAO_PRAZO_LABEL[p.situacao]} — previsão de entrega${card.esforco_entrega ? ` (${labelEsforco(card.esforco_entrega as EsforcoEntrega)})` : ''}`
  return <span title={titulo} className={`rounded px-1.5 py-0.5 font-medium ${cor}`}>{texto}</span>
}
// ── Reprovação estruturada (item 2.6) — usada no painel de pendências ────────
function limparReprovacao(r: Reprovacao): Reprovacao {
  const t = (v?: string) => (v || '').trim()
  return {
    motivo: t(r.motivo),
    encontrado: t(r.encontrado),
    esperado: t(r.esperado),
    ...(t(r.observacoes) ? { observacoes: t(r.observacoes) } : {}),
    ...(t(r.orientacoes) ? { orientacoes: t(r.orientacoes) } : {}),
  }
}

function CampoReprovacao({ rotulo, obrigatorio, valor, onChange, placeholder, linhas }: {
  rotulo: string; obrigatorio?: boolean; valor: string; onChange: (v: string) => void
  placeholder: string; linhas: number
}) {
  return (
    <div>
      <label className="text-sm font-medium text-foreground">
        {rotulo}
        {obrigatorio ? ' *' : <span className="font-normal text-muted-foreground"> (opcional)</span>}
      </label>
      <textarea value={valor} onChange={(e) => onChange(e.target.value)} rows={linhas} placeholder={placeholder}
        className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm" />
    </div>
  )
}
// ── Detalhe do card ──────────────────────────────────────────────────────────
// Painel do PRÓPRIO quadro, de propósito: a tela de detalhe do Suporte oferece
// as ações daquele quadro (Em Atendimento, Resolvido…), que corromperiam o
// estado de um card Dev. Aqui é leitura + o link para o chamado de origem.
export function PainelDetalhe({ card: cardProp, cards = [], devs, onFechar, onAtualizado, onReestimar }: {
  card: CardKanbanDev
  /** Lista do quadro — ocupação dos servidores de teste. */
  cards?: { id: string; status: string; environment?: string | null }[]
  devs: { id: string; nome: string }[]
  onFechar: () => void; onAtualizado: () => void
  onReestimar?: () => void
}) {
  const { user: usuarioPainel } = useAuth()
  const podeEditar = hasMinRole(usuarioPainel?.roles?.[0], 'developer')
  // Espelho local: completar pendências atualiza o "!" sem esperar o reload.
  const [card, setCard] = useState(cardProp)
  useEffect(() => { setCard(cardProp) }, [cardProp])
  const pendencias = useMemo(() => pendenciasDoCard(card), [card])
  const falta = (id: PendenciaId) => pendencias.some((p) => p.id === id)

  const [linkEdit, setLinkEdit] = useState(cardProp.pull_request_url || '')
  const [salvandoLink, setSalvandoLink] = useState(false)
  const [linkSalvo, setLinkSalvo] = useState(cardProp.pull_request_url || '')
  useEffect(() => {
    setLinkEdit(cardProp.pull_request_url || '')
    setLinkSalvo(cardProp.pull_request_url || '')
  }, [cardProp.id, cardProp.pull_request_url])

  const [responsavelAtual, setResponsavelAtual] = useState(cardProp.assignee?.id || '')
  const [salvandoResp, setSalvandoResp] = useState(false)
  const [erroResp, setErroResp] = useState('')
  useEffect(() => { setResponsavelAtual(cardProp.assignee?.id || '') }, [cardProp.id, cardProp.assignee?.id])
  const opcoes = card.assignee && !devs.some((d) => d.id === card.assignee!.id)
    ? [{ id: card.assignee.id, nome: card.assignee.full_name || 'Responsável atual' }, ...devs]
    : devs

  const trocarResponsavel = async (novo: string) => {
    const anterior = responsavelAtual
    setResponsavelAtual(novo)
    setSalvandoResp(true)
    setErroResp('')
    try {
      const resposta = await araraFetch.post(`/api/tickets/${card.id}/assign`, corpoDaTrocaDeResponsavel(novo))
      if (historicoFalhou(resposta)) setErroResp(AVISO_SEM_HISTORICO)
      const achado = opcoes.find((d) => d.id === novo)
      const assignee = novo ? { id: novo, full_name: achado?.nome ?? null } : null
      setCard((c) => ({ ...c, assignee }))
      onAtualizado()
    } catch (e) {
      setResponsavelAtual(anterior)
      setErroResp(e instanceof Error ? e.message : 'Não foi possível trocar o responsável.')
    } finally {
      setSalvandoResp(false)
    }
  }

  // Completar campos sem mudar status (move soft com status atual).
  const [erroPend, setErroPend] = useState('')
  const [salvandoPend, setSalvandoPend] = useState<string | null>(null)
  const completar = async (extras: Parameters<typeof kanbanDevApi.mover>[2], patchLocal: Partial<CardKanbanDev>) => {
    setErroPend('')
    setSalvandoPend(Object.keys(extras || {})[0] || 'ok')
    try {
      const r = await kanbanDevApi.mover(card.id, card.status, extras)
      const data = (r.data || {}) as Partial<CardKanbanDev>
      setCard((c) => ({ ...c, ...patchLocal, ...data, status: c.status }))
      onAtualizado()
      return true
    } catch (e) {
      setErroPend(e instanceof Error ? e.message : String(e))
      return false
    } finally {
      setSalvandoPend(null)
    }
  }

  // PUT /tickets/:id não aceita pull_request_url (allowlist). Via mover soft.
  const salvarLink = async () => {
    const url = linkEdit.trim()
    setSalvandoLink(true)
    try {
      const ok = await completar({ pull_request_url: url || '' }, { pull_request_url: url || null })
      if (ok) setLinkSalvo(url)
    } finally {
      setSalvandoLink(false)
    }
  }

  const [esforco, setEsforco] = useState<EsforcoEntrega | ''>('')
  const [dataAsap, setDataAsap] = useState('')
  const hojeIso = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` })()
  const asapSemData = esforco === 'asap' && !(dataAsap && dataAsap >= hojeIso)

  const [versao, setVersao] = useState(cardProp.version || '')
  const [novaVersao, setNovaVersao] = useState('')
  const [versoes, setVersoes] = useState<Versao[]>([])
  useEffect(() => {
    if (falta('versao') || !card.version) {
      kanbanDevApi.versoes.listar().then((r) => setVersoes(r.data || [])).catch(() => {})
    }
  }, [card.id, card.version, card.status]) // eslint-disable-line react-hooks/exhaustive-deps

  const [motivo, setMotivo] = useState('')
  const [declaradoDev, setDeclaradoDev] = useState(false)
  const [declaradoQa, setDeclaradoQa] = useState(false)
  const [reprovacao, setReprovacao] = useState<Reprovacao>({ motivo: '', encontrado: '', esperado: '', observacoes: '', orientacoes: '' })
  const [descEdit, setDescEdit] = useState('')
  const [salvandoDesc, setSalvandoDesc] = useState(false)

  // O atendimento vem PARA CÁ: o dev lê evidências, mensagens e anexos sem
  // trocar de página. O link para o Suporte vira atalho, não caminho.
  const [origem, setOrigem] = useState<OrigemPacote | null>(null)
  const [carregandoOrigem, setCarregandoOrigem] = useState(false)
  useEffect(() => {
    if (!card.origem_ticket_id) return
    setCarregandoOrigem(true)
    carregarOrigem(card.origem_ticket_id)
      .then(setOrigem)
      .finally(() => setCarregandoOrigem(false))
  }, [card.origem_ticket_id])

  // Anexos do PRÓPRIO card (onda 2): evidência de teste, script, documento de
  // homologação. Os do chamado de origem continuam abaixo, só leitura.
  // Comentários do PRÓPRIO card (onda 4): análise, testes, pendências. Só os
  // internos — a cópia ao cliente mora no chamado de origem, não aqui.
  const [comentariosCard, setComentariosCard] = useState<InternalComment[]>([])
  const carregarComentarios = useCallback(() => {
    kanbanDevApi.mensagens(card.id)
      .then((r) => setComentariosCard((Array.isArray(r.data) ? r.data : []).filter((m) => m.is_internal)))
      .catch(() => setComentariosCard([]))
  }, [card.id])
  useEffect(() => { carregarComentarios() }, [carregarComentarios])

  const [anexosCard, setAnexosCard] = useState<AttachmentItem[]>([])
  useEffect(() => {
    kanbanDevApi.anexos(card.id)
      .then((r) => setAnexosCard(Array.isArray(r.data) ? r.data : []))
      .catch(() => setAnexosCard([]))
  }, [card.id])

  // A lista do quadro corta a descrição em 220 chars (performance). Aqui
  // buscamos o ticket completo pela rota própria — senão o painel mostra
  // só o trecho com "…" e parece que o campo não dá pra expandir.
  const [descricaoCompleta, setDescricaoCompleta] = useState<string | null>(null)
  const [carregandoDesc, setCarregandoDesc] = useState(true)
  useEffect(() => {
    let vivo = true
    setCarregandoDesc(true)
    setDescricaoCompleta(null)
    carregarDescricaoCompleta(card.id)
      .then((d) => { if (vivo) setDescricaoCompleta(d) })
      .catch(() => { if (vivo) setDescricaoCompleta(card.description || '') })
      .finally(() => { if (vivo) setCarregandoDesc(false) })
    return () => { vivo = false }
  }, [card.id, card.description])

  const textoDescricao = descricaoCompleta ?? card.description ?? ''
  const numeroOrigem = String(card.origem_ticket_number || card.origem_numero || '').trim()

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50" onClick={onFechar}>
      <div className="h-full w-full max-w-2xl overflow-y-auto border-l bg-background p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm font-semibold text-muted-foreground">{numeroDev(card.ticket_number, card.dev_ticket_number ?? card.devTicketNumber)}</span>
              {numeroOrigem ? (
                <>
                  <span className="text-muted-foreground/50" aria-hidden>·</span>
                  {card.origem_ticket_id ? (
                    <a
                      href={`/admin/tickets/view/?id=${encodeURIComponent(card.origem_ticket_id)}`}
                      className="font-mono text-sm font-semibold text-muted-foreground hover:text-primary hover:underline"
                      title="Chamado de origem"
                    >
                      {numeroOrigem}
                    </a>
                  ) : (
                    <span className="font-mono text-sm font-semibold text-muted-foreground">{numeroOrigem}</span>
                  )}
                </>
              ) : null}
              <span className="rounded bg-muted px-2 py-0.5 text-xs">{DEV_LABELS[card.status]}</span>
              {card.migrado && <span className="rounded bg-amber-500/15 px-2 py-0.5 text-xs text-amber-600 dark:text-amber-400">migrado</span>}
            </div>
            <h2 className="mt-1 text-lg font-semibold leading-snug text-foreground">{card.title}</h2>
          </div>
          <button onClick={onFechar} className="rounded-md border px-2 py-1 text-sm text-muted-foreground hover:bg-muted">✕</button>
        </div>

        {pendencias.length > 0 && podeEditar && (
          <div className="mt-4 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
            <div className="flex items-start gap-2">
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500 text-[11px] font-bold text-white">!</span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">Faltam informações nesta etapa</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-amber-900/90 dark:text-amber-200/90">
                  {pendencias.map((p) => <li key={p.id}>{p.label}</li>)}
                </ul>
              </div>
            </div>
            {erroPend && <p className="mt-2 text-xs text-destructive">{erroPend}</p>}

            {falta('esforco') && (
              <div className="mt-3 space-y-2 border-t border-amber-500/20 pt-3">
                <p className="text-xs font-medium text-foreground">Estimar esforço</p>
                <div className="space-y-1">
                  {ESFORCO_OPCOES.map((op) => (
                    <label key={op.value} className={`flex cursor-pointer items-start gap-2 rounded-md border px-2 py-1.5 text-xs ${esforco === op.value ? 'border-primary bg-background' : 'border-transparent hover:bg-background/60'}`}>
                      <input type="radio" name="esforco-painel" className="mt-0.5" checked={esforco === op.value} onChange={() => setEsforco(op.value)} />
                      <span><span className="font-medium">{op.label}</span> — {op.ajuda}</span>
                    </label>
                  ))}
                </div>
                {esforco === 'asap' && (
                  <input type="date" min={hojeIso} value={dataAsap} onChange={(e) => setDataAsap(e.target.value)}
                    className="w-full rounded-md border bg-background px-2 py-1.5 text-sm" />
                )}
                <button type="button" disabled={!esforcoValido(esforco) || asapSemData || salvandoPend === 'esforco_entrega'}
                  onClick={() => {
                    if (!esforcoValido(esforco)) return
                    void completar(
                      {
                        esforco_entrega: esforco,
                        previsao_entrega: esforco === 'asap' ? dataAsap : previsaoDeEsforco(esforco),
                      },
                      { esforco_entrega: esforco, previsao_entrega: esforco === 'asap' ? dataAsap : previsaoDeEsforco(esforco) },
                    )
                  }}
                  className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground disabled:opacity-50">
                  {salvandoPend === 'esforco_entrega' ? 'Salvando…' : 'Salvar esforço'}
                </button>
              </div>
            )}

            {falta('responsavel') && (
              <div className="mt-3 space-y-1 border-t border-amber-500/20 pt-3">
                <p className="text-xs font-medium text-foreground">Delegar responsável</p>
                <select value={responsavelAtual} disabled={salvandoResp}
                  onChange={(e) => trocarResponsavel(e.target.value)}
                  className="w-full rounded-md border bg-background px-2 py-1.5 text-sm disabled:opacity-50">
                  <option value="">Sem responsável</option>
                  {opcoes.map((d) => <option key={d.id} value={d.id}>{d.nome}</option>)}
                </select>
              </div>
            )}

            {falta('descricao') && (
              <div className="mt-3 space-y-1 border-t border-amber-500/20 pt-3">
                <p className="text-xs font-medium text-foreground">Preencher descrição</p>
                <textarea value={descEdit} onChange={(e) => setDescEdit(e.target.value)} rows={3}
                  placeholder="O que precisa ser feito"
                  className="w-full rounded-md border bg-background px-2 py-1.5 text-sm" />
                <button type="button" disabled={!descEdit.trim() || salvandoDesc}
                  onClick={async () => {
                    setSalvandoDesc(true); setErroPend('')
                    try {
                      await araraFetch.put(`/api/tickets/${card.id}`, { description: descEdit.trim() })
                      setCard((c) => ({ ...c, description: descEdit.trim() }))
                      setDescricaoCompleta(descEdit.trim())
                      onAtualizado()
                    } catch (e) {
                      setErroPend(e instanceof Error ? e.message : String(e))
                    } finally {
                      setSalvandoDesc(false)
                    }
                  }}
                  className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground disabled:opacity-50">
                  {salvandoDesc ? 'Salvando…' : 'Salvar descrição'}
                </button>
              </div>
            )}

            {falta('linkGithub') && (
              <div className="mt-3 space-y-1 border-t border-amber-500/20 pt-3">
                <p className="text-xs font-medium text-foreground">Link do Pull Request</p>
                <div className="flex gap-2">
                  <input value={linkEdit} onChange={(e) => setLinkEdit(e.target.value)}
                    placeholder="https://github.com/…"
                    className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1.5 text-sm" />
                  <button type="button" onClick={salvarLink} disabled={salvandoLink || !linkEdit.trim()}
                    className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground disabled:opacity-50">
                    {salvandoLink ? '…' : 'Salvar'}
                  </button>
                </div>
              </div>
            )}

            {falta('declaracao_dev') && DEV_EXIGE.desenvolvimento_finalizado?.declaracao && (
              <div className="mt-3 space-y-2 border-t border-amber-500/20 pt-3">
                <label className="flex items-start gap-2 text-xs text-foreground">
                  <input type="checkbox" checked={declaradoDev} onChange={(e) => setDeclaradoDev(e.target.checked)} className="mt-0.5" />
                  <span>{DEV_EXIGE.desenvolvimento_finalizado.declaracao}</span>
                </label>
                <button type="button" disabled={!declaradoDev || !!salvandoPend}
                  onClick={() => void completar(
                    { declaracao: DEV_EXIGE.desenvolvimento_finalizado!.declaracao },
                    { declaracoes: [...(card.declaracoes || []), { etapa: 'desenvolvimento_finalizado', texto: DEV_EXIGE.desenvolvimento_finalizado!.declaracao! }] },
                  )}
                  className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground disabled:opacity-50">
                  Registrar declaração
                </button>
              </div>
            )}

            {falta('declaracao_qa') && DEV_EXIGE.teste_aprovado?.declaracao && (
              <div className="mt-3 space-y-2 border-t border-amber-500/20 pt-3">
                <label className="flex items-start gap-2 text-xs text-foreground">
                  <input type="checkbox" checked={declaradoQa} onChange={(e) => setDeclaradoQa(e.target.checked)} className="mt-0.5" />
                  <span>{DEV_EXIGE.teste_aprovado.declaracao}</span>
                </label>
                <button type="button" disabled={!declaradoQa || !!salvandoPend}
                  onClick={() => void completar(
                    { declaracao: DEV_EXIGE.teste_aprovado!.declaracao },
                    { declaracoes: [...(card.declaracoes || []), { etapa: 'teste_aprovado', texto: DEV_EXIGE.teste_aprovado!.declaracao! }] },
                  )}
                  className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground disabled:opacity-50">
                  Registrar declaração QA
                </button>
              </div>
            )}

            {falta('reprovacao') && (
              <div className="mt-3 space-y-2 border-t border-amber-500/20 pt-3">
                <p className="text-xs font-medium text-foreground">Motivo da reprovação</p>
                <CampoReprovacao rotulo="Motivo" obrigatorio linhas={2} placeholder="Por que não passou"
                  valor={reprovacao.motivo} onChange={(v) => setReprovacao({ ...reprovacao, motivo: v })} />
                <CampoReprovacao rotulo="Encontrado" obrigatorio linhas={2} placeholder="O que aconteceu"
                  valor={reprovacao.encontrado} onChange={(v) => setReprovacao({ ...reprovacao, encontrado: v })} />
                <CampoReprovacao rotulo="Esperado" obrigatorio linhas={2} placeholder="O que deveria acontecer"
                  valor={reprovacao.esperado} onChange={(v) => setReprovacao({ ...reprovacao, esperado: v })} />
                <button type="button"
                  disabled={!reprovacao.motivo.trim() || !reprovacao.encontrado.trim() || !reprovacao.esperado.trim() || !!salvandoPend}
                  onClick={() => {
                    const limpa = limparReprovacao(reprovacao)
                    void completar(
                      { motivo: limpa.motivo, reprovacao: limpa },
                      {
                        reprovacoes: [...(card.reprovacoes || []), limpa],
                        declaracoes: [...(card.declaracoes || []), { etapa: 'teste_reprovado', texto: limpa.motivo }],
                      },
                    )
                  }}
                  className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground disabled:opacity-50">
                  Salvar reprovação
                </button>
              </div>
            )}

            {falta('versao') && (
              <div className="mt-3 space-y-2 border-t border-amber-500/20 pt-3">
                <p className="text-xs font-medium text-foreground">Versão aplicada</p>
                <select value={versao} onChange={(e) => { setVersao(e.target.value); setNovaVersao('') }}
                  className="w-full rounded-md border bg-background px-2 py-1.5 text-sm">
                  <option value="">— escolher versão —</option>
                  {versoes.map((v) => <option key={v.id} value={v.numero}>{v.numero}</option>)}
                </select>
                <input value={novaVersao} onChange={(e) => { setNovaVersao(e.target.value); setVersao('') }}
                  placeholder="…ou cadastrar nova (ex.: 2.7.2)"
                  className="w-full rounded-md border bg-background px-2 py-1.5 text-sm" />
                <button type="button" disabled={!(versao || novaVersao.trim()) || !!salvandoPend}
                  onClick={async () => {
                    let v = versao
                    if (!v && novaVersao.trim()) {
                      const r = await kanbanDevApi.versoes.criar(novaVersao.trim())
                      v = r.data.numero
                    }
                    if (!v) return
                    void completar({ version: v }, { version: v })
                  }}
                  className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground disabled:opacity-50">
                  Salvar versão
                </button>
              </div>
            )}

            {(falta('motivo_pausa') || falta('motivo_descarte')) && (
              <div className="mt-3 space-y-2 border-t border-amber-500/20 pt-3">
                <p className="text-xs font-medium text-foreground">
                  {falta('motivo_pausa') ? 'Motivo da pausa' : 'Motivo do descarte'}
                </p>
                <textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={3}
                  placeholder={falta('motivo_pausa') ? 'Qual pendência segura o card' : 'Motivo — volta para o atendente'}
                  className="w-full rounded-md border bg-background px-2 py-1.5 text-sm" />
                <button type="button" disabled={motivo.trim().length < 3 || !!salvandoPend}
                  onClick={() => void completar(
                    { motivo: motivo.trim() },
                    falta('motivo_pausa')
                      ? { motivo_pausa: motivo.trim(), declaracoes: [...(card.declaracoes || []), { etapa: 'pausado', texto: motivo.trim() }] }
                      : { declaracoes: [...(card.declaracoes || []), { etapa: 'descartado', texto: motivo.trim() }] },
                  )}
                  className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground disabled:opacity-50">
                  Salvar motivo
                </button>
              </div>
            )}
          </div>
        )}

        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          {tiposDoCard(card).length > 0 && (
            <><dt className="text-muted-foreground">{tiposDoCard(card).length > 1 ? 'Tipos' : 'Tipo'}</dt>
            <dd className="capitalize">{tiposDoCard(card).join(' · ')}</dd></>
          )}
          {card.priority && <><dt className="text-muted-foreground">Prioridade</dt><dd>{getPriorityLabel(card.priority)}</dd></>}
          {card.company_name && <><dt className="text-muted-foreground">Cliente</dt><dd>{card.company_name}</dd></>}
          <dt className="text-muted-foreground">Responsável</dt>
          <dd>
            {podeEditar ? (
              <>
                <select value={responsavelAtual} disabled={salvandoResp}
                  onChange={(e) => trocarResponsavel(e.target.value)}
                  className="w-full rounded-md border bg-background px-2 py-1 text-sm disabled:opacity-50">
                  <option value="">Sem responsável</option>
                  {opcoes.map((d) => <option key={d.id} value={d.id}>{d.nome}</option>)}
                </select>
                {erroResp && <p className="mt-1 text-xs text-destructive">{erroResp}</p>}
              </>
            ) : (
              card.assignee?.full_name || <span className="text-muted-foreground/70">Sem responsável</span>
            )}
          </dd>
          {card.version && <><dt className="text-muted-foreground">Versão</dt><dd>{card.version}</dd></>}
          {card.environment && (
            <><dt className="text-muted-foreground">Servidor de teste</dt>
            <dd>
              {labelServidorTeste(card.environment)}
              {travaTeste(card.status) && ehServidorTeste(card.environment) ? ' · ocupado' : ''}
            </dd></>
          )}
          {card.esforco_entrega && <><dt className="text-muted-foreground">Esforço</dt>
            <dd>{labelEsforco(card.esforco_entrega as EsforcoEntrega) || card.esforco_entrega}</dd></>}
          {card.previsao_entrega && <><dt className="text-muted-foreground">Previsão (interna)</dt>
            <dd>{dataCurta(card.previsao_entrega)}{String(card.previsao_entrega).includes('T12') || !String(card.previsao_entrega).includes('T') ? ' · 12:00' : ''}</dd></>}
          <dt className="text-muted-foreground">Prazo</dt>
          <dd className="flex flex-wrap items-center gap-2">
            <PrazoSelo card={card} vazio="Sem prazo" />
            {podeEditar && onReestimar && podeReestimar(card) && (
              <button type="button" onClick={onReestimar}
                className="rounded border border-sem-error/40 px-2 py-0.5 text-xs font-medium text-sem-error-fg hover:bg-sem-error/15">
                Reestimar
              </button>
            )}
          </dd>
          {card.created_at && <><dt className="text-muted-foreground">Criado em</dt>
            <dd>{new Date(card.created_at).toLocaleDateString('pt-BR')}</dd></>}
        </dl>

        <TrocarServidorTeste
          card={{ id: card.id, status: card.status, environment: card.environment }}
          cards={cards}
          podeEditar={podeEditar}
          aoTrocar={onAtualizado}
        />

        {(card.github_issue_url || card.github_sync_status === 'error' || card.github_repo) && (
          <div className="mt-4">
            <label className="text-xs font-medium uppercase text-muted-foreground">Issue no GitHub</label>
            {card.github_issue_url ? (
              <a href={card.github_issue_url} target="_blank" rel="noreferrer"
                className="mt-1 flex items-center justify-between rounded-md border px-3 py-2 text-sm text-primary hover:bg-muted">
                <span className="truncate">
                  {card.github_repo || 'AraraTech-Co'}{card.github_issue_number != null ? `#${card.github_issue_number}` : ''} — abrir Issue
                </span>
                <span aria-hidden>↗</span>
              </a>
            ) : card.github_sync_status === 'error' ? (
              <p className="mt-1 text-sm text-sem-error-fg">
                Falha ao criar Issue{card.github_repo ? ` em ${card.github_repo}` : ''}: {card.github_sync_error || 'erro desconhecido'}
              </p>
            ) : (
              <p className="mt-1 text-sm text-muted-foreground">
                Aguardando Issue{card.github_repo ? ` (${card.github_repo})` : ''}…
              </p>
            )}
          </div>
        )}

        <div className="mt-4">
          <label className="text-xs font-medium uppercase text-muted-foreground">Branch / Pull Request no GitHub</label>
          {podeEditar ? (
            <div className="mt-1 flex gap-2">
              <input value={linkEdit} onChange={(e) => setLinkEdit(e.target.value)}
                placeholder="https://github.com/araratec/…"
                className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm" />
              <button onClick={salvarLink} disabled={salvandoLink || linkEdit.trim() === linkSalvo}
                className="shrink-0 rounded-md border px-3 py-2 text-sm disabled:opacity-50">
                {salvandoLink ? '…' : 'Salvar'}
              </button>
              {linkSalvo && (
                <a href={linkSalvo} target="_blank" rel="noreferrer"
                  className="flex shrink-0 items-center rounded-md border px-3 py-2 text-sm text-primary hover:bg-muted">↗</a>
              )}
            </div>
          ) : linkSalvo ? (
            <a href={linkSalvo} target="_blank" rel="noreferrer"
              className="mt-1 flex items-center justify-between rounded-md border px-3 py-2 text-sm text-primary hover:bg-muted">
              <span className="truncate">{linkSalvo}</span><span aria-hidden>↗</span>
            </a>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">Ainda sem link.</p>
          )}
        </div>
        {!card.origem_ticket_id && (
          <p className="mt-4 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
            Demanda interna — não veio de chamado.
          </p>
        )}

        {(carregandoDesc || textoDescricao) && (
          <div className="mt-4">
            <h3 className="text-sm font-semibold text-foreground">Descrição</h3>
            {carregandoDesc && !textoDescricao ? (
              <p className="mt-1 text-sm text-muted-foreground">Carregando descrição…</p>
            ) : (
              <p className="mt-1 whitespace-pre-wrap rounded-md border bg-muted/30 p-3 text-sm leading-relaxed text-foreground">
                {textoDescricao}
              </p>
            )}
          </div>
        )}

        {card.origem_ticket_id && (
          <div className="mt-5 border-t pt-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">
                Chamado de origem{origem?.ticket ? ` — ${String((origem.ticket as { ticket_number?: unknown }).ticket_number || '')}` : ''}
              </h3>
              <a href={`/admin/tickets/view/?id=${encodeURIComponent(card.origem_ticket_id)}`}
                target="_blank" rel="noreferrer"
                className="text-xs text-primary hover:underline">abrir no Suporte ↗</a>
            </div>
            {carregandoOrigem && <p className="mt-2 text-sm text-muted-foreground">Carregando atendimento…</p>}
            {origem && (
              <>
                {Boolean((origem.ticket as { description?: unknown } | null)?.description) && (
                  <div className="mt-2">
                    <h4 className="text-xs font-medium uppercase text-muted-foreground">Descrição do chamado</h4>
                    <p className="mt-1 whitespace-pre-wrap rounded-md border bg-muted/30 p-3 text-sm leading-relaxed">
                      {String((origem.ticket as { description?: unknown }).description)}
                    </p>
                  </div>
                )}
                {origem.anexos.length > 0 && (
                  <div className="mt-3">
                    <h4 className="text-xs font-medium uppercase text-muted-foreground">Anexos ({origem.anexos.length})</h4>
                    <div className="mt-1 space-y-2">
                      {origem.anexos.map((an) => {
                        // Anexos do sistema ANTIGO apontam para /uploads/… — o
                        // filesystem efêmero do deploy Next, perdido nos
                        // redeploys (dívida conhecida). O arquivo não existe
                        // mais; dizer isso é melhor que um ícone quebrado. Os
                        // atuais vêm embutidos (data:) e renderizam normal.
                        const perdido = an.url.startsWith('/uploads/')
                        if (perdido) {
                          return (
                            <div key={an.id}
                              className="flex items-center justify-between rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
                              <span className="truncate">{an.nome}</span>
                              <span className="shrink-0 text-xs">arquivo do sistema antigo — indisponível</span>
                            </div>
                          )
                        }
                        return an.tipo.startsWith('image/') && an.url ? (
                          <a key={an.id} href={an.url} target="_blank" rel="noreferrer" className="block">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={an.url} alt={an.nome}
                              className="max-h-56 rounded-md border object-contain"
                              onError={(e) => { e.currentTarget.style.display = 'none' }} />
                            <span className="mt-0.5 block text-xs text-muted-foreground">{an.nome}</span>
                          </a>
                        ) : (
                          <a key={an.id} href={an.url || undefined} target="_blank" rel="noreferrer"
                            className="flex items-center justify-between rounded-md border px-3 py-2 text-sm text-primary hover:bg-muted">
                            <span className="truncate">{an.nome}</span><span aria-hidden>↗</span>
                          </a>
                        )
                      })}
                    </div>
                  </div>
                )}
                {origem.mensagens.length > 0 && (
                  <div className="mt-3">
                    <h4 className="text-xs font-medium uppercase text-muted-foreground">Mensagens ({origem.mensagens.length})</h4>
                    <ul className="mt-1 max-h-72 space-y-2 overflow-y-auto pr-1">
                      {origem.mensagens.map((msg) => (
                        <li key={msg.id}
                          className={`rounded-md border p-2.5 text-sm ${msg.is_internal ? 'border-amber-500/30 bg-amber-500/5' : ''}`}>
                          <div className="text-xs text-muted-foreground">
                            {msg.sender_name || 'Sem nome'}
                            {msg.is_internal && <span className="ml-1.5 rounded bg-amber-500/15 px-1 py-0.5 text-[10px] text-amber-600 dark:text-amber-400">interna</span>}
                            {msg.created_at && <> · {new Date(msg.created_at).toLocaleString('pt-BR')}</>}
                          </div>
                          <p className="mt-0.5 whitespace-pre-wrap">{msg.message}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {!origem.anexos.length && !origem.mensagens.length && !(origem.ticket as { description?: unknown } | null)?.description && (
                  <p className="mt-2 text-sm text-muted-foreground">O chamado não tem descrição, mensagens nem anexos.</p>
                )}
              </>
            )}
          </div>
        )}

        <div className="mt-4">
          <TicketInternalComments
            ticketId={card.id}
            comments={comentariosCard}
            currentUserId={String(usuarioPainel?.id || '')}
            onChanged={carregarComentarios}
            copiaOrigem={card.origem_ticket_id ? { numero: card.origem_ticket_number || card.origem_numero || '' } : null}
          />
        </div>

        <div className="mt-4">
          <TicketAttachments ticketId={card.id} attachments={anexosCard} />
        </div>

        {Array.isArray(card.reprovacoes) && card.reprovacoes.length > 0 && (
          <div className="mt-4">
            <h3 className="text-sm font-semibold text-foreground">Reprovações no teste</h3>
            <ul className="mt-1 space-y-2">
              {[...card.reprovacoes].reverse().map((r, i) => (
                <li key={i} className="rounded-md border p-3 text-sm">
                  {r.em && <div className="text-xs text-muted-foreground">{new Date(r.em).toLocaleString('pt-BR')}</div>}
                  <p className="mt-1 font-medium text-foreground">{r.motivo}</p>
                  <dl className="mt-2 space-y-1.5 text-xs">
                    {([
                      ['Encontrado', r.encontrado],
                      ['Esperado', r.esperado],
                      ['Orientações', r.orientacoes],
                      ['Observações', r.observacoes],
                    ] as const).filter(([, v]) => v).map(([rotulo, v]) => (
                      <div key={rotulo}>
                        <dt className="text-muted-foreground">{rotulo}</dt>
                        <dd className="whitespace-pre-wrap text-foreground">{v}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
          </div>
        )}

        {Array.isArray(card.declaracoes) && card.declaracoes.length > 0 && (
          <div className="mt-4">
            <h3 className="text-sm font-semibold text-foreground">Declarações registradas</h3>
            <ul className="mt-1 space-y-2">
              {card.declaracoes.map((d, i) => (
                <li key={i} className="rounded-md border p-3 text-sm">
                  <div className="text-xs text-muted-foreground">
                    {DEV_LABELS[d.etapa as DevStatus] || d.etapa}
                    {d.em && <> · {new Date(d.em).toLocaleString('pt-BR')}</>}
                  </div>
                  <p className="mt-1 whitespace-pre-wrap">{d.texto}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}
