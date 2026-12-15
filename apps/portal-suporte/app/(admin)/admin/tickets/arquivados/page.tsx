'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { araraFetch } from '@/lib/arara/client'
import { formatDate } from '@/lib/utils'
import { lerFechados, ordenar, idsNoQuadro, filtrar, linkDoChamado, type Fechado } from '@/lib/chamados-arquivados'

/**
 * Chamados arquivados: todos os fechados do quadro de Suporte, com busca.
 * O quadro mostra só os 50 mais recentes; aqui estão todos. Ver
 * lib/chamados-arquivados.ts.
 */
export default function ChamadosArquivadosPage() {
  const [lista, setLista] = useState<Fechado[] | null>(null)
  const [erro, setErro] = useState('')
  const [termo, setTermo] = useState('')

  useEffect(() => {
    lerFechados((url) => araraFetch.get<{ data?: unknown }>(url))
      .then((r) => setLista(ordenar(r)))
      .catch((e) => setErro(e instanceof Error ? e.message : String(e)))
  }, [])

  const noQuadro = useMemo(() => idsNoQuadro(lista || []), [lista])
  const visiveis = useMemo(() => filtrar(lista || [], termo), [lista, termo])
  const arquivados = lista ? Math.max(0, lista.length - noQuadro.size) : 0

  return (
    <div className="flex flex-col gap-4 px-4 py-5 pt-14 lg:pt-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Chamados arquivados</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {lista
              ? `${arquivados} fora do quadro · os ${noQuadro.size} mais recentes ainda aparecem no Kanban`
              : 'Todos os chamados fechados do Kanban de Suporte.'}
          </p>
        </div>
        <Link
          href="/admin/kanban"
          className="rounded-md border border-border px-3 py-1.5 text-xs text-muted-foreground hover:bg-muted"
        >
          Voltar ao Kanban
        </Link>
      </div>

      <input
        type="search"
        value={termo}
        onChange={(e) => setTermo(e.target.value)}
        placeholder="Buscar por número, título, empresa ou e-mail"
        aria-label="Buscar chamados fechados"
        className="w-full max-w-md rounded-md border border-border bg-background px-3 py-2 text-sm"
      />

      {erro && (
        <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm">{erro}</div>
      )}

      {!erro && !lista && <div className="text-sm text-muted-foreground">Carregando os chamados fechados…</div>}

      {lista && (
        <>
          <p className="text-xs text-muted-foreground">
            {visiveis.length} de {lista.length} fechados
          </p>
          {visiveis.length === 0 ? (
            <div className="text-sm text-muted-foreground">Nenhum chamado fechado com essa busca.</div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Número</th>
                    <th className="px-3 py-2 font-medium">Título</th>
                    <th className="px-3 py-2 font-medium">Empresa</th>
                    <th className="px-3 py-2 font-medium">Última atualização</th>
                    <th className="px-3 py-2 font-medium" />
                  </tr>
                </thead>
                <tbody>
                  {visiveis.map((t) => (
                    <tr key={t.id} className="border-t border-border hover:bg-muted/30">
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">
                        <Link href={linkDoChamado(String(t.id))} className="hover:underline">
                          {t.ticket_number || '—'}
                        </Link>
                      </td>
                      <td className="px-3 py-2">
                        <Link href={linkDoChamado(String(t.id))} className="hover:underline">
                          {t.title || 'Sem título'}
                        </Link>
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{t.company_name || '—'}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                        {formatDate(t.updated_at || t.updatedAt || null)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">
                        {noQuadro.has(String(t.id)) ? 'no quadro' : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}
