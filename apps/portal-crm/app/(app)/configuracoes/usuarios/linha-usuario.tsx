'use client'

import { useState } from 'react'
import { arara } from '@/lib/arara'
import { roleBadgeClass, roleLabels } from '@/lib/labels'

/** Nomes reais dos papéis: os rótulos gerais juntam gerente com admin. */
export const PAPEIS = [
  { value: 'leitura', label: 'Somente leitura', efeito: 'Consulta tudo e não grava nada.' },
  { value: 'vendedor', label: 'Vendedor', efeito: 'Cadastra e trabalha os próprios leads e negociações.' },
  { value: 'gerente', label: 'Gerente', efeito: 'Edita e apaga de todos e altera configurações e perfis.' },
  { value: 'admin', label: 'Admin', efeito: 'Acesso total, inclusive trocar o papel dos outros.' },
] as const

const rotulo = (papel: string) => PAPEIS.find((x) => x.value === papel)?.label ?? roleLabels[papel] ?? (papel || 'Sem papel')

type Props = {
  perfil: Record<string, unknown>
  podeTrocar: boolean
  ehVoce: boolean
  aoTrocar: (papel: string, nome: string) => void
  aoFalhar: (mensagem: string) => void
}

export function LinhaUsuario({ perfil, podeTrocar, ehVoce, aoTrocar, aoFalhar }: Props) {
  const atual = String(perfil.role ?? '')
  const nome = String(perfil.fullName || perfil.email || '—')
  const [escolha, setEscolha] = useState(atual)
  const [salvando, setSalvando] = useState(false)
  const mudou = escolha !== atual

  async function salvar() {
    setSalvando(true)
    try {
      const r = await arara.trocarPapel(String(perfil.id), escolha)
      // Só confirma o que o servidor diz que gravou.
      if (r?.role !== escolha) throw new Error('O servidor não confirmou a troca. Recarregue a página.')
      aoTrocar(escolha, nome)
    } catch (e) {
      setEscolha(atual)
      aoFalhar(e instanceof Error ? e.message : 'Não foi possível trocar o papel.')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium truncate">
          {nome}
          {ehVoce ? <span className="text-gray-500 font-normal"> (você)</span> : null}
        </p>
        <p className="text-xs text-gray-500 truncate">{String(perfil.email || '')}</p>
      </div>
      {podeTrocar && !ehVoce ? (
        <div className="flex items-center gap-2">
          <select
            aria-label={`Papel de ${nome}`}
            value={escolha}
            disabled={salvando}
            onChange={(e) => setEscolha(e.target.value)}
            className="h-10 px-3 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            {PAPEIS.some((x) => x.value === atual) ? null : (
              <option value={atual} disabled>{rotulo(atual)}</option>
            )}
            {PAPEIS.map((x) => (
              <option key={x.value} value={x.value}>{x.label}</option>
            ))}
          </select>
          {mudou ? (
            <>
              <button type="button" onClick={salvar} disabled={salvando} className="h-10 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-medium">
                {salvando ? 'Salvando…' : 'Salvar'}
              </button>
              <button type="button" onClick={() => setEscolha(atual)} disabled={salvando} className="h-10 px-3 rounded-lg text-sm text-gray-600 hover:bg-gray-100">
                Cancelar
              </button>
            </>
          ) : null}
        </div>
      ) : (
        <span className={`text-xs px-2 py-0.5 rounded-full ${roleBadgeClass[atual] || 'bg-gray-100 text-gray-700'}`}>
          {rotulo(atual)}
        </span>
      )}
      {mudou ? (
        <p role="status" className="basis-full text-xs text-gray-600">
          De {rotulo(atual)} para {rotulo(escolha)}: {PAPEIS.find((x) => x.value === escolha)?.efeito}
        </p>
      ) : null}
    </div>
  )
}
