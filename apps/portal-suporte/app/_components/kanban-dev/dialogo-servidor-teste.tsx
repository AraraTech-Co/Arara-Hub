'use client'

// =============================================================================
// Diálogo só-máquina ao entrar em Pronto p/ Teste (soft-move nas demais colunas).
// =============================================================================

import { useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import {
  SERVIDORES_TESTE, ehServidorTeste, labelServidorTeste, travaTeste,
} from '@/lib/servidores-teste'

export type CardParaEscolha = {
  id: string
  ticket_number?: string | null
  title?: string | null
  environment?: string | null
}

export function DialogoServidorTeste({
  card,
  cards,
  salvando,
  erro,
  onFechar,
  onConfirmar,
}: {
  card: CardParaEscolha
  cards: { id: string; status: string; environment?: string | null }[]
  salvando?: boolean
  erro?: string
  onFechar: () => void
  onConfirmar: (environment: string) => void
}) {
  const livres = useMemo(() => {
    const ocupados = new Set<string>()
    for (const c of cards) {
      if (String(c.id) === String(card.id)) continue
      if (!travaTeste(c.status)) continue
      const env = String(c.environment || '').trim()
      if (env) ocupados.add(env)
    }
    const atual = String(card.environment || '').trim()
    return SERVIDORES_TESTE.filter((s) => !ocupados.has(s) || s === atual)
  }, [cards, card.id, card.environment])

  const [escolha, setEscolha] = useState(() => {
    const atual = String(card.environment || '')
    return ehServidorTeste(atual) && livres.includes(atual) ? atual : ''
  })

  const pode = ehServidorTeste(escolha)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-lg border border-border bg-background p-4 shadow-lg">
        <h2 className="text-base font-semibold text-foreground">Servidor de teste</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Em qual máquina o código está para teste?
          {card.ticket_number ? (
            <>
              {' '}
              <span className="font-mono font-medium text-foreground">{card.ticket_number}</span>
            </>
          ) : null}
        </p>

        <label htmlFor="escolha-servidor-teste" className="mt-4 block text-sm font-medium text-foreground">
          Máquina *
        </label>
        <select
          id="escolha-servidor-teste"
          value={escolha}
          onChange={(e) => setEscolha(e.target.value)}
          disabled={salvando}
          className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm disabled:opacity-60"
        >
          <option value="">— escolher servidor —</option>
          {livres.map((s) => (
            <option key={s} value={s}>{labelServidorTeste(s)}</option>
          ))}
        </select>
        {livres.length === 0 && (
          <p className="mt-2 text-xs text-muted-foreground">
            Todos os servidores de teste estão ocupados. Liberte um saindo de Pronto p/ Teste ou Em Testes.
          </p>
        )}

        {erro && (
          <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">{erro}</p>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onFechar}
            disabled={salvando}
            className="h-9 rounded-md border border-border px-3 text-sm hover:bg-muted disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => { if (pode) onConfirmar(escolha) }}
            disabled={!pode || salvando}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
          >
            {salvando && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Confirmar
          </button>
        </div>
      </div>
    </div>
  )
}
