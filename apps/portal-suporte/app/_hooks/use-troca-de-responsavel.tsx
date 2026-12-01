'use client'

// Troca de responsável com confirmação: a ficha e a tabela usam o mesmo caminho.
import { useState } from 'react'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { useToast } from '@/hooks/use-toast'
import { ticketsApi } from '@/lib/api/tickets'
import { AVISO_SEM_HISTORICO, perguntaDaTroca, tentarTroca, type Troca } from '@/lib/tickets/atribuicao'

export function useTrocaDeResponsavel(aoTrocar: (troca: Troca) => void) {
  const { toast } = useToast()
  // `pendente` sobrevive ao fechar: o diálogo ainda está na tela enquanto some,
  // e sem ela o texto trocaria de nome no meio.
  const [pendente, setPendente] = useState<Troca | null>(null)
  const [aberto, setAberto] = useState(false)
  const [salvando, setSalvando] = useState(false)

  const executar = async (troca: Troca, confirmado: boolean) => {
    setSalvando(true)
    const d = await tentarTroca(ticketsApi.assign, troca, confirmado)
    setSalvando(false)
    if (d.tipo === 'confirmar') { setPendente(troca); setAberto(true); return }
    setAberto(false)
    if (d.tipo === 'erro') {
      toast({ title: 'Erro ao trocar o responsável', description: d.mensagem, variant: 'destructive' })
      return
    }
    if (d.semHistorico) toast({ title: AVISO_SEM_HISTORICO, variant: 'destructive' })
    aoTrocar(troca)
  }

  const dialogo = (
    <AlertDialog open={aberto} onOpenChange={(abrir) => { if (!abrir && !salvando) setAberto(false) }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{perguntaDaTroca(pendente?.nomeAtual)}</AlertDialogTitle>
          <AlertDialogDescription>A troca fica registrada no histórico do chamado.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={salvando}>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            disabled={salvando}
            onClick={(e) => { e.preventDefault(); if (pendente) void executar(pendente, true) }}
          >
            {salvando ? 'Trocando…' : 'Trocar'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )

  return { trocar: (troca: Troca) => void executar(troca, false), salvando, dialogo }
}
