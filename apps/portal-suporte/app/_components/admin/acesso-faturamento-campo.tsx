'use client'

// Campo "Faturamento" do Editar membro. Ato próprio, fora do Salvar (como
// "Redefinir senha"): trocar o valor grava na hora na plataforma, e o Salvar
// do diálogo nunca depende dele. Regras em lib/acesso-faturamento.ts.

import { useEffect, useState } from 'react'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import { arara } from '@/lib/arara/client'
import {
  avisoDeDesativado,
  lerAcesso,
  pedeConfirmacao,
  rotuloDoAcesso,
  trocarAcesso,
  type AcessoFaturamento,
} from '@/lib/acesso-faturamento'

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

  async function trocar(valor: string) {
    const querAcesso = valor === 'com'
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
  const aviso = avisoDeDesativado(ativo, acesso)
  return (
    <div className="space-y-1">
      <Label>Faturamento</Label>
      <Select value={pronto ? (papel === null ? 'sem' : 'com') : ''} onValueChange={trocar} disabled={!pronto || salvando}>
        <SelectTrigger>
          <SelectValue placeholder={acesso.estado === 'conferindo' ? 'Conferindo…' : 'Indisponível'} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="sem">Sem acesso</SelectItem>
          <SelectItem value="com">{papel !== null ? rotuloDoAcesso(papel) : 'Com acesso'}</SelectItem>
        </SelectContent>
      </Select>
      {acesso.estado === 'erro' && (
        <p className="text-xs text-muted-foreground">Não foi possível ler o acesso ao Faturamento.</p>
      )}
      {aviso && <p className="text-xs text-amber-700 dark:text-amber-400">{aviso}</p>}
      <p className="text-xs text-muted-foreground">
        Grava na hora, fora do Salvar. Dá acesso ao app de Faturamento pelo Hub.
      </p>
    </div>
  )
}
