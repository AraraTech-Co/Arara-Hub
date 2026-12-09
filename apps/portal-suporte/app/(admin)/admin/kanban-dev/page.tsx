'use client'

// =============================================================================
// Kanban Dev — o quadro da equipe de Desenvolvimento.
//
// Deliberadamente NÃO reusa kanban-board.tsx: aquele arquivo tem 1000+ linhas
// de preocupações só do Suporte (SLA, bulk, presets, agrupamento) e a diretriz
// do projeto é não engordar os gigantes. Este quadro tem regras próprias
// (máquina de estados com validações por etapa) e vive em um arquivo enxuto.
//
// Move soft: arraste/menu muda o status na hora. Campos faltantes viram "!"
// cumulativo no card; o painel completa. Servidor só trava um-em-dev por pessoa.
// =============================================================================

import { useCallback, useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useCompanies } from '@/hooks/use-companies'
import { ANEXO_ACCEPT, ANEXO_MAX_MB, anexarAoChamado, motivoRecusaAnexo } from '@/lib/anexos'
import { TicketAttachments, type AttachmentItem } from '@/components/tickets/ticket-attachments'
import { TicketInternalComments, type InternalComment } from '@/components/tickets/ticket-internal-comments'
import { PRIORITY_OPTIONS, getPriorityBorder, getPriorityLabel } from '@/lib/ticket-priority'
import { podeReestimar, prazoDoCard, SITUACAO_PRAZO_LABEL } from '@/lib/dev-prazo'
import {
  ESFORCO_OPCOES, ESFORCO_REESTIMAR_OPCOES, esforcoValido, labelEsforco, previsaoDeEsforco,
  type EsforcoEntrega, type EsforcoReestimar,
} from '@/lib/dev-esforco'
import { aplicarFiltros, contarAtivos, FILTROS_VAZIOS, filtrosDaUrl, filtrosNaUrl, type FiltrosDev } from '@/lib/dev-filtros'
import {
  cardPassaFiltroProduto, DEV_PRODUTO_COR, DEV_PRODUTOS, DEV_PRODUTOS_PADRAO, DevProduto,
  droppableProdutoId, isDevProdutoGithub, produtoDoCard, produtoDoDroppableId, produtosDaUrl, produtosNaUrl,
  type DevProdutoAtribuivel,
} from '@/lib/dev-produto'
import { DevFilterBar } from '@/components/kanban-dev/dev-filter-bar'
import { DevSortBar } from '@/components/kanban-dev/dev-sort-bar'
import {
  chutarProFundoPorPrioridade, moverNaOrdem, ordenacaoDaUrl, ordenacaoNaUrl,
  ordenarCards, ordenarPorUrgencia, opcaoDe, ORDENACAO_PADRAO, type OrdenacaoDev,
} from '@/lib/dev-ordenacao'

/** Backlog: quantos cards renderizar de uma vez (lazy no "+"). */
const BACKLOG_PAGINA = 30
import {
  DndContext, DragOverlay, PointerSensor, useDraggable, useDroppable,
  useSensor, useSensors, type DragEndEvent, type DragStartEvent,
} from '@dnd-kit/core'
import { useAuth } from '@/lib/arara/AuthProvider'
import { hasMinRole } from '@/lib/arara/auth-storage'
import {
  DEV_COLUNAS, DEV_EXIGE, DEV_LABELS, DEV_MARCADOR,
  cardAtivoDaPessoa, corpoDaTrocaDeResponsavel, numeroDev, pendenciasDoCard,
  type DevStatus, type PendenciaId,
} from '@/lib/kanban-dev'
import { AVISO_SEM_HISTORICO, historicoFalhou } from '@/lib/tickets/atribuicao'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { araraFetchIndicadores, carregarDescricaoCompleta, carregarOrigem, kanbanDevApi, type OrigemPacote, type Versao, type Reprovacao } from '@/lib/api/kanban-dev'
import { arara, araraFetch } from '@/lib/arara/client'
import { projetosApi } from '@/lib/api/projetos'
import { corDoProjeto, corDoProjetoId, hexComAlpha } from '@/lib/projetos-cores'

type Card = {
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
  previsao_entrega?: string | null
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

/** Tipos do card: a lista nova, caindo para `category` nos cards antigos. */
function tiposDoCard(card: Card): string[] {
  if (card.categorias?.length) return card.categorias
  return card.category ? [card.category] : []
}

export default function KanbanDevPage() {
  const { user } = useAuth()
  const [cards, setCards] = useState<Card[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [verDescartados, setVerDescartados] = useState(false)
  // Aplicados no cliente há mais de uma semana ficam fora do quadro (o servidor
  // os deixa de fora e diz quantos). O botão "Arquivados" busca de novo com eles.
  const [verArquivados, setVerArquivados] = useState(false)
  const [aplicadosOcultos, setAplicadosOcultos] = useState(0)
  // Indicadores do §23 — derivados do ActivityLog no servidor (GET
  // /dev/indicadores). O "desde" é deliberado: o histórico começa na virada,
  // e número sem essa nota parece medir o que nunca foi medido.
  const [indicadores, setIndicadores] = useState<{
    desde: string
    retrabalho_voltas: number
    origem: { de_chamado: number; internas: number }
    tempo_por_etapa: Record<string, { media_horas: number; amostras: number }>
  } | null>(null)
  const [reestimando, setReestimando] = useState<Card | null>(null)
  const [detalhe, setDetalhe] = useState<Card | null>(null)
  // Equipe elegível a responsável de desenvolvimento: developer+.
  const [devs, setDevs] = useState<{ id: string; nome: string }[]>([])
  // Quem pode ser RESPONSÁVEL no filtro: suporte para cima. `devs` continua
  // developer+ porque é a lista de quem pode assumir o desenvolvimento.
  const [pessoas, setPessoas] = useState<{ id: string; nome: string }[]>([])
  const [criando, setCriando] = useState(false)
  const [sincronizando, setSincronizando] = useState(false)
  const [vinculandoPrs, setVinculandoPrs] = useState(false)
  const [arrastando, setArrastando] = useState<Card | null>(null)
  const [avisoDrag, setAvisoDrag] = useState('')
  /** id → { cor, codigo, nome } — enriquece o selo do projeto no card (se o grant permitir). */
  const [projetoPorId, setProjetoPorId] = useState<Record<string, { cor: string; codigo: string; nome: string }>>({})
  // 6px de tolerância: sem isso todo clique nos botões do card vira arrasto.
  const sensores = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))

  // A régua de quem MOVE — espelho da regra do servidor, só para desabilitar botão.
  // Arraste/destinos são livres (qualquer coluna); campos faltantes viram "!".
  const podeMover = hasMinRole(user?.roles?.[0], 'developer')

  useEffect(() => {
    projetosApi
      .listar({})
      .then((r) => {
        const m: Record<string, { cor: string; codigo: string; nome: string }> = {}
        for (const p of r.data || []) {
          m[p.id] = { cor: corDoProjeto(p), codigo: p.codigo, nome: p.nome }
        }
        setProjetoPorId(m)
      })
      .catch(() => { /* sem grant de Projetos, a cor ainda sai do projeto_id */ })
  }, [])

  const carregar = useCallback(() => {
    kanbanDevApi.listar(verArquivados)
      .then((r) => {
        setAplicadosOcultos(Number(r.aplicados_ocultos) || 0)
        const lista = ((r.tickets || []) as unknown as Card[]).map((c) =>
          // Coluna Em Revisão removida: cards legados aparecem em Dev Finalizado
          // até a primeira movimentação (shim no servidor) ou a migração.
          (c.status as string) === 'em_revisao'
            ? { ...c, status: 'desenvolvimento_finalizado' as DevStatus }
            : c,
        )
        setCards(lista)
      })
      .catch((e) => setErro(e.message))
      .finally(() => setCarregando(false))
  }, [verArquivados])
  useEffect(() => { carregar() }, [carregar])

  const sincronizarGithub = useCallback(async () => {
    if (sincronizando) return
    setSincronizando(true)
    setAvisoDrag('')
    try {
      const res = await kanbanDevApi.sincronizarGithub()
      const data = res?.data
      const created = Number(data?.created) || 0
      const skipped = Number(data?.skipped) || 0
      const scanned = Number(data?.scanned) || 0
      const by = data?.by_repo || {}
      const partesRepo = (['SGC', 'PDV', 'SGI'] as const)
        .map((r) => {
          const b = by[r]
          if (!b) return null
          return `${r}: +${b.created || 0}/${b.scanned || 0}`
        })
        .filter(Boolean)
      const errN = data?.errors?.length || 0
      setAvisoDrag(
        `GitHub: ${created} criadas · ${skipped} já existiam · ${scanned} Issues` +
          (partesRepo.length ? ` (${partesRepo.join(', ')})` : '') +
          (errN ? ` · ${errN} erro${errN > 1 ? 's' : ''}` : ''),
      )
      carregar()
    } catch (err) {
      setAvisoDrag(`Sincronização GitHub falhou: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setSincronizando(false)
    }
  }, [sincronizando, carregar])

  const vincularPrsGithub = useCallback(async () => {
    if (vinculandoPrs) return
    setVinculandoPrs(true)
    setAvisoDrag('')
    try {
      const res = await kanbanDevApi.vincularPrs()
      const data = res?.data
      const linked = Number(data?.linked) || 0
      const skipped = Number(data?.skipped) || 0
      const scanned = Number(data?.scanned) || 0
      const by = data?.by_repo || {}
      const partesRepo = (['SGC', 'PDV', 'SGI'] as const)
        .map((r) => {
          const b = by[r]
          if (!b) return null
          return `${r}: +${b.linked || 0}/${b.scanned || 0}`
        })
        .filter(Boolean)
      const errs = data?.errors || []
      const errN = errs.length
      const errDetalhe = errs
        .slice(0, 3)
        .map((e) => `${e.repo}${e.issue != null ? `#${e.issue}` : ''}: ${e.error}`)
        .join(' · ')
      setAvisoDrag(
        `PRs: ${linked} vinculados · ${skipped} sem match · ${scanned} PRs` +
          (partesRepo.length ? ` (${partesRepo.join(', ')})` : '') +
          (errN ? ` · ${errN} erro${errN > 1 ? 's' : ''}${errDetalhe ? ` — ${errDetalhe}` : ''}` : ''),
      )
      carregar()
    } catch (err) {
      setAvisoDrag(`Vincular PRs falhou: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setVinculandoPrs(false)
    }
  }, [vinculandoPrs, carregar])
  useEffect(() => {
    araraFetchIndicadores().then(setIndicadores).catch(() => {})
    arara.profiles()
      .then((p) => {
        setPessoas(
          ((p.data || []) as Record<string, unknown>[])
            .filter((pr) => hasMinRole(pr.role, 'support'))
            .map((pr) => ({ id: String(pr.id), nome: String(pr.full_name || pr.fullName || pr.name || pr.email || 'Sem nome') }))
            .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
        )
        return p
      })
      .then((p) => setDevs(
        ((p.data || []) as Record<string, unknown>[])
          .filter((pr) => hasMinRole(pr.role, 'developer'))
          .map((pr) => ({
            id: String(pr.id),
            nome: String(pr.full_name || pr.fullName || pr.name || pr.email || 'Dev'),
          })),
      ))
      .catch(() => {})
  }, [user?.id])

  // ── Filtros (pedido de 11/09/2026) ────────────────────────────────────────
  // Filtram os CARDS, não as colunas: o quadro continua inteiro e as contagens
  // do cabeçalho de cada coluna passam a refletir o recorte — é o que diz se o
  // filtro pegou alguma coisa.
  // Combináveis e guardados na URL (onda 6, item 2.4): recarregar ou mandar o
  // link mantém o recorte. Lido do endereço uma vez, na montagem — ler durante
  // a renderização quebraria o export estático.
  const [filtros, setFiltrosEstado] = useState<FiltrosDev>(FILTROS_VAZIOS)
  useEffect(() => {
    if (typeof window !== 'undefined') setFiltrosEstado(filtrosDaUrl(window.location.search))
  }, [])
  const setFiltros = useCallback((f: FiltrosDev) => {
    setFiltrosEstado(f)
    if (typeof window !== 'undefined') {
      const url = window.location.pathname + filtrosNaUrl(window.location.search, f) + window.location.hash
      window.history.replaceState(window.history.state, '', url)
    }
  }, [])

  // Produto SGC/PDV/SGI: default os 3; nenhum → só cards sem categoria (NONE).
  const [produtosSelecionados, setProdutosSelecionadosEstado] = useState<DevProdutoAtribuivel[]>(DEV_PRODUTOS_PADRAO)
  useEffect(() => {
    if (typeof window === 'undefined') return
    const daUrl = produtosDaUrl(window.location.search)
    if (daUrl) setProdutosSelecionadosEstado(daUrl)
  }, [])
  const setProdutosSelecionados = useCallback((sel: DevProdutoAtribuivel[]) => {
    setProdutosSelecionadosEstado(sel)
    if (typeof window !== 'undefined') {
      const url = window.location.pathname + produtosNaUrl(window.location.search, sel) + window.location.hash
      window.history.replaceState(window.history.state, '', url)
    }
  }, [])
  const alternarProduto = useCallback((p: DevProdutoAtribuivel) => {
    setProdutosSelecionados(
      produtosSelecionados.includes(p)
        ? produtosSelecionados.filter((x) => x !== p)
        : [...produtosSelecionados, p],
    )
  }, [produtosSelecionados, setProdutosSelecionados])

  const visiveis = useMemo(
    () => aplicarFiltros(cards, filtros).filter((c) => cardPassaFiltroProduto(c, produtosSelecionados)),
    [cards, filtros, produtosSelecionados],
  )
  const filtrando = contarAtivos(filtros) > 0

  // Backlog lazy: só as primeiras N; "+" revela mais. Volta ao início se o
  // recorte (filtro/produto) muda — senão o limite antigo escondia demais.
  const [backlogLimite, setBacklogLimite] = useState(BACKLOG_PAGINA)
  useEffect(() => { setBacklogLimite(BACKLOG_PAGINA) }, [filtros, produtosSelecionados])

  // ── Ordenação (onda 7, item 2.5) ──────────────────────────────────────────
  // Vale DENTRO de cada coluna e vive na URL como os filtros. "Manual" é a
  // ordem que a equipe montou arrastando (`position`); o resto é lente.
  const [ordenacao, setOrdenacaoEstado] = useState<OrdenacaoDev>(ORDENACAO_PADRAO)
  useEffect(() => {
    if (typeof window !== 'undefined') setOrdenacaoEstado(ordenacaoDaUrl(window.location.search))
  }, [])
  const setOrdenacao = useCallback((o: OrdenacaoDev) => {
    setOrdenacaoEstado(o)
    if (typeof window !== 'undefined') {
      const url = window.location.pathname + ordenacaoNaUrl(window.location.search, o) + window.location.hash
      window.history.replaceState(window.history.state, '', url)
    }
  }, [])
  // Time do responsável: o card não tem time; é o da pessoa (TeamMember).
  const [timePorPessoa, setTimePorPessoa] = useState<Map<string, string>>(new Map())
  const [temTimes, setTemTimes] = useState(false)
  useEffect(() => {
    kanbanDevApi.membrosDosTimes()
      .then((r) => {
        setTimePorPessoa(new Map((r.data || []).map((m) => [m.profile_id, m.team_name])))
        setTemTimes((r.times || 0) > 0)
      })
      .catch(() => {})
  }, [])
  const ctxOrdenacao = useMemo(() => ({ timePorPessoa }), [timePorPessoa])
  const manual = ordenacao.por === 'manual'

  const empresasDosCards = useMemo(
    () => Array.from(new Set(cards.map((c) => String(c.company_name || '').trim()).filter(Boolean)))
      .sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [cards],
  )
  // Responsável que aparece em card mas não está na lista de pessoas (saiu da
  // equipe, papel mudou) continua filtrável.
  const pessoasFiltro = useMemo(() => {
    const vistos = new Map(pessoas.map((p) => [p.id, p]))
    for (const c of cards) {
      const a = c.assignee
      if (a?.id && !vistos.has(a.id)) vistos.set(a.id, { id: a.id, nome: String(a.full_name || 'Sem nome') })
    }
    return Array.from(vistos.values()).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
  }, [pessoas, cards])

  const descartados = useMemo(() => cards.filter((c) => c.status === 'descartado'), [cards])

  // ── Drag-and-drop ──
  // Soltar numa coluna move na hora (soft). Campos faltantes viram "!" no card.
  const executarMover = useCallback(async (card: Card, para: DevStatus) => {
    if (card.status === para) return
    // Cortesia: um em desenvolvimento por pessoa — o servidor também recusa.
    if (para === 'em_desenvolvimento') {
      const ocupado = cardAtivoDaPessoa(cards, card.assignee?.id, card.id)
      if (ocupado) {
        setAvisoDrag(
          `${ocupado.assignee?.full_name || 'Essa pessoa'} já tem o card ${numeroDev(ocupado.ticket_number, ocupado.dev_ticket_number ?? ocupado.devTicketNumber)} em desenvolvimento. Pause ou finalize esse antes de começar outro.`,
        )
        return
      }
    }
    const anterior = card.status
    setCards((prev) => prev.map((c) => (c.id === card.id ? { ...c, status: para } : c)))
    if (detalhe?.id === card.id) setDetalhe((d) => (d ? { ...d, status: para } : d))
    try {
      await kanbanDevApi.mover(card.id, para)
      carregar()
    } catch (err) {
      setCards((prev) => prev.map((c) => (c.id === card.id ? { ...c, status: anterior } : c)))
      if (detalhe?.id === card.id) setDetalhe((d) => (d ? { ...d, status: anterior } : d))
      setAvisoDrag(err instanceof Error ? err.message : String(err))
    }
  }, [cards, carregar, detalhe?.id])

  const aoComecarArrasto = useCallback((e: DragStartEvent) => {
    setAvisoDrag('')
    setArrastando(cards.find((c) => c.id === String(e.active.id)) || null)
  }, [cards])

  /** Backlog: manda o card ao fim do bloco da sua prioridade e grava `position`. */
  const chutarProFundo = useCallback((card: Card) => {
    if (!podeMover || card.status !== 'no_status') return
    const daColuna = cards.filter((c) => c.status === 'no_status')
    const ordem = ordenarPorUrgencia(daColuna, ctxOrdenacao)
    const novaLista = chutarProFundoPorPrioridade(ordem, card.id)
    if (novaLista === ordem) {
      setAvisoDrag('Já está no fundo da fila dessa prioridade.')
      return
    }
    const nova = novaLista.map((c) => c.id)
    const posicao = new Map(nova.map((id, i) => [id, i]))
    setCards((prev) => prev.map((c) => (posicao.has(c.id) ? { ...c, position: posicao.get(c.id)! } : c)))
    setAvisoDrag(`Chutado pro fundo da fila (${getPriorityLabel(card.priority || 'medium')}).`)
    kanbanDevApi.reordenar(nova).catch((err) => {
      setAvisoDrag(`Não foi possível gravar a nova ordem: ${err instanceof Error ? err.message : String(err)}`)
      carregar()
    })
  }, [cards, podeMover, ctxOrdenacao, carregar])

  const atribuirProduto = useCallback(async (card: Card, produto: DevProdutoAtribuivel) => {
    if (!podeMover) return
    if (produtoDoCard(card) === produto) return
    const anterior = { product: card.product, github_repo: card.github_repo }
    const patchLocal = isDevProdutoGithub(produto)
      ? { product: produto, github_repo: produto }
      : { product: produto }
    setCards((prev) => prev.map((c) => (c.id === card.id ? { ...c, ...patchLocal } : c)))
    if (detalhe?.id === card.id) {
      setDetalhe((d) => (d ? { ...d, ...patchLocal } : d))
    }
    try {
      await kanbanDevApi.definirProduto(card.id, produto)
      setAvisoDrag(`Produto ${produto} atribuído a ${numeroDev(card.ticket_number, card.dev_ticket_number ?? card.devTicketNumber)}.`)
    } catch (err) {
      setCards((prev) => prev.map((c) => (
        c.id === card.id ? { ...c, product: anterior.product, github_repo: anterior.github_repo } : c
      )))
      if (detalhe?.id === card.id) {
        setDetalhe((d) => (d ? { ...d, product: anterior.product, github_repo: anterior.github_repo } : d))
      }
      setAvisoDrag(err instanceof Error ? err.message : String(err))
    }
  }, [podeMover, detalhe?.id])

  const aoSoltar = useCallback((e: DragEndEvent) => {
    // Sempre pelo id do evento — `arrastando` em state pode estar stale se o
    // drop vier antes do re-render do dragStart (ASAP ia parar no card anterior).
    setArrastando(null)
    const card = cards.find((c) => c.id === String(e.active.id)) || null
    if (!card || !e.over) return
    const overId = String(e.over.id)
    const produtoDrop = produtoDoDroppableId(overId)
    if (produtoDrop) {
      void atribuirProduto(card, produtoDrop)
      return
    }
    // Soltou sobre OUTRO CARD: da mesma coluna é reordenação manual; de outra
    // coluna vale como soltar na coluna dele.
    let col = DEV_COLUNAS.find((c) => c.id === overId)
    if (!col && overId.startsWith('card:')) {
      const alvo = cards.find((c) => c.id === overId.slice(5))
      if (!alvo || alvo.id === card.id) return
      const colAlvo = DEV_COLUNAS.find((c) => c.statuses.includes(alvo.status))
      if (colAlvo && colAlvo.statuses.includes(card.status)) {
        if (!manual) {
          setAvisoDrag(`Ordenado por ${opcaoDe(ordenacao.por).label.toLowerCase()} — volte para "Manual" para reordenar arrastando.`)
          return
        }
        // Sequência inteira da coluna (sem filtro) na ordem manual atual; o
        // arrastado toma o lugar do alvo e as posições são regravadas 0..n.
        const daColuna = ordenarCards(cards.filter((c) => colAlvo.statuses.includes(c.status)), ORDENACAO_PADRAO)
        const nova = moverNaOrdem(daColuna.map((c) => c.id), card.id, alvo.id)
        const posicao = new Map(nova.map((id, i) => [id, i]))
        setCards((prev) => prev.map((c) => (posicao.has(c.id) ? { ...c, position: posicao.get(c.id)! } : c)))
        kanbanDevApi.reordenar(nova).catch((err) => {
          setAvisoDrag(`Não foi possível gravar a nova ordem: ${err instanceof Error ? err.message : String(err)}`)
          carregar()
        })
        return
      }
      col = colAlvo
    }
    if (!col || col.statuses.includes(card.status)) return
    const alvo = col.statuses[0]
    if (!alvo) return
    void executarMover(card, alvo)
  }, [cards, manual, ordenacao.por, carregar, executarMover, atribuirProduto])

  if (carregando) return <div className="p-6 text-sm text-muted-foreground">Carregando Kanban Dev…</div>
  if (erro) return <div className="m-6 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm">{erro}</div>

  return (
    <div className="flex flex-col overflow-hidden pt-14 lg:pt-0" style={{ height: '100dvh' }}>
      <main className="flex flex-1 min-h-0 flex-col overflow-hidden px-4">
        <DndContext sensors={sensores} onDragStart={aoComecarArrasto} onDragEnd={aoSoltar}>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 py-5">
          <div>
            <h1 className="text-2xl font-bold text-foreground">Kanban Dev</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {cards.length - descartados.length} demandas · {descartados.length} descartadas
              {indicadores && (
                <>
                  {' '}· {indicadores.origem.internas} internas
                  {indicadores.retrabalho_voltas > 0 && <> · {indicadores.retrabalho_voltas} retrabalho{indicadores.retrabalho_voltas > 1 ? 's' : ''}</>}
                  {' '}· <span title="O histórico por etapa existe desde a virada do quadro — antes disso não havia registro para medir.">
                    dados desde {new Date(indicadores.desde + 'T12:00:00').toLocaleDateString('pt-BR')}
                  </span>
                </>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5" title="Filtro por produto. Solte um card aqui para (re)categorizar.">
              {DEV_PRODUTOS.map((p) => (
                <BotaoProdutoFiltro
                  key={p}
                  produto={p}
                  selecionado={produtosSelecionados.includes(p)}
                  onToggle={() => alternarProduto(p)}
                  aceitaDrop={podeMover}
                />
              ))}
            </div>
            <button
              onClick={() => setVerDescartados((v) => !v)}
              className="rounded-md border px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted"
            >
              {verDescartados ? 'Ocultar descartados' : `Descartados (${descartados.length})`}
            </button>
            {(verArquivados || aplicadosOcultos > 0) && (
              <button
                onClick={() => setVerArquivados((v) => !v)}
                title="Cards aplicados no cliente há mais de uma semana"
                className="rounded-md border px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted"
              >
                {verArquivados ? 'Ocultar arquivados' : `Arquivados (${aplicadosOcultos})`}
              </button>
            )}
            {podeMover && (
              <>
                <button
                  onClick={() => void sincronizarGithub()}
                  disabled={sincronizando || vinculandoPrs}
                  title="Puxa Issues abertas de SGC/PDV/SGI e cria demandas internas faltantes"
                  className="rounded-md border px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted disabled:opacity-60"
                >
                  {sincronizando ? 'Sincronizando…' : 'Sincronização'}
                </button>
                <button
                  onClick={() => void vincularPrsGithub()}
                  disabled={vinculandoPrs || sincronizando}
                  title="Associa PRs abertos/merged aos cards sem link (via Issue ou DEV-#####)"
                  className="rounded-md border px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted disabled:opacity-60"
                >
                  {vinculandoPrs ? 'Vinculando PRs…' : 'Vincular PRs'}
                </button>
                <button
                  onClick={() => setCriando(true)}
                  className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90"
                >
                  Nova demanda
                </button>
              </>
            )}
          </div>
        </div>

        {/* Filtros. Ficam acima do quadro e não dentro dele: recorte é decisão
            de quem olha, e some da vista assim que o quadro rola. */}
        <DevFilterBar
          filtros={filtros}
          onChange={setFiltros}
          empresas={empresasDosCards}
          pessoas={pessoasFiltro}
          total={cards.length}
          visiveis={visiveis.length}
        />
        <div className="mb-3 shrink-0">
          <DevSortBar ordenacao={ordenacao} onChange={setOrdenacao} temTimes={temTimes} />
        </div>

        {avisoDrag && (
          <div className="mb-2 shrink-0 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
            {avisoDrag}
          </div>
        )}
        <div className="flex flex-1 min-h-0 gap-3 overflow-hidden pb-4">
          <div className="flex-1 min-h-0 min-w-0 overflow-x-auto overflow-y-hidden">
            <div className="flex h-full gap-3">
              {DEV_COLUNAS.map((col) => {
                const daColuna = visiveis.filter((c) => col.statuses.includes(c.status))
                // Backlog: fila por prioridade, urgência dentro dela — independente
                // da lente global. Lazy: só as primeiras BACKLOG_PAGINA (+ sob demanda).
                const doGrupo = col.id === 'no_status'
                  ? ordenarPorUrgencia(daColuna, ctxOrdenacao)
                  : ordenarCards(daColuna, ordenacao, ctxOrdenacao)
                const ehBacklog = col.id === 'no_status'
                const mostrados = ehBacklog ? doGrupo.slice(0, backlogLimite) : doGrupo
                const ocultos = ehBacklog ? Math.max(0, doGrupo.length - mostrados.length) : 0
                return (
                  <ColunaDrop key={col.id} colId={col.id}>
                    <div className="flex items-center justify-between px-3 py-2.5">
                      <span className="text-sm font-semibold text-foreground">{col.titulo}</span>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{doGrupo.length}</span>
                    </div>
                    <div className="flex-1 space-y-2 overflow-y-auto px-2 pb-2">
                      {mostrados.map((c) => (
                        <CartaoArrastavel key={c.id} card={c} habilitado={podeMover} alvoDeOrdem={manual && podeMover}>
                          <CardDev card={c} podeMover={podeMover} onAbrir={setDetalhe}
                            projeto={c.projeto_id ? (projetoPorId[c.projeto_id] || null) : null}
                            onMover={(para) => { void executarMover(c, para) }}
                            onReestimar={podeMover ? setReestimando : undefined}
                            onChutarFundo={ehBacklog && podeMover ? () => chutarProFundo(c) : undefined} />
                        </CartaoArrastavel>
                      ))}
                      {ocultos > 0 && (
                        <button
                          type="button"
                          onClick={() => setBacklogLimite((n) => n + BACKLOG_PAGINA)}
                          className="w-full rounded-md border border-dashed border-muted-foreground/40 px-2 py-2 text-xs font-medium text-muted-foreground hover:border-primary/50 hover:bg-muted/40 hover:text-foreground"
                          title={`Mostrar mais ${Math.min(BACKLOG_PAGINA, ocultos)} de ${ocultos} ocultos`}
                        >
                          + {ocultos} restantes
                        </button>
                      )}
                    </div>
                  </ColunaDrop>
                )
              })}
              <DragOverlay>
                {arrastando && (
                  <div className="w-[260px] rotate-2 opacity-90">
                    <CardDev
                      card={arrastando}
                      podeMover={false}
                      onMover={() => {}}
                      projeto={arrastando.projeto_id ? (projetoPorId[arrastando.projeto_id] || null) : null}
                    />
                  </div>
                )}
              </DragOverlay>
              {verDescartados && (
                <div className="flex h-full w-[280px] shrink-0 flex-col rounded-lg bg-muted/20 opacity-75">
                  <div className="px-3 py-2.5 text-sm font-semibold text-muted-foreground">Descartados</div>
                  <div className="flex-1 space-y-2 overflow-y-auto px-2 pb-2">
                    {descartados.map((c) => (
                      <CardDev
                        key={c.id}
                        card={c}
                        podeMover={false}
                        onAbrir={setDetalhe}
                        onMover={() => {}}
                        projeto={c.projeto_id ? (projetoPorId[c.projeto_id] || null) : null}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
        </DndContext>
      </main>

      {reestimando && (
        <DialogoReestimar card={reestimando}
          onFechar={() => setReestimando(null)}
          onFeito={() => { setReestimando(null); setDetalhe(null); carregar() }} />
      )}
      {detalhe && (
        <PainelDetalhe card={detalhe} devs={devs} onFechar={() => setDetalhe(null)}
          onAtualizado={carregar}
          onReestimar={podeMover ? () => { setReestimando(detalhe); setDetalhe(null) } : undefined} />
      )}
      {criando && (
        <DialogoCriar onFechar={() => setCriando(false)}
          onFeito={() => { setCriando(false); carregar() }} />
      )}
    </div>
  )
}

// ── Prazo do card (onda 5) ────────────────────────────────────────────────────
/**
 * `YYYY-MM-DD` → `DD/MM/AAAA` pelo próprio texto. `new Date('2026-09-20')` é
 * meia-noite em UTC, e no Brasil a data aparecia como o dia ANTERIOR.
 */
function dataCurta(valor: string): string {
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
function PrazoSelo({ card, vazio }: { card: Card; vazio?: string }) {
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

function CardDev({ card, podeMover, onMover, onAbrir, onReestimar, onChutarFundo, projeto }: {
  card: Card; podeMover: boolean
  onMover: (para: DevStatus) => void; onAbrir?: (c: Card) => void
  onReestimar?: (c: Card) => void
  /** Só no Backlog: manda o card ao fim da fila da sua prioridade. */
  onChutarFundo?: () => void
  /** Projeto pendurado — cor pastel para achar o card no quadro. */
  projeto?: { cor: string; codigo: string; nome: string } | null
}) {
  const marcador = DEV_MARCADOR[card.status]
  // Destinos livres: qualquer coluna do quadro + descartado.
  const listaDestinos: DevStatus[] = [
    ...DEV_COLUNAS.flatMap((c) => c.statuses).filter((s) => s !== card.status),
    ...(card.status !== 'descartado' ? (['descartado'] as DevStatus[]) : []),
  ]
  const urgente = prazoDoCard(card).urgente
  const reestimavel = !!onReestimar && podeReestimar(card)
  const pendencias = pendenciasDoCard(card)
  const avisoPendencias = pendencias.map((p) => p.label).join('\n')
  const numeroOrigem = String(card.origem_ticket_number || card.origem_numero || '').trim()
  const corProjeto = card.projeto_id
    ? (projeto?.cor
      || (card.projeto_cor && /^#[0-9A-Fa-f]{6}$/.test(card.projeto_cor) ? card.projeto_cor : null)
      || corDoProjetoId(card.projeto_id))
    : null
  const codigoProjeto = projeto?.codigo || card.projeto_codigo || ''
  const nomeProjeto = projeto?.nome || card.projeto_nome || ''
  return (
    <div
      onClick={onAbrir ? () => onAbrir(card) : undefined}
      style={corProjeto && !urgente ? { backgroundColor: hexComAlpha(corProjeto, 0.08) } : undefined}
      className={`relative rounded-md border border-l-4 bg-background p-3 shadow-sm ${onAbrir ? 'cursor-pointer hover:border-primary/50' : ''} ${getPriorityBorder(card.priority || 'medium')} ${urgente ? 'ring-2 ring-red-500/50 bg-red-500/[0.06]' : ''}`}>
      {corProjeto && (
        <span
          aria-hidden
          className="absolute inset-x-0 top-0 h-1 rounded-t-[5px]"
          style={{ backgroundColor: corProjeto }}
          title={nomeProjeto || codigoProjeto || 'Projeto'}
        />
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5">
          <span className="font-mono text-xs font-semibold text-muted-foreground">{numeroDev(card.ticket_number, card.dev_ticket_number ?? card.devTicketNumber)}</span>
          {numeroOrigem ? (
            <>
              <span className="text-muted-foreground/50" aria-hidden>·</span>
              {card.origem_ticket_id ? (
                <a
                  href={`/admin/tickets/view/?id=${encodeURIComponent(card.origem_ticket_id)}`}
                  onClick={(e) => e.stopPropagation()}
                  onPointerDown={(e) => e.stopPropagation()}
                  className="font-mono text-xs font-semibold text-muted-foreground hover:text-primary hover:underline"
                  title={`Chamado de origem ${numeroOrigem}`}
                >
                  {numeroOrigem}
                </a>
              ) : (
                <span className="font-mono text-xs font-semibold text-muted-foreground" title={`Chamado de origem ${numeroOrigem}`}>{numeroOrigem}</span>
              )}
            </>
          ) : null}
          {pendencias.length > 0 && (
            <button
              type="button"
              title={avisoPendencias}
              aria-label={`Faltam informações: ${pendencias.map((p) => p.label).join(', ')}`}
              onClick={(e) => { e.stopPropagation(); onAbrir?.(card) }}
              onPointerDown={(e) => e.stopPropagation()}
              className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-amber-500 text-[11px] font-bold leading-none text-white shadow-sm hover:bg-amber-600"
            >
              !
            </button>
          )}
        </span>
        {/* Um card pode ser bug E melhoria: mostra todos, não só o principal. */}
        <span className="flex flex-wrap justify-end gap-1">
          {tiposDoCard(card).map((t) => (
            <span key={t} className="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase text-muted-foreground">{t}</span>
          ))}
        </span>
      </div>
      <p className="mt-1 text-sm font-medium leading-snug text-foreground">{card.title}</p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
        {marcador && <span className={`rounded px-1.5 py-0.5 font-medium ${marcador.classe}`}>{marcador.texto}</span>}
        {corProjeto && (
          <span
            className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:text-slate-900"
            style={{ backgroundColor: corProjeto }}
            title={nomeProjeto ? `Projeto ${codigoProjeto}: ${nomeProjeto}` : (codigoProjeto || 'Projeto')}
          >
            {codigoProjeto || 'proj'}
          </span>
        )}
        {card.migrado && <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-600 dark:text-amber-400">migrado</span>}
        {card.origem_ticket_id
          ? (numeroOrigem ? null : <span>de chamado</span>)
          : <span className="rounded bg-muted px-1.5 py-0.5">interna</span>}
        {card.github_issue_url && (
          <a href={card.github_issue_url} target="_blank" rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="rounded bg-muted px-1.5 py-0.5 font-medium text-primary hover:underline"
            title={card.github_repo ? `Issue em ${card.github_repo}` : 'Issue no GitHub'}>
            {card.github_repo || 'Issue'}{card.github_issue_number != null ? `#${card.github_issue_number}` : ''} ↗
          </a>
        )}
        {card.github_sync_status === 'error' && !card.github_issue_url && (
          <span className="rounded bg-sem-error/15 px-1.5 py-0.5 text-sem-error-fg" title={card.github_sync_error || ''}>
            GitHub falhou
          </span>
        )}
        {card.pull_request_url && (
          <a href={card.pull_request_url} target="_blank" rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="rounded bg-muted px-1.5 py-0.5 font-medium text-primary hover:underline">
            PR ↗
          </a>
        )}
        {card.version && <span>v{card.version}</span>}
        <PrazoSelo card={card} />
        {card.assignee?.full_name && <span className="truncate">· {card.assignee.full_name}</span>}
      </div>
      {card.status === 'pausado' && card.motivo_pausa && (
        <p className="mt-2 rounded bg-amber-500/10 px-2 py-1 text-[11px] leading-snug text-amber-700 dark:text-amber-400">
          Pausado: {card.motivo_pausa}
        </p>
      )}
      {(podeMover && listaDestinos.length > 0) || reestimavel || onChutarFundo ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {reestimavel && (
            <button type="button" onClick={(e) => { e.stopPropagation(); onReestimar?.(card) }}
              className="rounded border border-sem-error/40 px-1.5 py-0.5 text-[11px] font-medium text-sem-error-fg hover:bg-sem-error/15">
              Reestimar
            </button>
          )}
          {onChutarFundo && (
            <button
              type="button"
              title="Manda este card para o fim da fila da sua prioridade"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); onChutarFundo() }}
              className="rounded border px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted"
            >
              Chutar pro Fundo da Fila
            </button>
          )}
          {/* Menu, não uma fileira de botões: com nove destinos à mostra, o
              clique de quem só queria abrir o card mandava o card para longe.
              O pointerdown não pode virar arraste, e o clique no item (que
              sobe pelo portal até o cartão) não pode abrir o detalhe. */}
          {podeMover && listaDestinos.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  className="rounded border px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted">
                  Mover para ▾
                </button>
              </DropdownMenuTrigger>
              {/* O conteúdo mora num portal, mas o evento React sobe até o
                  cartão: sem barrar o pointerdown aqui, apertar num item e
                  deslizar mais de 6px pela lista arrastava o card embaixo. */}
              <DropdownMenuContent align="start"
                onPointerDown={(e: ReactPointerEvent) => e.stopPropagation()}
                onClick={(e: ReactMouseEvent) => e.stopPropagation()}>
                {listaDestinos.map((d) => (
                  <DropdownMenuItem key={d} onSelect={() => onMover(d)} className="text-xs">
                    {DEV_LABELS[d]}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      ) : null}
    </div>
  )
}

// ── Reestimar prazo atrasado (não-ASAP) ──────────────────────────────────────
function DialogoReestimar({ card, onFechar, onFeito }: {
  card: Card; onFechar: () => void; onFeito: () => void
}) {
  const [esforco, setEsforco] = useState<EsforcoReestimar | ''>('')
  const [motivo, setMotivo] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const previsaoPreview = esforco ? previsaoDeEsforco(esforco) : null
  const pronto = !!esforco && motivo.trim().length >= 5

  const confirmar = async () => {
    if (!esforco) return
    setErro('')
    setSalvando(true)
    try {
      await kanbanDevApi.reestimar(card.id, {
        esforco_entrega: esforco,
        motivo: motivo.trim(),
      })
      onFeito()
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onFechar}>
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-lg border bg-background p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-base font-semibold text-foreground">
          Reestimar {numeroDev(card.ticket_number, card.dev_ticket_number ?? card.devTicketNumber)}
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Previsão atual atrasada
          {card.previsao_entrega ? ` (${dataCurta(card.previsao_entrega)})` : ''}.
          Informe o motivo e escolha um novo prazo.
        </p>

        <div className="mt-4">
          <label className="text-sm font-medium text-foreground">Novo prazo *</label>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Sprint = 2 semanas (terça → sexta meio-dia).
          </p>
          <div className="mt-2 space-y-1.5">
            {ESFORCO_REESTIMAR_OPCOES.map((op) => (
              <label key={op.value} className={`flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-sm ${esforco === op.value ? 'border-primary bg-primary/5' : 'hover:bg-muted/50'}`}>
                <input
                  type="radio"
                  name="esforco-reestimar"
                  className="mt-0.5"
                  checked={esforco === op.value}
                  onChange={() => setEsforco(op.value)}
                />
                <span>
                  <span className="font-medium text-foreground">{op.label}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{op.ajuda}</span>
                </span>
              </label>
            ))}
          </div>
          {previsaoPreview && (
            <p className="mt-2 text-xs text-muted-foreground">
              Nova entrega até <strong className="text-foreground">{dataCurta(previsaoPreview)}</strong> às 12:00.
            </p>
          )}
        </div>

        <div className="mt-4">
          <label className="text-sm font-medium text-foreground">Motivo do atraso *</label>
          <textarea
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            rows={3}
            placeholder="O que atrasou e por quê (mín. 5 caracteres)"
            className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
          />
        </div>

        {erro && <p className="mt-3 text-sm text-destructive">{erro}</p>}

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onFechar} className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted">
            Cancelar
          </button>
          <button type="button" onClick={confirmar} disabled={!pronto || salvando}
            className="rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground disabled:opacity-50">
            {salvando ? 'Salvando…' : 'Reestimar'}
          </button>
        </div>
      </div>
    </div>
  )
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

function DialogoCriar({ onFechar, onFeito }: { onFechar: () => void; onFeito: () => void }) {
  const [titulo, setTitulo] = useState('')
  // Seleção MÚLTIPLA (18/09/2026): a mesma tela costuma render melhoria e bug
  // juntos, e separar em dois cards espalha a conversa.
  const [tipos, setTipos] = useState<('desenvolvimento' | 'bug' | 'melhoria')[]>(['melhoria'])
  const [descricao, setDescricao] = useState('')
  const [prioridade, setPrioridade] = useState('medium')
  const [empresaId, setEmpresaId] = useState('')
  const [arquivos, setArquivos] = useState<File[]>([])
  const [recusados, setRecusados] = useState<string[]>([])
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  // Criado, mas com arquivo que não subiu: o card já existe, então o botão vira
  // "Fechar" em vez de deixar criar de novo (item 2.1).
  const [criado, setCriado] = useState(false)

  // Só o cadastro real: as "empresas" nascidas do texto livre de chamados antigos
  // são a origem da duplicação e não podem ser oferecidas para escolha.
  const { cadastradas, loading: carregandoEmpresas } = useCompanies()
  const empresas = [...cadastradas].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))

  const escolherArquivos = (lista: FileList | null) => {
    const aceitos: File[] = []
    const fora: string[] = []
    for (const f of Array.from(lista || [])) {
      const motivo = motivoRecusaAnexo(f)
      if (motivo) fora.push(`${f.name}: ${motivo}`)
      else aceitos.push(f)
    }
    setArquivos((atual) => [...atual, ...aceitos])
    setRecusados(fora)
  }

  const confirmar = async () => {
    setErro(''); setSalvando(true)
    try {
      const r = await kanbanDevApi.criar({
        title: titulo.trim(),
        tipos,
        description: descricao.trim() || undefined,
        priority: prioridade,
        company_id: empresaId || undefined,
      })
      const cardId = String((r.data as { id?: unknown })?.id || '')
      // Arquivos sobem DEPOIS de o card existir: anexo precisa do id. Se um
      // falhar, a demanda já está criada — avisa qual arquivo, não desfaz.
      const falhas: string[] = []
      if (cardId) {
        for (const f of arquivos) {
          try {
            await anexarAoChamado(cardId, f)
          } catch (e) {
            falhas.push(`${f.name}: ${e instanceof Error ? e.message : String(e)}`)
          }
        }
      }
      if (falhas.length) {
        setCriado(true)
        setErro(`Demanda criada, mas ${falhas.length === 1 ? 'um arquivo não subiu' : `${falhas.length} arquivos não subiram`} — ${falhas.join('; ')}. Anexe de novo pelo painel do card.`)
        return
      }
      onFeito()
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onFechar}>
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-lg border bg-background p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-base font-semibold text-foreground">Nova demanda</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Nasce no Dev, sem chamado de origem. Demanda que veio de um cliente pelo
          Suporte deve ser escalada de lá — assim o chamado acompanha o card.
        </p>

        <label className="mt-4 block text-sm font-medium text-foreground">Título *</label>
        <input value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="O que precisa ser feito"
          className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm" />

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {(['desenvolvimento', 'bug', 'melhoria'] as const).map((t) => {
            const marcado = tipos.includes(t)
            return (
              <button key={t} type="button" aria-pressed={marcado}
                onClick={() => setTipos(marcado ? tipos.filter((x) => x !== t) : [...tipos, t])}
                className={`rounded-md border px-3 py-1.5 text-sm capitalize ${marcado ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground'}`}>
                {t}
              </button>
            )
          })}
          <span className="text-xs text-muted-foreground">pode marcar mais de um</span>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="text-sm font-medium text-foreground">
              Empresa <span className="font-normal text-muted-foreground">(opcional)</span>
            </label>
            <select value={empresaId} onChange={(e) => setEmpresaId(e.target.value)} disabled={carregandoEmpresas}
              className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-50">
              <option value="">{carregandoEmpresas ? 'Carregando…' : 'Sem empresa (interna)'}</option>
              {empresas.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-sm font-medium text-foreground">Prioridade</label>
            <select value={prioridade} onChange={(e) => setPrioridade(e.target.value)}
              className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm">
              {PRIORITY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
        </div>

        <label className="mt-3 block text-sm font-medium text-foreground">Descrição</label>
        <textarea value={descricao} onChange={(e) => setDescricao(e.target.value)} rows={3}
          placeholder="Obrigatória para sair do Backlog"
          className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm" />

        <div className="mt-3">
          <label className="text-sm font-medium text-foreground">
            Arquivos <span className="font-normal text-muted-foreground">(opcional)</span>
          </label>
          <input type="file" multiple accept={ANEXO_ACCEPT}
            onChange={(e) => { escolherArquivos(e.target.files); e.target.value = '' }}
            className="mt-1 block w-full text-sm text-muted-foreground" />
          <p className="mt-1 text-xs text-muted-foreground">
            Prints, documentos, planilhas, scripts ou vídeo curto — até {ANEXO_MAX_MB} MB cada.
          </p>
          {arquivos.length > 0 && (
            <ul className="mt-2 space-y-1">
              {arquivos.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-2 rounded-md bg-muted/50 px-2 py-1 text-xs">
                  <span className="truncate">{f.name}</span>
                  <button type="button" onClick={() => setArquivos((a) => a.filter((_, k) => k !== i))}
                    className="shrink-0 text-muted-foreground hover:text-foreground" aria-label={`Tirar ${f.name}`}>✕</button>
                </li>
              ))}
            </ul>
          )}
          {recusados.length > 0 && (
            <p className="mt-2 text-xs text-destructive">Não entram: {recusados.join('; ')}</p>
          )}
        </div>

        {erro && <p className="mt-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{erro}</p>}
        <div className="mt-5 flex justify-end gap-2">
          {!criado && <button onClick={onFechar} className="rounded-md border px-3 py-1.5 text-sm">Cancelar</button>}
          <button onClick={criado ? onFeito : confirmar} disabled={!criado && (!titulo.trim() || tipos.length === 0 || salvando)}
            className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50">
            {criado ? 'Fechar' : salvando ? (arquivos.length ? 'Criando e enviando…' : 'Criando…') : 'Criar'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Auxiliares do drag-and-drop ──────────────────────────────────────────────
function BotaoProdutoFiltro({
  produto,
  selecionado,
  onToggle,
  aceitaDrop,
}: {
  produto: DevProdutoAtribuivel
  selecionado: boolean
  onToggle: () => void
  aceitaDrop: boolean
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: droppableProdutoId(produto),
    disabled: !aceitaDrop,
  })
  const cor = DEV_PRODUTO_COR[produto]
  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={onToggle}
      title={
        aceitaDrop
          ? `${produto}: filtrar. Arraste um card para (re)categorizar.`
          : `${produto}: filtrar`
      }
      className={`rounded-md border px-3 py-1.5 text-sm font-semibold transition-colors ${
        selecionado ? cor.selecionado : cor.desmarcado
      } ${isOver && aceitaDrop ? cor.dropAtivo : ''}`}
    >
      {produto}
    </button>
  )
}

function ColunaDrop({ colId, children }: { colId: string; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: colId })
  return (
    <div ref={setNodeRef}
      className={`flex h-full w-[280px] shrink-0 flex-col rounded-lg transition-colors ${isOver ? 'bg-primary/10 ring-1 ring-primary/40' : 'bg-muted/40'}`}>
      {children}
    </div>
  )
}

function CartaoArrastavel({ card, habilitado, alvoDeOrdem, children }: {
  card: Card; habilitado: boolean
  /** Em ordem Manual o card também é ALVO: soltar outro card sobre ele reordena. */
  alvoDeOrdem: boolean
  children: React.ReactNode
}) {
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({
    id: card.id, disabled: !habilitado,
  })
  const { setNodeRef: setAlvoRef, isOver } = useDroppable({ id: `card:${card.id}`, disabled: !alvoDeOrdem })
  return (
    <div ref={setAlvoRef} className={isOver && alvoDeOrdem ? 'rounded-lg ring-2 ring-primary/50' : undefined}>
      <div ref={setNodeRef} {...attributes} {...listeners}
        className={isDragging ? 'opacity-40' : habilitado ? 'cursor-grab active:cursor-grabbing' : undefined}>
        {children}
      </div>
    </div>
  )
}

// ── Detalhe do card ──────────────────────────────────────────────────────────
// Painel do PRÓPRIO quadro, de propósito: a tela de detalhe do Suporte oferece
// as ações daquele quadro (Em Atendimento, Resolvido…), que corromperiam o
// estado de um card Dev. Aqui é leitura + o link para o chamado de origem.
function PainelDetalhe({ card: cardProp, devs, onFechar, onAtualizado, onReestimar }: {
  card: Card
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
  const completar = async (extras: Parameters<typeof kanbanDevApi.mover>[2], patchLocal: Partial<Card>) => {
    setErroPend('')
    setSalvandoPend(Object.keys(extras || {})[0] || 'ok')
    try {
      const r = await kanbanDevApi.mover(card.id, card.status, extras)
      const data = (r.data || {}) as Partial<Card>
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
