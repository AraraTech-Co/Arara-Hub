'use client'

// Uma linha do Gantt — nas duas metades. A ESQUERDA (nome + span de datas) e a
// DIREITA (barra) são renderizadas separadamente mas precisam ter exatamente a
// mesma altura e a mesma ordem, senão o nome deixa de corresponder à barra.

import { useEffect, useState } from 'react'
import { TriangleAlert, Lock } from 'lucide-react'
import type { LinhaGantt } from '@/hooks/use-gantt-datas'
import { DEV_LABELS, numeroDev, type DevStatus } from '@/lib/kanban-dev'
import { dataBR, dataCal, hojeCal } from '@/lib/projetos'
import { dataDoDia, diaDe } from '@/lib/projetos-datas'
import type { CardDoProjeto } from '@/lib/api/projetos'

/** Duas linhas: título + inputs de data. Fases usam a mesma altura. */
export const ALTURA_LINHA = 52

export function GanttNome({
  linha,
  onAbrir,
  podeEditarDatas,
  onSalvarDatas,
  salvando,
}: {
  linha: LinhaGantt
  onAbrir?: () => void
  podeEditarDatas?: boolean
  onSalvarDatas?: (card: CardDoProjeto, inicio: string, fim: string) => void
  salvando?: boolean
}) {
  if (linha.tipo === 'fase') {
    return (
      <div
        className="flex items-center gap-2 px-3 border-b border-border bg-muted/40"
        style={{ height: ALTURA_LINHA }}
      >
        <span className="text-xs font-semibold text-foreground truncate">{linha.fase.nome}</span>
        <span className="text-[10px] text-muted-foreground shrink-0">
          {linha.fase.total_cards || 0} card(s)
        </span>
      </div>
    )
  }

  const c = linha.card
  const etapa = DEV_LABELS[c.status as DevStatus] || c.status || ''
  return (
    <div
      className="flex flex-col justify-center gap-0.5 px-3 pl-5 border-b border-border"
      style={{ height: ALTURA_LINHA }}
    >
      <div className="flex items-center gap-1.5 min-w-0">
        <button
          type="button"
          onClick={onAbrir}
          className="font-mono text-[10px] text-indigo-600 dark:text-indigo-400 hover:underline shrink-0"
          title="Abrir card"
        >
          {numeroDev(c.ticket_number)}
        </button>
        <button
          type="button"
          onClick={onAbrir}
          className="text-xs text-foreground truncate flex-1 min-w-0 text-left hover:underline"
          title={c.title || 'Abrir card'}
        >
          {c.title}
        </button>
        {etapa && (
          <span
            className="max-w-[6.5rem] truncate rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground shrink-0"
            title={`Etapa no Kanban Dev: ${etapa}`}
          >
            {etapa}
          </span>
        )}
        {linha.bloqueado && <Lock className="w-3 h-3 text-red-500 shrink-0" />}
      </div>
      <SpanDatas
        card={c}
        podeEditar={!!podeEditarDatas && !!onSalvarDatas}
        salvando={salvando}
        onSalvar={onSalvarDatas}
        onAbrir={onAbrir}
      />
    </div>
  )
}

/** Início → fim na própria linha — sem abrir o diálogo só para marcar o span. */
function SpanDatas({
  card,
  podeEditar,
  salvando,
  onSalvar,
  onAbrir,
}: {
  card: CardDoProjeto
  podeEditar: boolean
  salvando?: boolean
  onSalvar?: (card: CardDoProjeto, inicio: string, fim: string) => void
  onAbrir?: () => void
}) {
  const [inicio, setInicio] = useState(dataCal(card.inicio_planejado))
  const [fim, setFim] = useState(dataCal(card.previsao_entrega))

  useEffect(() => {
    setInicio(dataCal(card.inicio_planejado))
    setFim(dataCal(card.previsao_entrega))
  }, [card.id, card.inicio_planejado, card.previsao_entrega])

  function tentarSalvar(proxIni: string, proxFim: string) {
    if (!onSalvar || !podeEditar) return
    if (!proxIni || !proxFim) return
    if (proxFim < proxIni) return
    const atualIni = dataCal(card.inicio_planejado)
    const atualFim = dataCal(card.previsao_entrega)
    if (proxIni === atualIni && proxFim === atualFim) return
    onSalvar(card, proxIni, proxFim)
  }

  function mudarInicio(v: string) {
    setInicio(v)
    // Se só tem início e ainda não tem fim, sugere +7 dias — o span mínimo útil.
    let proxFim = fim
    if (v && !fim) {
      const d = diaDe(v)
      if (d !== null) {
        proxFim = dataDoDia(d + 6)
        setFim(proxFim)
      }
    }
    tentarSalvar(v, proxFim)
  }

  function mudarFim(v: string) {
    setFim(v)
    tentarSalvar(inicio, v)
  }

  function semanaAPartirDeHoje() {
    const ini = hojeCal()
    const d = diaDe(ini)
    if (d === null) return
    const f = dataDoDia(d + 6)
    setInicio(ini)
    setFim(f)
    onSalvar?.(card, ini, f)
  }

  if (!podeEditar) {
    const sem = !inicio && !fim
    return (
      <button
        type="button"
        onClick={onAbrir}
        className={`text-left text-[10px] truncate ${
          sem ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground hover:text-foreground'
        }`}
      >
        {sem ? 'sem data — abrir card' : `${dataBR(inicio)} → ${dataBR(fim)}`}
      </button>
    )
  }

  return (
    <div className="flex items-center gap-1 min-w-0">
      <input
        type="date"
        value={inicio}
        disabled={salvando}
        onChange={(e) => mudarInicio(e.target.value)}
        onBlur={() => tentarSalvar(inicio, fim)}
        aria-label={`Início de ${numeroDev(card.ticket_number)}`}
        className="h-6 w-[7.25rem] shrink-0 rounded border border-border bg-background px-1 text-[10px] text-foreground disabled:opacity-50"
      />
      <span className="text-[10px] text-muted-foreground shrink-0">→</span>
      <input
        type="date"
        value={fim}
        disabled={salvando}
        onChange={(e) => mudarFim(e.target.value)}
        onBlur={() => tentarSalvar(inicio, fim)}
        aria-label={`Fim de ${numeroDev(card.ticket_number)}`}
        className="h-6 w-[7.25rem] shrink-0 rounded border border-border bg-background px-1 text-[10px] text-foreground disabled:opacity-50"
      />
      {!inicio && !fim && (
        <button
          type="button"
          disabled={salvando}
          onClick={semanaAPartirDeHoje}
          className="shrink-0 h-6 px-1.5 rounded border border-amber-500/40 text-[10px] font-medium text-amber-700 dark:text-amber-400 hover:bg-amber-500/10 disabled:opacity-50"
          title="Marca hoje → +6 dias"
        >
          7d
        </button>
      )}
      {inicio && fim && fim < inicio && (
        <span className="text-[10px] text-red-600 dark:text-red-400 shrink-0">fim &lt; início</span>
      )}
    </div>
  )
}

/** O texto que aparece ao passar o mouse na barra — é onde estão os números. */
export function tituloDaBarra(linha: LinhaGantt): string {
  if (linha.tipo === 'fase') {
    return `${linha.fase.nome} · ${linha.fase.progresso || 0}%`
  }
  const c = linha.card
  const partes = [
    `${numeroDev(c.ticket_number)} — ${c.title || ''}`,
    `Status: ${DEV_LABELS[c.status as DevStatus] || c.status}`,
    `${dataBR(c.inicio_planejado)} → ${dataBR(c.previsao_entrega)}`,
    `Progresso: ${c.progresso_efetivo || 0}%`,
  ]
  if (c.atrasado) partes.push('ATRASADO')
  if (linha.bloqueado) partes.push('BLOQUEADO por dependência')
  return partes.join('\n')
}

export function AvisoSemData({ quantos }: { quantos: number }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
      <TriangleAlert className="w-3.5 h-3.5 mt-0.5 shrink-0" />
      <span>
        {quantos} card(s) sem datas — preencha início → fim na coluna da esquerda (ou use
        {' '}<strong className="font-medium">7d</strong>) para estimar. No Backlog, o card só vai
        para Aguardando Início depois disso.
      </span>
    </div>
  )
}
