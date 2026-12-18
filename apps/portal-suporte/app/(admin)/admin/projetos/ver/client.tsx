'use client'

// =============================================================================
// Projeto — a visão geral.
//
// Rota por parâmetro (`/admin/projetos/ver?id=…`) e não por segmento dinâmico:
// o portal é exportado estático (`output: 'export'`), e `[id]` exigiria conhecer
// todos os ids em tempo de build. É o mesmo caminho de /admin/tickets/view.
//
// O que esta tela NÃO faz: recalcular regra. Progresso, atraso e datas
// derivadas das fases vêm prontos de GET /projetos/:id.
// =============================================================================

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArrowLeft, TriangleAlert, Plus, Archive, List, GanttChartSquare, LayoutGrid, Trash2 } from 'lucide-react'
import { projetosApi, type CardDoProjeto, type ProjetoDetalhe } from '@/lib/api/projetos'
import {
  PROJETO_STATUS_CLASSES, PROJETO_STATUS_LABELS, PROJETO_TIPO_LABELS,
  dataBR, type ProjetoStatus,
} from '@/lib/projetos'
import { useMeuAcesso } from '@/hooks/use-meu-acesso'
import { FasesDoProjeto } from '@/components/projetos/fases-do-projeto'
import { VincularCardsDialog } from '@/components/projetos/vincular-cards-dialog'
import { PlanejarCardDialog } from '@/components/projetos/planejar-card-dialog'
import { Gantt } from '@/components/projetos/gantt/gantt'
import { MarcosDoProjeto } from '@/components/projetos/marcos-do-projeto'
import { KanbanDeAtividades } from '@/components/projetos/kanban-de-atividades'
import { MateriaisDoProjeto } from '@/components/projetos/materiais-do-projeto'
import { corDoProjeto } from '@/lib/projetos-cores'
import {
  PainelDetalhe, carregarCardKanbanDev, type CardKanbanDev,
} from '@/components/kanban-dev/painel-detalhe'
import { arara } from '@/lib/arara/client'
import { hasMinRole } from '@/lib/arara/auth-storage'
import type { DevStatus } from '@/lib/kanban-dev'

export default function ProjetoVerClient() {
  const params = useSearchParams()
  const router = useRouter()
  const id = params?.get('id') || ''
  const acesso = useMeuAcesso()
  const [projeto, setProjeto] = useState<ProjetoDetalhe | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [apagando, setApagando] = useState(false)
  const [vinculando, setVinculando] = useState(false)
  // O diálogo de planejamento vive AQUI: a lista e o Roadmap abrem o mesmo, e
  // duas cópias do mesmo diálogo é como as duas telas começam a divergir.
  const [planejando, setPlanejando] = useState<CardDoProjeto | null>(null)
  /** Após pendurar: ids ainda sem início/fim — abre Planejar em sequência. */
  const [filaPlanejar, setFilaPlanejar] = useState<string[]>([])
  /** Painel lateral do card Dev (mesmo do Kanban Dev). */
  const [detalhe, setDetalhe] = useState<CardKanbanDev | null>(null)
  const [devs, setDevs] = useState<{ id: string; nome: string }[]>([])
  // Roadmap (Dev pendurados + datas) é a leitura principal ao abrir o projeto;
  // Kanban = atividades locais do dia.
  const VISTA_PADRAO = 'gantt' as const
  const [vista, setVista] = useState<'kanban' | 'lista' | 'gantt'>(VISTA_PADRAO)

  const abrirCardDev = useCallback(async (card: CardDoProjeto) => {
    const parcial: Partial<CardKanbanDev> = {
      id: card.id,
      ticket_number: card.ticket_number,
      title: card.title,
      status: (card.status || 'backlog') as DevStatus,
      priority: card.priority,
      company_name: card.company_name,
      version: card.version,
      previsao_entrega: card.previsao_entrega,
      inicio_planejado: card.inicio_planejado,
      projeto_id: card.projeto_id,
      assignee: card.assigned_to ? { id: card.assigned_to } : null,
    }
    try {
      setDetalhe(await carregarCardKanbanDev(card.id, parcial))
    } catch {
      setDetalhe({
        id: card.id,
        title: card.title,
        status: (card.status || 'backlog') as DevStatus,
        ticket_number: card.ticket_number,
        priority: card.priority,
        company_name: card.company_name,
        version: card.version,
        previsao_entrega: card.previsao_entrega,
        inicio_planejado: card.inicio_planejado,
        projeto_id: card.projeto_id,
        assignee: card.assigned_to ? { id: card.assigned_to } : null,
      })
    }
  }, [])

  const carregar = useCallback(() => {
    if (!id) { setCarregando(false); setErro('Projeto não informado.'); return }
    // Recarregar o detalhe não pode jogar a página pro topo: quem planeja
    // está no meio do Gantt/lista e perde o contexto. Guarda o scroll (e o
    // foco, se for um elemento estável) e devolve depois do paint.
    const y = typeof window !== 'undefined' ? window.scrollY : 0
    const ativo = typeof document !== 'undefined' ? document.activeElement as HTMLElement | null : null
    const focoAttr = ativo?.getAttribute('data-foco-projeto')
    const focoSel = ativo?.id
      ? `#${CSS.escape(ativo.id)}`
      : (focoAttr ? `[data-foco-projeto="${CSS.escape(focoAttr)}"]` : null)
    projetosApi
      .detalhe(id)
      .then((r) => {
        setProjeto(r.data)
        setErro('')
        // Dois frames: o 1º ainda é o commit do React; o 2º é depois do layout.
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            window.scrollTo(0, y)
            if (focoSel) {
              const el = document.querySelector(focoSel) as HTMLElement | null
              el?.focus?.({ preventScroll: true })
            }
          })
        })
      })
      .catch((e) => setErro(e.message))
      .finally(() => setCarregando(false))
  }, [id])

  useEffect(() => { carregar() }, [carregar])

  useEffect(() => {
    arara.profiles()
      .then((p) => setDevs(
        ((p.data || []) as Record<string, unknown>[])
          .filter((pr) => hasMinRole(pr.role, 'developer'))
          .map((pr) => ({
            id: String(pr.id),
            nome: String(pr.full_name || pr.fullName || pr.name || pr.email || 'Dev'),
          })),
      ))
      .catch(() => {})
  }, [])

  // Com o painel aberto, um recarregamento precisa apontar para o card NOVO —
  // senão o painel segue mostrando a versão anterior e a próxima gravação vai
  // com um `updated_at` velho, levando um 409 que ninguém entenderia.
  useEffect(() => {
    setPlanejando((atual) => (atual ? projeto?.cards.find((c) => c.id === atual.id) ?? null : null))
  }, [projeto])

  // Depois de pendurar, puxa o próximo card sem datas para o diálogo Planejar.
  useEffect(() => {
    if (!projeto || planejando || filaPlanejar.length === 0) return
    const proximo = filaPlanejar.find((idCard) => {
      const c = projeto.cards.find((x) => x.id === idCard)
      if (!c) return false
      return !String(c.inicio_planejado || '').trim() || !String(c.previsao_entrega || '').trim()
    })
    if (!proximo) {
      setFilaPlanejar([])
      return
    }
    const card = projeto.cards.find((c) => c.id === proximo) || null
    if (card) setPlanejando(card)
  }, [projeto, planejando, filaPlanejar])

  if (carregando) return <div className="p-6 text-sm text-muted-foreground">Carregando…</div>
  if (erro || !projeto) {
    return (
      <div className="p-6 space-y-4">
        <Link href="/admin/projetos" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-4 h-4" /> Projetos
        </Link>
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-600 dark:text-red-400">
          {erro || 'Projeto não encontrado.'}
        </div>
      </div>
    )
  }

  const semFase = projeto.cards.filter((c) => !c.fase_id)
  const podeMexerNoCard = acesso.temNivel('developer') || acesso.podePlanejar

  const noRoadmap = vista === 'gantt'

  const abas = (
    <div className="inline-flex rounded-lg border border-border overflow-hidden shrink-0">
      <button
        onClick={() => setVista('kanban')}
        className={`inline-flex items-center gap-1.5 px-3 h-8 text-xs font-medium transition-colors ${
          vista === 'kanban' ? 'bg-indigo-600 text-white' : 'bg-background text-foreground/70 hover:bg-muted'
        }`}
      >
        <LayoutGrid className="w-3.5 h-3.5" /> Kanban
      </button>
      <button
        onClick={() => setVista('gantt')}
        className={`inline-flex items-center gap-1.5 px-3 h-8 text-xs font-medium transition-colors ${
          vista === 'gantt' ? 'bg-indigo-600 text-white' : 'bg-background text-foreground/70 hover:bg-muted'
        }`}
      >
        <GanttChartSquare className="w-3.5 h-3.5" /> Roadmap
      </button>
      <button
        onClick={() => setVista('lista')}
        className={`inline-flex items-center gap-1.5 px-3 h-8 text-xs font-medium transition-colors ${
          vista === 'lista' ? 'bg-indigo-600 text-white' : 'bg-background text-foreground/70 hover:bg-muted'
        }`}
      >
        <List className="w-3.5 h-3.5" /> Lista
      </button>
    </div>
  )

  // Roadmap: viewport travada — a timeline come o resto da tela.
  if (noRoadmap) {
    return (
      <div className="flex h-[calc(100dvh-3.5rem)] lg:h-dvh w-full min-w-0 flex-col overflow-hidden p-2 gap-1.5">
        <div className="shrink-0 flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5">
          <Link
            href="/admin/projetos"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground shrink-0"
            title="Voltar aos projetos"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </Link>
          <span
            className="inline-block h-3 w-3 rounded-full ring-1 ring-black/10 shrink-0"
            style={{ backgroundColor: corDoProjeto(projeto) }}
            title="Cor no Kanban Dev"
          />
          <span className="font-mono text-[10px] text-muted-foreground shrink-0">{projeto.codigo}</span>
          <h1 className="text-sm font-semibold text-foreground truncate min-w-0 max-w-[14rem] sm:max-w-[22rem]">
            {projeto.nome}
          </h1>
          <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full shrink-0 ${PROJETO_STATUS_CLASSES[projeto.status as ProjetoStatus] || ''}`}>
            {PROJETO_STATUS_LABELS[projeto.status as ProjetoStatus] || projeto.status}
          </span>
          <span className="text-[10px] text-muted-foreground shrink-0">
            {projeto.progresso || 0}% · {projeto.total_cards || 0} cards
            {(projeto.cards_atrasados || 0) > 0 && (
              <span className="text-red-600 dark:text-red-400"> · {projeto.cards_atrasados} atras.</span>
            )}
          </span>
          {abas}
          <details className="relative shrink-0">
            <summary className="cursor-pointer list-none h-7 px-2 rounded-md border border-border text-[11px] text-foreground/70 hover:bg-muted">
              Marcos
            </summary>
            <div className="absolute right-0 top-full z-50 mt-1 w-[min(24rem,calc(100vw-2rem))] max-h-[50vh] overflow-auto rounded-xl border border-border bg-background p-3 shadow-lg">
              <MarcosDoProjeto projeto={projeto} podePlanejar={acesso.podePlanejar} aoMudar={carregar} />
              <div className="mt-3">
                <MateriaisDoProjeto
                  projetoId={projeto.id}
                  podePlanejar={acesso.podePlanejar}
                  meuId={acesso.meuId}
                />
              </div>
            </div>
          </details>
          {acesso.podePlanejar && (
            <>
              <button
                onClick={() => setVinculando(true)}
                className="ml-auto inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold px-2.5 py-1.5 rounded-lg shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Pendurar
              </button>
              <button
                type="button"
                disabled={apagando}
                onClick={async () => {
                  const ok = window.confirm(
                    `Apagar o projeto ${projeto.codigo} — ${projeto.nome}?\n\nCards Dev só saem do projeto (continuam no quadro).`,
                  )
                  if (!ok) return
                  setApagando(true)
                  try {
                    await projetosApi.apagar(projeto.id)
                    router.push('/admin/projetos')
                  } catch (e) {
                    setErro(e instanceof Error ? e.message : 'Não foi possível apagar o projeto.')
                    setApagando(false)
                  }
                }}
                className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-red-500/40 text-[11px] font-medium text-red-600 hover:bg-red-500/10 disabled:opacity-50 dark:text-red-400 shrink-0"
                title="Apagar projeto"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {apagando ? '…' : 'Apagar'}
              </button>
            </>
          )}
        </div>

        {/* absolute: evita o quadro encolher à largura da régua (ficava “cortado”). */}
        <div className="relative flex-1 min-h-0 min-w-0 w-full">
          <div className="absolute inset-0">
            <Gantt
              projeto={projeto}
              podePlanejar={acesso.podePlanejar}
              aoAbrir={(c) => { void abrirCardDev(c) }}
              aoMudar={carregar}
            />
          </div>
        </div>

        {planejando && (
          <PlanejarCardDialog
            projeto={projeto}
            card={planejando}
            podePlanejar={acesso.podePlanejar}
            onFechar={() => {
              setPlanejando(null)
              setFilaPlanejar((fila) => fila.filter((x) => x !== planejando.id))
            }}
            onSalvo={() => {
              const idSalvo = planejando.id
              setPlanejando(null)
              setFilaPlanejar((fila) => fila.filter((x) => x !== idSalvo))
              carregar()
            }}
            aoAtualizar={carregar}
          />
        )}

        {detalhe && (
          <PainelDetalhe
            card={detalhe}
            devs={devs}
            onFechar={() => setDetalhe(null)}
            onAtualizado={carregar}
          />
        )}

        {vinculando && (
          <VincularCardsDialog
            projeto={projeto}
            onFechar={() => setVinculando(false)}
            onVinculado={(idsSemData) => {
              setVinculando(false)
              setFilaPlanejar(idsSemData)
              if (idsSemData.length) setVista('gantt')
              carregar()
            }}
          />
        )}
      </div>
    )
  }

  return (
    <div className="p-6 space-y-6">
      <Link href="/admin/projetos" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="w-4 h-4" /> Projetos
      </Link>

      <div className="rounded-xl bg-card p-5 shadow-[var(--shadow-media)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 mb-0.5">
              <span className="font-mono text-xs text-muted-foreground">{projeto.codigo}</span>
              <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${PROJETO_STATUS_CLASSES[projeto.status as ProjetoStatus] || ''}`}>
                {PROJETO_STATUS_LABELS[projeto.status as ProjetoStatus] || projeto.status}
              </span>
              {projeto.arquivado_em && (
                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                  <Archive className="w-3 h-3" /> arquivado
                </span>
              )}
            </div>
            <h1 className="text-2xl font-bold text-foreground">{projeto.nome}</h1>
            <p className="text-sm text-muted-foreground mt-1">
              {PROJETO_TIPO_LABELS[projeto.tipo] || projeto.tipo} ·{' '}
              {dataBR(projeto.inicio_planejado)} → {dataBR(projeto.fim_planejado)}
            </p>
            {projeto.descricao && (
              <p className="text-sm text-foreground/70 mt-2 max-w-2xl">{projeto.descricao}</p>
            )}
          </div>
          {acesso.podePlanejar && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setVinculando(true)}
                className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold px-4 py-2 rounded-lg"
              >
                <Plus className="w-4 h-4" />
                Pendurar cards
              </button>
              <button
                type="button"
                disabled={apagando}
                onClick={async () => {
                  const ok = window.confirm(
                    `Apagar o projeto ${projeto.codigo} — ${projeto.nome}?\n\nCards Dev só saem do projeto (continuam no quadro). Fases, marcos, dependências e atividades locais são apagados.`,
                  )
                  if (!ok) return
                  setApagando(true)
                  setErro('')
                  try {
                    await projetosApi.apagar(projeto.id)
                    router.push('/admin/projetos')
                  } catch (e) {
                    setErro(e instanceof Error ? e.message : 'Não foi possível apagar o projeto.')
                    setApagando(false)
                  }
                }}
                className="inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-red-500/40 text-sm font-medium text-red-600 hover:bg-red-500/10 disabled:opacity-50 dark:text-red-400"
                title="Apagar projeto"
              >
                <Trash2 className="w-4 h-4" />
                {apagando ? 'Apagando…' : 'Apagar'}
              </button>
            </div>
          )}
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <div>
            <p className="text-xs text-muted-foreground mb-1">Progresso</p>
            <div className="h-2 rounded-full bg-muted overflow-hidden">
              <div className="h-full bg-indigo-500 rounded-full" style={{ width: `${projeto.progresso || 0}%` }} />
            </div>
            <p className="text-xs text-foreground/70 mt-1">{projeto.progresso || 0}%</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground mb-1">Cards</p>
            <p className="text-lg font-semibold text-foreground">{projeto.total_cards || 0}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground mb-1">Atrasados</p>
            <p className={`text-lg font-semibold ${(projeto.cards_atrasados || 0) > 0 ? 'text-red-600 dark:text-red-400' : 'text-foreground'}`}>
              {projeto.cards_atrasados || 0}
              {(projeto.cards_atrasados || 0) > 0 && <TriangleAlert className="inline w-4 h-4 ml-1 mb-0.5" />}
            </p>
          </div>
        </div>
      </div>

      <MarcosDoProjeto projeto={projeto} podePlanejar={acesso.podePlanejar} aoMudar={carregar} />
      <MateriaisDoProjeto
        projetoId={projeto.id}
        podePlanejar={acesso.podePlanejar}
        meuId={acesso.meuId}
      />

      <div className="space-y-2">{abas}</div>

      {vista === 'kanban' && (
        <KanbanDeAtividades
          projetoId={projeto.id}
          fases={projeto.fases.map((f) => ({ id: f.id, nome: f.nome }))}
          podePlanejar={acesso.podePlanejar}
          meuId={acesso.meuId}
        />
      )}

      {vista === 'lista' ? (
        <FasesDoProjeto
          projeto={projeto}
          podePlanejar={acesso.podePlanejar}
          podeMexerNoCard={podeMexerNoCard}
          aoMudar={carregar}
          aoPlanejar={setPlanejando}
        />
      ) : null}

      {vista === 'lista' && semFase.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
          <p className="text-sm font-medium text-amber-700 dark:text-amber-400 mb-1">
            {semFase.length} card(s) sem fase
          </p>
          <p className="text-xs text-amber-700/80 dark:text-amber-400/80">
            Eles contam no progresso do projeto, mas não aparecem em nenhuma fase.
            Escolha a fase no bloco de planejamento de cada um.
          </p>
        </div>
      )}

      {planejando && (
        <PlanejarCardDialog
          projeto={projeto}
          card={planejando}
          podePlanejar={acesso.podePlanejar}
          onFechar={() => {
            setPlanejando(null)
            setFilaPlanejar((fila) => fila.filter((x) => x !== planejando.id))
          }}
          onSalvo={() => {
            const idSalvo = planejando.id
            setPlanejando(null)
            setFilaPlanejar((fila) => fila.filter((x) => x !== idSalvo))
            carregar()
          }}
          aoAtualizar={carregar}
        />
      )}

      {vinculando && (
        <VincularCardsDialog
          projeto={projeto}
          onFechar={() => setVinculando(false)}
          onVinculado={(idsSemData) => {
            setVinculando(false)
            setFilaPlanejar(idsSemData)
            if (idsSemData.length) setVista('gantt')
            carregar()
          }}
        />
      )}
    </div>
  )
}
