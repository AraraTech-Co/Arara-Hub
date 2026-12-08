'use client'

// Caixa de um app na subseção "Aplicativos" de "Permissões extras" (Editar
// membro). Ato próprio, fora do Salvar (como "Redefinir senha"): marcar ou
// desmarcar grava na hora a membership na plataforma, e o Salvar do diálogo
// nunca depende dela. Não é um grant do Suporte: não entra em FEATURE_GRANTS
// nem em editGrants. Quem pode gravar é a plataforma que decide (dono ou admin
// do app). Regras em lib/acesso-app.ts.

import { useEffect, useState } from 'react'
import { useToast } from '@/hooks/use-toast'
import { arara } from '@/lib/arara/client'
import {
  avisoDeDesativado,
  lerAcesso,
  pedeConfirmacao,
  tituloDaCaixa,
  trocarAcesso,
  type AcessoAoApp,
  type Aplicativo,
} from '@/lib/acesso-app'

export function AcessoAppCampo({
  app,
  membroId,
  ativo,
  aoLer,
}: {
  app: Aplicativo
  membroId: string
  ativo?: boolean
  /** Avisa a subseção do estado lido, para ela contar as caixas marcadas. */
  aoLer?: (slug: string, acesso: AcessoAoApp) => void
}) {
  const { toast } = useToast()
  const [acesso, setAcesso] = useState<AcessoAoApp>({ estado: 'conferindo' })
  const [salvando, setSalvando] = useState(false)

  useEffect(() => {
    let vivo = true
    setAcesso({ estado: 'conferindo' })
    lerAcesso(arara, app.slug, membroId).then((a) => { if (vivo) setAcesso(a) })
    return () => { vivo = false }
  }, [app.slug, membroId])

  useEffect(() => { aoLer?.(app.slug, acesso) }, [aoLer, app.slug, acesso])

  if (acesso.estado === 'oculto') return null

  async function trocar(querAcesso: boolean) {
    if (pedeConfirmacao(acesso, querAcesso)) {
      const papel = acesso.estado === 'pronto' ? acesso.papel : ''
      if (!window.confirm(`Esta pessoa é ${papel} do ${app.nome}. Tirar o acesso mesmo assim?`)) return
    }
    setSalvando(true)
    try {
      const depois = await trocarAcesso(arara, app.slug, membroId, querAcesso, acesso)
      setAcesso(depois)
      toast({
        title: querAcesso ? `Acesso ao ${app.nome} liberado` : `Acesso ao ${app.nome} retirado`,
      })
    } catch (e) {
      toast({
        title: `Erro ao mudar o acesso ao ${app.nome}`,
        description: e instanceof Error ? e.message : String(e),
        variant: 'destructive',
      })
      setAcesso(await lerAcesso(arara, app.slug, membroId))
    } finally {
      setSalvando(false)
    }
  }

  const pronto = acesso.estado === 'pronto'
  const papel = pronto ? acesso.papel : null
  const marcado = pronto && papel !== null
  const aviso = avisoDeDesativado(ativo, acesso, app.nome)
  return (
    <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border p-2.5 hover:bg-muted/50 has-[:checked]:border-primary has-[:checked]:bg-primary/5">
      <input
        type="checkbox"
        checked={marcado}
        disabled={!pronto || salvando}
        onChange={(e) => trocar(e.target.checked)}
        className="mt-0.5 h-4 w-4 accent-[var(--primary)]"
      />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-foreground">{tituloDaCaixa(app.nome, papel)}</span>
        <span className="block text-xs text-muted-foreground">{app.descricao}</span>
        {acesso.estado === 'conferindo' && (
          <span className="block text-xs text-muted-foreground">Conferindo…</span>
        )}
        {acesso.estado === 'erro' && (
          <span className="block text-xs text-muted-foreground">Não foi possível ler o acesso ao {app.nome}.</span>
        )}
        {aviso && <span className="block text-xs text-amber-700 dark:text-amber-400">{aviso}</span>}
      </span>
    </label>
  )
}
