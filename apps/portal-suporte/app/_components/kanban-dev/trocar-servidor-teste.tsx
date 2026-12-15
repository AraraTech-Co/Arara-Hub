'use client'

// =============================================================================
// Trocar o servidor de teste de um card já em teste.
//
// SÓ APARECE nas duas colunas em que o servidor está reservado. Fora delas o
// campo não significa nada. O botão só habilita quando o valor MUDA.
// =============================================================================

import { useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { kanbanDevApi } from '@/lib/api/kanban-dev'
import {
  SERVIDORES_TESTE, ehServidorTeste, labelServidorTeste, travaTeste, trocaMudouAlgo,
} from '@/lib/servidores-teste'

export type CardParaTroca = {
  id: string
  status: string
  environment?: string | null
}

export function TrocarServidorTeste({
  card, cards, podeEditar, aoTrocar,
}: {
  card: CardParaTroca
  cards: { id: string; status: string; environment?: string | null }[]
  podeEditar: boolean
  aoTrocar: () => void
}) {
  const atual = String(card.environment || '')
  const [escolha, setEscolha] = useState(atual)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')

  const opcoes = useMemo(() => {
    const ocupados = new Set<string>()
    for (const c of cards) {
      if (String(c.id) === String(card.id)) continue
      if (!travaTeste(c.status)) continue
      const env = String(c.environment || '').trim()
      if (env) ocupados.add(env)
    }
    return SERVIDORES_TESTE.filter((s) => !ocupados.has(s) || s === atual)
  }, [cards, card.id, atual])

  if (!travaTeste(card.status)) return null

  const mudou = escolha !== atual && ehServidorTeste(escolha)

  async function salvar() {
    if (!mudou || salvando) return
    setSalvando(true)
    setErro('')
    try {
      const r = await kanbanDevApi.trocarServidorTeste(card.id, escolha)
      if (trocaMudouAlgo(r)) aoTrocar()
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não deu para trocar o servidor agora.')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div className="mt-3 rounded-md border border-border p-2.5">
      <label htmlFor="troca-servidor-teste" className="text-xs font-medium text-foreground">
        Servidor de teste
      </label>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Só aparecem servidores livres e o atual. Trocar libera o anterior na hora.
      </p>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <select
          id="troca-servidor-teste"
          value={escolha}
          onChange={(e) => setEscolha(e.target.value)}
          disabled={!podeEditar || salvando}
          className="h-8 min-w-48 rounded-md border border-border bg-background px-2 text-sm disabled:opacity-60"
        >
          {!atual && <option value="">— escolher servidor —</option>}
          {!!atual && !opcoes.includes(atual as (typeof SERVIDORES_TESTE)[number]) && (
            <option value={atual}>{labelServidorTeste(atual)}</option>
          )}
          {opcoes.map((s) => (
            <option key={s} value={s}>{labelServidorTeste(s)}</option>
          ))}
        </select>
        <button
          onClick={salvar}
          disabled={!podeEditar || !mudou || salvando}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-50"
        >
          {salvando && <Loader2 className="w-3 h-3 animate-spin" />}
          Salvar
        </button>
        {!podeEditar && (
          <span className="text-xs text-muted-foreground">Trocar o servidor exige nível developer.</span>
        )}
        {podeEditar && !mudou && (
          <span className="text-xs text-muted-foreground">Nada mudou ainda.</span>
        )}
      </div>
      {erro && (
        <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">{erro}</p>
      )}
    </div>
  )
}
