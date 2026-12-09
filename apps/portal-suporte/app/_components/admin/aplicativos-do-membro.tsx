'use client'

// Subseção recolhível "Aplicativos" dentro de "Permissões extras" (Editar
// membro). Começa fechada; as caixas — e com elas as leituras na plataforma,
// uma por app — só montam ao abrir. Cada caixa libera a ENTRADA num app; o papel
// lá dentro continua sendo o que o próprio app dá. Regras em lib/acesso-app.ts.

import { useCallback, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { APLICATIVOS, APPS_SEM_CAIXA, type AcessoAoApp } from '@/lib/acesso-app'
import { AcessoAppCampo } from './acesso-app-campo'

export function AplicativosDoMembro({ membroId, ativo }: { membroId: string; ativo?: boolean }) {
  const [aberto, setAberto] = useState(false)
  const [lidos, setLidos] = useState<Record<string, AcessoAoApp>>({})

  const aoLer = useCallback((slug: string, acesso: AcessoAoApp) => {
    setLidos((antes) => (antes[slug] === acesso ? antes : { ...antes, [slug]: acesso }))
  }, [])

  const prontos = Object.values(lidos).filter((a) => a.estado === 'pronto')
  const marcados = prontos.filter((a) => a.estado === 'pronto' && a.papel !== null).length

  return (
    <div className="pt-1">
      <button
        type="button"
        onClick={() => setAberto((v) => !v)}
        aria-expanded={aberto}
        className="flex w-full items-center gap-1.5 rounded-md py-1 text-left text-sm font-medium text-foreground hover:text-primary"
      >
        {aberto ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        Aplicativos
        {prontos.length > 0 && (
          <span className="text-xs font-normal text-muted-foreground">({marcados} com acesso)</span>
        )}
      </button>
      {aberto && (
        <div className="space-y-1.5 pt-1">
          <p className="text-xs text-muted-foreground">
            Libera a entrada em cada app da plataforma. O que a pessoa pode fazer lá dentro é o papel
            que o próprio app dá.
          </p>
          {APLICATIVOS.map((app) => (
            <AcessoAppCampo key={app.slug} app={app} membroId={membroId} ativo={ativo} aoLer={aoLer} />
          ))}
          <ul className="space-y-0.5 pt-1 text-xs text-muted-foreground">
            {APPS_SEM_CAIXA.map((app) => (
              <li key={app.nome}>
                <span className="font-medium text-foreground">{app.nome}</span>: {app.motivo}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
