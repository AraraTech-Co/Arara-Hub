'use client'

// Caixa "Faturamento" da lista "Permissões extras" do Editar membro. Ato
// próprio, fora do Salvar (como "Redefinir senha"): marcar ou desmarcar grava na
// hora na plataforma, e o Salvar do diálogo nunca depende dela. Ela não é um
// grant do Suporte: não entra em FEATURE_GRANTS nem em editGrants. Quem pode
// gravar é a plataforma que decide (dono ou admin do app). Regras em
// lib/acesso-faturamento.ts.

import { useEffect, useState } from 'react'
import { useToast } from '@/hooks/use-toast'
import { arara } from '@/lib/arara/client'
import {
  avisoDeDesativado,
  lerAcesso,
  pedeConfirmacao,
  trocarAcesso,
  type AcessoFaturamento,
} from '@/lib/acesso-faturamento'

export const DESCRICAO_FATURAMENTO =
  'Dá acesso ao app de Faturamento pelo Hub, inclusive emitir nota fiscal em nome da empresa. Grava na hora, fora do Salvar.'

export function AcessoFaturamentoCampo({ membroId, ativo }: { membroId: string; ativo?: boolean }) {
  const { toast } = useToast()
  const [acesso, setAcesso] = useState<AcessoFaturamento>({ estado: 'conferindo' })
  const [salvando, setSalvando] = useState(false)

  useEffect(() => {
    let vivo = true
    setAcesso({ estado: 'conferindo' })
    lerAcesso(arara, membroId).then((a) => { if (vivo) setAcesso(a) })
    return () => { vivo = false }
  }, [membroId])

  if (acesso.estado === 'oculto') return null

  async function trocar(querAcesso: boolean) {
    if (pedeConfirmacao(acesso, querAcesso)) {
      const papel = acesso.estado === 'pronto' ? acesso.papel : ''
      if (!window.confirm(`Esta pessoa é ${papel} do Faturamento. Tirar o acesso mesmo assim?`)) return
    }
    setSalvando(true)
    try {
      const depois = await trocarAcesso(arara, membroId, querAcesso, acesso)
      setAcesso(depois)
      toast({
        title: querAcesso ? 'Acesso ao Faturamento liberado' : 'Acesso ao Faturamento retirado',
      })
    } catch (e) {
      toast({
        title: 'Erro ao mudar o acesso ao Faturamento',
        description: e instanceof Error ? e.message : String(e),
        variant: 'destructive',
      })
      setAcesso(await lerAcesso(arara, membroId))
    } finally {
      setSalvando(false)
    }
  }

  const pronto = acesso.estado === 'pronto'
  const papel = pronto ? acesso.papel : null
  const marcado = pronto && papel !== null
  const aviso = avisoDeDesativado(ativo, acesso)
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
        <span className="block text-sm font-medium text-foreground">
          {papel !== null && papel !== 'user' ? `Faturamento (${papel})` : 'Faturamento'}
        </span>
        <span className="block text-xs text-muted-foreground">{DESCRICAO_FATURAMENTO}</span>
        {acesso.estado === 'conferindo' && (
          <span className="block text-xs text-muted-foreground">Conferindo…</span>
        )}
        {acesso.estado === 'erro' && (
          <span className="block text-xs text-muted-foreground">Não foi possível ler o acesso ao Faturamento.</span>
        )}
        {aviso && <span className="block text-xs text-amber-700 dark:text-amber-400">{aviso}</span>}
      </span>
    </label>
  )
}
