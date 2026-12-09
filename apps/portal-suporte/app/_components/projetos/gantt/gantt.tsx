'use client'

// =============================================================================
// O Gantt do projeto — Entrega 3: desenha, lê e deixa planejar.
//
// Desenhado com CSS e posicionamento absoluto, SEM biblioteca de Gantt: barra,
// régua e seta são geometria simples, e uma biblioteca traria peso, tema
// próprio para domar e mais uma dependência num package.json que já tem 14
// pacotes presos em "latest".
//
// O ARRASTO usa eventos de ponteiro crus, e não o @dnd-kit que o portal já tem:
// aquele resolve "solte este cartão naquela coluna", e aqui o gesto é contínuo
// e em pixel, com encaixe em dia e dois pegadores de redimensionar. Ponteiro
// cru também dá suporte a toque de graça.
//
// A edição por CAMPO (o diálogo de planejamento) continua existindo e não é
// paliativo: é o caminho que funciona no celular, no teclado e para quem
// prefere digitar uma data a mirar um pixel.
// =============================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Flag, Lock, TriangleAlert, Undo2 } from 'lucide-react'
import { projetosApi, type CardDoProjeto, type ProjetoDetalhe } from '@/lib/api/projetos'
import {
  ESCALA_LABELS, dataDoDia, diaDe, faixasDeMes, fimDeSemana, marcasDaRegua, type Escala,
} from '@/lib/projetos-datas'
import { useGanttDatas } from '@/hooks/use-gantt-datas'
import { dataBR } from '@/lib/projetos'
import { numeroDev } from '@/lib/kanban-dev'
import { GanttEscala } from './gantt-escala'
import { GanttBarra, type ModoArrasto } from './gantt-barra'
import { GanttDependencias, type Seta } from './gantt-dependencias'
import { ALTURA_LINHA, AvisoSemData, GanttNome, tituloDaBarra } from './gantt-linha'

const ALTURA_CABECALHO = 52 // faixa de meses (24) + marcas (28)
const ALTURA_MARCOS = 26
/** Largura da coluna de nomes (+ span de datas) — também em `--gantt-nomes` no scroll. */
const LARGURA_NOMES = '22rem'

type Arrasto = {
  ticketId: string
  modo: Exclude<ModoArrasto, 'ligar'>
  xInicial: number
  iniDia: number | null
  fimDia: number | null
  delta: number
}

/** Clique+arraste no vazio da linha: pinta o span início→fim. */
type Pintura = { ticketId: string; diaA: number; diaB: number }

type Ligacao = { origemId: string; x: number; y: number; xAtual: number; yAtual: number }

type Desfazer = { ticketId: string; inicio: string; fim: string; updated_at?: string; rotulo: string }

export function Gantt({
  projeto,
  podeMexerNoCard,
  podePlanejar,
  aoPlanejar,
  aoMudar,
}: {
  projeto: ProjetoDetalhe
  podeMexerNoCard: boolean
  podePlanejar: boolean
  aoPlanejar: (card: CardDoProjeto) => void
  aoMudar: () => void
}) {
  const [escala, setEscala] = useState<Escala>('semana')
  const rolagem = useRef<HTMLDivElement>(null)
  const nomesCol = useRef<HTMLDivElement>(null)
  const corpo = useRef<HTMLDivElement>(null)
  const base = useGanttDatas(projeto, escala)

  const [arrasto, setArrasto] = useState<Arrasto | null>(null)
  const [pintura, setPintura] = useState<Pintura | null>(null)
  const [ligacao, setLigacao] = useState<Ligacao | null>(null)
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [desfazer, setDesfazer] = useState<Desfazer | null>(null)
  const [faixaVisivel, setFaixaVisivel] = useState('')
  /** Largura útil da timeline (quadro − coluna de nomes) — estica o px/dia se a régua for curta. */
  const [larguraUtil, setLarguraUtil] = useState(0)
  /** Zoom manual (roda do mouse) sobre o px/dia automático. */
  const [zoom, setZoom] = useState(1)
  const zoomRef = useRef(1)
  /** Folga extra além do pad mínimo — cresce ao chegar na borda (calendário infinito). */
  const [extraEsq, setExtraEsq] = useState(0)
  const [extraDir, setExtraDir] = useState(0)
  const extraEsqRef = useRef(0)
  const pendingScrollFix = useRef(0)
  const [ctrlDown, setCtrlDown] = useState(false)
  const [panAtivo, setPanAtivo] = useState(false)
  const panRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  /** Depois de arrastar/pintar/ligar, o click sintético não abre o menu. */
  const ignorarClickRef = useRef(false)

  // Densidade: o miolo do projeto enche a largura útil; pad de ~1 tela de cada lado
  // deixa sempre overflow horizontal — sem isso o pan só sobe/desce (nada pra rolar).
  const pxBase = larguraUtil > 0 && base.totalDias > 0
    ? Math.max(base.pxPorDia, larguraUtil / base.totalDias)
    : base.pxPorDia
  const pxPorDia = Math.min(96, Math.max(2, pxBase * zoom))
  const g = useMemo(() => {
    const pad = Math.max(21, larguraUtil > 0 ? Math.ceil((larguraUtil * 1.15) / Math.max(pxPorDia, 1)) : 28)
    const inicio = base.inicio - pad - extraEsq
    const fim = base.fim + pad + extraDir
    const totalDias = fim - inicio + 1
    return {
      ...base,
      inicio,
      fim,
      totalDias,
      pxPorDia,
      larguraPx: totalDias * pxPorDia,
      x: (dia: number) => (dia - inicio) * pxPorDia,
      marcas: marcasDaRegua(inicio, fim, escala),
      meses: faixasDeMes(inicio, fim),
    }
  }, [base, pxPorDia, larguraUtil, extraEsq, extraDir, escala])

  const diaNoPonteiro = useCallback((clientX: number) => {
    const r = corpo.current?.getBoundingClientRect()
    if (!r) return null
    const dia = g.inicio + Math.floor((clientX - r.left) / g.pxPorDia)
    return Math.max(g.inicio, Math.min(g.fim, dia))
  }, [g])

  const atualizarFaixa = useCallback(() => {
    const el = rolagem.current
    if (!el) return
    const nomesW = nomesCol.current?.offsetWidth ?? 0
    // scrollLeft 0 = início da timeline (nomes grudam; o conteúdo sob eles é o dia 0).
    const utilEsq = Math.max(0, el.scrollLeft)
    const utilDir = el.scrollLeft + Math.max(g.pxPorDia, el.clientWidth - nomesW)
    const diaE = g.inicio + Math.floor(utilEsq / g.pxPorDia)
    const diaD = g.inicio + Math.floor(Math.max(utilEsq, utilDir - 1) / g.pxPorDia)
    const a = Math.max(g.inicio, Math.min(g.fim, diaE))
    const b = Math.max(g.inicio, Math.min(g.fim, diaD))
    setFaixaVisivel(`${dataBR(dataDoDia(a))} → ${dataBR(dataDoDia(b))}`)
  }, [g])

  const scrollParaHoje = useCallback((suave: boolean) => {
    const el = rolagem.current
    if (!el) return
    // scrollLeft mede o offset na timeline (nomes grudam); hoje a ~1/3 da área útil.
    const nomesW = nomesCol.current?.offsetWidth ?? 0
    const util = Math.max(el.clientWidth - nomesW, g.pxPorDia * 3)
    const left = Math.max(0, g.x(g.hoje) - util / 3)
    if (suave) el.scrollTo({ left, behavior: 'smooth' })
    else el.scrollLeft = left
    requestAnimationFrame(atualizarFaixa)
  }, [g, atualizarFaixa])

  const irParaHoje = useCallback(() => scrollParaHoje(true), [scrollParaHoje])

  /** Avança/volta cerca de uma tela da timeline (sem a coluna de nomes). */
  const navegarPagina = useCallback((dir: -1 | 1) => {
    const el = rolagem.current
    if (!el) return
    const nomesW = nomesCol.current?.offsetWidth ?? 0
    const passo = Math.max(g.pxPorDia * 7, (el.clientWidth - nomesW) * 0.85)
    el.scrollBy({ left: dir * passo, behavior: 'smooth' })
    window.setTimeout(atualizarFaixa, 350)
  }, [g.pxPorDia, atualizarFaixa])

  // Ao abrir / trocar escala: hoje no enquadramento e zoom/pad neutros.
  useEffect(() => {
    zoomRef.current = 1
    setZoom(1)
    extraEsqRef.current = 0
    setExtraEsq(0)
    setExtraDir(0)
    pendingScrollFix.current = 0
    scrollParaHoje(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [escala])

  // Mede a área útil: se a régua natural for mais estreita que o quadro, estica.
  useEffect(() => {
    const el = rolagem.current
    if (!el) return
    const medir = () => {
      const nomesW = nomesCol.current?.offsetWidth ?? 0
      setLarguraUtil(Math.max(0, el.clientWidth - nomesW))
    }
    medir()
    const ro = new ResizeObserver(medir)
    ro.observe(el)
    return () => ro.disconnect()
  }, [escala, base.totalDias])

  // Depois de prepender dias à esquerda, corrige o scroll para não “pular”.
  useEffect(() => {
    const el = rolagem.current
    if (!el || !pendingScrollFix.current) return
    el.scrollLeft += pendingScrollFix.current
    pendingScrollFix.current = 0
    atualizarFaixa()
  }, [extraEsq, g.pxPorDia, atualizarFaixa])

  // Ctrl → cursor mão; soltar Ctrl cancela o modo.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Control') setCtrlDown(true)
    }
    const up = (e: KeyboardEvent) => {
      if (e.key === 'Control') setCtrlDown(false)
    }
    const blur = () => setCtrlDown(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [])

  // Chegando na borda: abre mais dias (estilo Agenda — sempre dá pra navegar).
  const expandindoRef = useRef(false)
  const expandirSeNaBorda = useCallback(() => {
    const el = rolagem.current
    if (!el || g.pxPorDia <= 0 || expandindoRef.current) return
    const nomesW = nomesCol.current?.offsetWidth ?? 0
    const util = Math.max(g.pxPorDia * 7, el.clientWidth - nomesW)
    const margem = util * 0.4
    const add = Math.max(14, Math.ceil(util / g.pxPorDia))

    if (el.scrollLeft < margem) {
      expandindoRef.current = true
      pendingScrollFix.current += add * g.pxPorDia
      extraEsqRef.current += add
      setExtraEsq(extraEsqRef.current)
      requestAnimationFrame(() => { expandindoRef.current = false })
      return
    }
    const max = el.scrollWidth - el.clientWidth
    if (max > 0 && el.scrollLeft > max - margem) {
      expandindoRef.current = true
      setExtraDir((n) => n + add)
      requestAnimationFrame(() => { expandindoRef.current = false })
    }
  }, [g.pxPorDia])

  // Roda do mouse → zoom (afasta/aproxima as datas); Shift = rolagem vertical nativa.
  useEffect(() => {
    const el = rolagem.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (e.shiftKey) return
      if (Math.abs(e.deltaY) < 1 && Math.abs(e.deltaX) < 1) return
      e.preventDefault()

      const nomesW = nomesCol.current?.offsetWidth ?? 0
      const rect = el.getBoundingClientRect()
      const V = e.clientX - rect.left
      const oldPx = g.pxPorDia
      // Dia (fracionário) sob o ponteiro — ancora o zoom.
      const offsetAntes = el.scrollLeft + Math.max(0, V - nomesW)
      const diaFrac = offsetAntes / Math.max(oldPx, 0.001)

      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX
      // Rolar para baixo / afastando = datas menores (zoom out).
      const fator = delta > 0 ? 1 / 1.12 : 1.12
      const prox = Math.min(6, Math.max(0.25, zoomRef.current * fator))
      if (prox === zoomRef.current) return
      zoomRef.current = prox
      setZoom(prox)

      const fill = larguraUtil > 0 && base.totalDias > 0
        ? Math.max(base.pxPorDia, larguraUtil / base.totalDias)
        : base.pxPorDia
      const newPx = Math.min(96, Math.max(2, fill * prox))
      const offsetDepois = diaFrac * newPx
      el.scrollLeft = Math.max(0, offsetDepois - Math.max(0, V - nomesW))
      requestAnimationFrame(() => {
        atualizarFaixa()
        expandirSeNaBorda()
      })
    }
    const onScroll = () => {
      atualizarFaixa()
      expandirSeNaBorda()
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('scroll', onScroll, { passive: true })
    atualizarFaixa()
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('scroll', onScroll)
    }
  }, [atualizarFaixa, expandirSeNaBorda, escala, base.pxPorDia, base.totalDias, larguraUtil, g.pxPorDia])

  // Arrastar o fundo/régua navega os dias (Agenda). Linha do card = pintar datas.
  // Ctrl/Alt/meio = mão explícita em qualquer lugar.
  useEffect(() => {
    const el = rolagem.current
    if (!el) return
    const alvoBloqueiaPan = (t: EventTarget | null) => {
      if (!(t instanceof Element)) return false
      return !!t.closest(
        '[data-gantt-barra], [data-gantt-linha-card], input, textarea, select, a, button, [data-gantt-no-pan]',
      )
    }
    const down = (e: PointerEvent) => {
      if (e.button === 1) {
        e.preventDefault()
        e.stopPropagation()
        panRef.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop }
        setPanAtivo(true)
        return
      }
      if (e.button !== 0) return
      const forcarMao = e.ctrlKey || e.altKey || e.metaKey
      if (!forcarMao && alvoBloqueiaPan(e.target)) return
      e.preventDefault()
      e.stopPropagation()
      panRef.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop }
      setPanAtivo(true)
    }
    const move = (e: PointerEvent) => {
      const p = panRef.current
      if (!p) return
      e.preventDefault()
      el.scrollLeft = p.left - (e.clientX - p.x)
      el.scrollTop = p.top - (e.clientY - p.y)
      atualizarFaixa()
      expandirSeNaBorda()
    }
    const up = () => {
      panRef.current = null
      setPanAtivo(false)
    }
    el.addEventListener('pointerdown', down, true)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    return () => {
      el.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
    }
  }, [atualizarFaixa, expandirSeNaBorda])

  // ── Gravação ───────────────────────────────────────────────────────────────
  const gravarDatas = useCallback(async (
    card: CardDoProjeto,
    inicio: string,
    fim: string,
    guardarDesfazer = true,
  ) => {
    setSalvando(true)
    setErro('')
    const antes = {
      inicio: String(card.inicio_planejado || ''),
      fim: String(card.previsao_entrega || ''),
    }
    try {
      const r = await projetosApi.cards.planejar(projeto.id, card.id, {
        inicio_planejado: inicio,
        previsao_entrega: fim,
        // O carimbo que a tela leu: se outra pessoa mexeu no meio, o servidor
        // responde 409 em vez de sobrescrever calado. É o cenário garantido de
        // um Gantt — duas pessoas planejando na mesma reunião.
        updated_at: card.updated_at,
      })
      if (guardarDesfazer) {
        setDesfazer({
          ticketId: card.id,
          inicio: antes.inicio,
          fim: antes.fim,
          updated_at: r.data?.updated_at,
          rotulo: numeroDev(card.ticket_number),
        })
      } else {
        setDesfazer(null)
      }
      aoMudar()
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível gravar as datas.')
      aoMudar()
    } finally {
      setSalvando(false)
    }
  }, [projeto.id, aoMudar])

  const desfazerUltimo = useCallback(async () => {
    if (!desfazer) return
    const card = projeto.cards.find((c) => c.id === desfazer.ticketId)
    if (!card) { setDesfazer(null); return }
    await gravarDatas(
      { ...card, updated_at: desfazer.updated_at || card.updated_at },
      desfazer.inicio,
      desfazer.fim,
      false,
    )
  }, [desfazer, projeto.cards, gravarDatas])

  // ── Arrasto das barras / pintura do span no vazio ──────────────────────────
  const iniciarArrasto = useCallback((card: CardDoProjeto, modo: ModoArrasto, e: React.PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (modo === 'ligar') {
      const r = corpo.current?.getBoundingClientRect()
      if (!r) return
      setLigacao({
        origemId: card.id,
        x: e.clientX - r.left, y: e.clientY - r.top,
        xAtual: e.clientX - r.left, yAtual: e.clientY - r.top,
      })
      return
    }
    setArrasto({
      ticketId: card.id,
      modo,
      xInicial: e.clientX,
      iniDia: diaDe(card.inicio_planejado),
      fimDia: diaDe(card.previsao_entrega),
      delta: 0,
    })
  }, [])

  const engolirProximoClick = useCallback(() => {
    ignorarClickRef.current = true
    window.setTimeout(() => { ignorarClickRef.current = false }, 400)
  }, [])

  const aoClicarBarra = useCallback((card: CardDoProjeto) => {
    if (ignorarClickRef.current) return
    aoPlanejar(card)
  }, [aoPlanejar])

  const iniciarPintura = useCallback((card: CardDoProjeto, e: React.PointerEvent) => {
    // Arraste na linha do card pinta o span e grava ao soltar (sem abrir o menu).
    if (!podePlanejar || e.button !== 0) return
    if (e.altKey || e.ctrlKey || e.metaKey) return
    // Barra/handles já têm o próprio gesto.
    if ((e.target as Element | null)?.closest?.('[data-gantt-barra]')) return
    e.preventDefault()
    e.stopPropagation()
    const dia = diaNoPonteiro(e.clientX)
    if (dia === null) return
    setPintura({ ticketId: card.id, diaA: dia, diaB: dia })
  }, [podePlanejar, diaNoPonteiro])

  useEffect(() => {
    if (!arrasto && !ligacao && !pintura) return

    function mover(e: PointerEvent) {
      if (arrasto) {
        // Encaixe em DIA inteiro: meio dia não existe no planejamento, e sem o
        // arredondamento a barra escorregaria um pixel a cada gesto.
        const delta = Math.round((e.clientX - arrasto.xInicial) / g.pxPorDia)
        if (delta !== arrasto.delta) setArrasto({ ...arrasto, delta })
        return
      }
      if (pintura) {
        const dia = diaNoPonteiro(e.clientX)
        if (dia !== null && dia !== pintura.diaB) setPintura({ ...pintura, diaB: dia })
        return
      }
      if (ligacao) {
        const r = corpo.current?.getBoundingClientRect()
        if (!r) return
        setLigacao({ ...ligacao, xAtual: e.clientX - r.left, yAtual: e.clientY - r.top })
      }
    }

    async function soltar(e: PointerEvent) {
      if (arrasto) {
        const atual = arrasto
        setArrasto(null)
        if (!atual.delta) return
        engolirProximoClick()
        const card = projeto.cards.find((c) => c.id === atual.ticketId)
        if (!card) return
        const { inicio, fim } = aplicarDelta(atual)
        if (!inicio || !fim) return
        await gravarDatas(card, inicio, fim)
        return
      }
      if (pintura) {
        const atual = pintura
        setPintura(null)
        engolirProximoClick()
        const card = projeto.cards.find((c) => c.id === atual.ticketId)
        if (!card) return
        const ini = Math.min(atual.diaA, atual.diaB)
        const fim = Math.max(atual.diaA, atual.diaB)
        await gravarDatas(card, dataDoDia(ini), dataDoDia(fim))
        return
      }
      if (ligacao) {
        const atual = ligacao
        setLigacao(null)
        engolirProximoClick()
        const r = corpo.current?.getBoundingClientRect()
        if (!r) return
        const indice = Math.floor((e.clientY - r.top) / ALTURA_LINHA)
        const linha = g.linhas[indice]
        if (!linha || linha.tipo !== 'card' || linha.card.id === atual.origemId) return
        setSalvando(true)
        setErro('')
        try {
          await projetosApi.dependencias.criar(projeto.id, atual.origemId, linha.card.id)
          aoMudar()
        } catch (err) {
          setErro(err instanceof Error ? err.message : 'Não foi possível criar a dependência.')
        } finally {
          setSalvando(false)
        }
      }
    }

    window.addEventListener('pointermove', mover)
    window.addEventListener('pointerup', soltar)
    return () => {
      window.removeEventListener('pointermove', mover)
      window.removeEventListener('pointerup', soltar)
    }
  }, [arrasto, pintura, ligacao, g, projeto.cards, projeto.id, gravarDatas, aoMudar, diaNoPonteiro, engolirProximoClick])

  const removerDependencia = useCallback(async (id: string) => {
    setSalvando(true)
    setErro('')
    try {
      await projetosApi.dependencias.remover(projeto.id, id)
      aoMudar()
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível remover a dependência.')
    } finally {
      setSalvando(false)
    }
  }, [projeto.id, aoMudar])

  if (projeto.cards.length === 0 && projeto.fases.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border p-10 text-center">
        <CalendarDays className="w-8 h-8 mx-auto text-muted-foreground/50 mb-3" />
        <p className="text-sm text-muted-foreground">
          Sem fases e sem cards ainda — não há o que desenhar.
        </p>
      </div>
    )
  }

  const alturaCorpo = g.linhas.length * ALTURA_LINHA

  // Posições das barras já com o arrasto em curso aplicado — o desenho segue o
  // dedo, mas o servidor só é chamado ao soltar.
  const linhaDe: Record<string, number> = {}
  g.linhas.forEach((l, i) => { if (l.tipo === 'card') linhaDe[l.card.id] = i })

  function janelaDaLinha(i: number): { inicio: number | null; fim: number | null } {
    const l = g.linhas[i]
    if (!l) return { inicio: null, fim: null }
    if (l.tipo === 'card' && pintura && pintura.ticketId === l.card.id) {
      return {
        inicio: Math.min(pintura.diaA, pintura.diaB),
        fim: Math.max(pintura.diaA, pintura.diaB),
      }
    }
    if (l.tipo === 'card' && arrasto && arrasto.ticketId === l.card.id) {
      const d = aplicarDelta(arrasto)
      return { inicio: diaDe(d.inicio), fim: diaDe(d.fim) }
    }
    return { inicio: l.inicio ?? l.fim, fim: l.fim ?? l.inicio }
  }

  const setas: Seta[] = (projeto.dependencias || []).flatMap((dep) => {
    const io = linhaDe[dep.origem_ticket_id]
    const id = linhaDe[dep.destino_ticket_id]
    if (io === undefined || id === undefined) return []
    const o = janelaDaLinha(io)
    const d = janelaDaLinha(id)
    if (o.fim === null || d.inicio === null) return []
    return [{
      id: dep.id,
      xOrigem: g.x(o.fim) + g.pxPorDia,
      xDestino: g.x(d.inicio),
      linhaOrigem: io,
      linhaDestino: id,
    }]
  })

  return (
    <div className="flex flex-col gap-1.5 h-full min-h-[20rem] w-full min-w-0">
      {/* Controles + navegação da régua */}
      <div className="shrink-0 flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-border overflow-hidden">
          {(Object.keys(ESCALA_LABELS) as Escala[]).map((e) => (
            <button
              key={e}
              onClick={() => setEscala(e)}
              className={`px-3 h-8 text-xs font-medium transition-colors ${
                escala === e
                  ? 'bg-indigo-600 text-white'
                  : 'bg-background text-foreground/70 hover:bg-muted'
              }`}
            >
              {ESCALA_LABELS[e]}
            </button>
          ))}
        </div>

        <div className="inline-flex items-center rounded-lg border border-border overflow-hidden">
          <button
            type="button"
            onClick={() => navegarPagina(-1)}
            className="h-8 w-8 inline-flex items-center justify-center text-foreground/70 hover:bg-muted"
            title="Voltar na timeline"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={irParaHoje}
            className="h-8 px-2.5 text-xs font-medium text-foreground/70 hover:bg-muted border-x border-border"
          >
            Hoje
          </button>
          <button
            type="button"
            onClick={() => navegarPagina(1)}
            className="h-8 w-8 inline-flex items-center justify-center text-foreground/70 hover:bg-muted"
            title="Avançar na timeline"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {faixaVisivel && (
          <span className="text-[11px] font-medium tabular-nums text-foreground/80 px-1.5">
            {faixaVisivel}
          </span>
        )}

        {desfazer && (
          <button
            onClick={desfazerUltimo}
            disabled={salvando}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-border text-xs font-medium text-foreground/70 hover:bg-muted disabled:opacity-50"
          >
            <Undo2 className="w-3.5 h-3.5" />
            Desfazer {desfazer.rotulo}
          </button>
        )}
        {salvando && <span className="text-xs text-muted-foreground">salvando…</span>}

        <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground ml-auto">
          <span className="hidden sm:inline text-[10px] text-muted-foreground/80" title="Linha do card: arraste grava datas · régua/Ctrl: navega dias · flecha liga dependência · roda = zoom">
            arraste = datas · flecha = liga
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-3 h-2 rounded-sm bg-indigo-500/70" /> no prazo
          </span>
          <span className="inline-flex items-center gap-1">
            <TriangleAlert className="w-3 h-3 text-red-500" /> atrasado
          </span>
          <span className="inline-flex items-center gap-1">
            <Lock className="w-3 h-3 text-red-500" /> bloqueado
          </span>
          <span className="inline-flex items-center gap-1">
            <Flag className="w-3 h-3 text-amber-500" /> marco
          </span>
          {podePlanejar && (
            <span className="inline-flex items-center gap-1.5" title="Puxe o pontinho à direita da barra até outra barra">
              <span className="inline-block h-2.5 w-2.5 rounded-full border border-indigo-500 bg-background" />
              A → B
            </span>
          )}
        </div>
      </div>

      {erro && (
        <div className="shrink-0 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600 dark:text-red-400">
          {erro}
        </div>
      )}

      {g.semData.length > 0 && (
        <div className="shrink-0">
          <AvisoSemData quantos={g.semData.length} />
        </div>
      )}

      {/* Uma rolagem X+Y: nomes grudam à esquerda, régua em cima.
          `--gantt-nomes` alinha o sticky do rótulo do mês depois da coluna. */}
      <div
        ref={rolagem}
        className={`flex-1 min-h-0 min-w-0 w-full rounded-xl border border-border bg-background overflow-auto ${
          panAtivo
            ? 'cursor-grabbing [&_*]:!cursor-grabbing'
            : ctrlDown
              ? 'cursor-grab [&_*]:!cursor-grab'
              : 'cursor-grab'
        }`}
        style={{
          ['--gantt-nomes' as string]: LARGURA_NOMES,
          touchAction: 'none',
          userSelect: panAtivo ? 'none' : 'auto',
        }}
      >
        <div
          className="flex w-full"
          style={{ minWidth: `calc(${LARGURA_NOMES} + ${g.larguraPx}px)` }}
        >
          <div
            ref={nomesCol}
            className="sticky left-0 z-20 shrink-0 border-r border-border bg-background shadow-[2px_0_6px_-2px_rgba(0,0,0,0.12)]"
            style={{ width: LARGURA_NOMES }}
          >
            <div
              className="sticky top-0 z-30 border-b border-border bg-background"
              style={{ height: ALTURA_CABECALHO }}
            >
              <div className="h-full flex items-end justify-between gap-2 px-3 pb-1.5">
                <span className="text-[11px] font-medium text-muted-foreground">Fase / card</span>
                <span className="text-[11px] font-medium text-muted-foreground">início → fim</span>
              </div>
            </div>
            {g.marcos.length > 0 && (
              <div
                className="flex items-center px-3 border-b border-border bg-amber-500/5"
                style={{ height: ALTURA_MARCOS }}
              >
                <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">Marcos</span>
              </div>
            )}
            {g.linhas.map((l) => (
              <GanttNome
                key={l.chave}
                linha={l}
                onAbrir={l.tipo === 'card' && podeMexerNoCard ? () => aoPlanejar(l.card) : undefined}
                podeEditarDatas={podePlanejar}
                onSalvarDatas={podePlanejar
                  ? (card, inicio, fim) => { void gravarDatas(card, inicio, fim) }
                  : undefined}
                salvando={salvando}
              />
            ))}
          </div>

          <div className="relative" style={{ width: g.larguraPx }}>
            <GanttEscala g={g} escala={escala} />

            {g.marcos.length > 0 && (
              <div className="relative border-b border-border bg-amber-500/5" style={{ height: ALTURA_MARCOS }}>
                {g.marcos.filter((m) => m.dia !== null).map((m) => (
                  <span
                    key={m.id}
                    title={`${m.nome} · ${dataBR(m.data)}${m.atingido_em ? ' · atingido' : ''}`}
                    className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2"
                    style={{ left: g.x(m.dia as number) + g.pxPorDia / 2 }}
                  >
                    <span
                      className={`block w-3 h-3 rotate-45 border ${
                        m.atingido_em
                          ? 'bg-emerald-500 border-emerald-600'
                          : 'bg-amber-400 border-amber-600'
                      }`}
                    />
                  </span>
                ))}
              </div>
            )}

            <div ref={corpo} className="relative" style={{ height: alturaCorpo }}>
              {escala === 'dia' && Array.from({ length: g.totalDias }, (_, i) => g.inicio + i)
                .filter(fimDeSemana)
                .map((d) => (
                  <div
                    key={`fdsb_${d}`}
                    className="absolute top-0 bottom-0 bg-muted/50"
                    style={{ left: g.x(d), width: g.pxPorDia }}
                  />
                ))}
              {g.marcas.map((m) => (
                <div
                  key={`v_${m.dia}`}
                  className={`absolute top-0 bottom-0 border-l ${m.forte ? 'border-border' : 'border-border/30'}`}
                  style={{ left: g.x(m.dia) }}
                />
              ))}

              {g.hoje >= g.inicio && g.hoje <= g.fim && (
                <div
                  className="absolute top-0 bottom-0 w-px bg-red-500/70 z-[1]"
                  style={{ left: g.x(g.hoje) + g.pxPorDia / 2 }}
                  title="Hoje"
                />
              )}

              {g.linhas.map((l, i) => {
                const { inicio, fim } = janelaDaLinha(i)
                const emArrasto = l.tipo === 'card' && (
                  arrasto?.ticketId === l.card.id || pintura?.ticketId === l.card.id
                )
                const pintando = l.tipo === 'card' && pintura?.ticketId === l.card.id
                return (
                  <div
                    key={l.chave}
                    {...(l.tipo === 'card' ? { 'data-gantt-linha-card': '' } : {})}
                    onPointerDown={l.tipo === 'card' && podePlanejar
                      ? (e) => iniciarPintura(l.card, e)
                      : undefined}
                    className={`absolute left-0 right-0 border-b border-border ${
                      l.tipo === 'fase' ? 'bg-muted/40' : podePlanejar ? 'cursor-crosshair' : ''
                    }`}
                    style={{ top: i * ALTURA_LINHA, height: ALTURA_LINHA }}
                    title={l.tipo === 'card' && podePlanejar
                      ? (inicio === null
                        ? 'Arraste para marcar início → fim (grava ao soltar)'
                        : 'Arraste no vazio para remarcar datas · puxe a flecha para ligar')
                      : undefined}
                  >
                    {inicio !== null && fim !== null && (
                      <GanttBarra
                        esquerda={g.x(inicio)}
                        largura={(fim - inicio + 1) * g.pxPorDia}
                        progresso={pintando
                          ? 0
                          : l.tipo === 'fase' ? (l.fase.progresso || 0) : (l.card.progresso_efetivo || 0)}
                        titulo={emArrasto
                          ? `${dataBR(dataDoDia(inicio))} → ${dataBR(dataDoDia(fim))}`
                          : tituloDaBarra(l)}
                        atrasado={!pintando && l.tipo === 'card' && l.card.atrasado}
                        bloqueado={!pintando && l.tipo === 'card' && l.bloqueado}
                        tipo={l.tipo}
                        arrastando={emArrasto}
                        onClick={l.tipo === 'card' && podeMexerNoCard && !arrasto && !pintura
                          ? () => aoClicarBarra(l.card)
                          : undefined}
                        aoIniciarArrasto={l.tipo === 'card' && podePlanejar && !pintando
                          ? (modo, e) => iniciarArrasto(l.card, modo, e)
                          : undefined}
                      />
                    )}
                  </div>
                )
              })}

              <GanttDependencias
                setas={setas}
                largura={g.larguraPx}
                altura={alturaCorpo}
                podeRemover={podePlanejar}
                aoRemover={removerDependencia}
              />

              {ligacao && (
                <svg className="absolute top-0 left-0 pointer-events-none z-[25]" width={g.larguraPx} height={alturaCorpo}>
                  <line
                    x1={ligacao.x} y1={ligacao.y} x2={ligacao.xAtual} y2={ligacao.yAtual}
                    className="stroke-indigo-500" strokeWidth={2} strokeDasharray="4 3"
                  />
                </svg>
              )}
            </div>
          </div>
        </div>
      </div>

      <p className="shrink-0 text-[10px] text-muted-foreground">
        {podePlanejar
          ? 'Arraste na linha do card para criar/remarcar datas (grava ao soltar, sem menu) · puxe a flecha de uma barra até outra para ligar · régua/Ctrl navegam os dias · roda = zoom.'
          : 'Arrastar a régua navega os dias · Ctrl = mão · roda = zoom · clique na barra abre o painel.'}
      </p>
    </div>
  )
}

/** Aplica o deslocamento do arrasto sobre as datas originais. */
function aplicarDelta(a: Arrasto): { inicio: string; fim: string } {
  let ini = a.iniDia
  let fim = a.fimDia
  if (a.modo === 'mover') {
    ini = ini === null ? null : ini + a.delta
    fim = fim === null ? null : fim + a.delta
  } else if (a.modo === 'inicio' && ini !== null) {
    ini = ini + a.delta
    // Não deixa o início passar do fim: uma barra invertida não é planejamento,
    // é erro de gesto. O servidor recusaria de qualquer forma.
    if (fim !== null && ini > fim) ini = fim
  } else if (a.modo === 'fim' && fim !== null) {
    fim = fim + a.delta
    if (ini !== null && fim < ini) fim = ini
  }
  return {
    inicio: ini === null ? '' : dataDoDia(ini),
    fim: fim === null ? '' : dataDoDia(fim),
  }
}
