'use client'

import { useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { kanbanDevApi, type GithubRepo } from '@/lib/api/kanban-dev'

const REPOS: { id: GithubRepo; label: string }[] = [
  { id: 'SGC', label: 'SGC' },
  { id: 'PDV', label: 'PDV' },
  { id: 'SGI', label: 'SGI' },
]

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  ticketId: string
  onDone: (info?: { githubIssueUrl?: string | null; githubSyncError?: string | null }) => void
  onError: (message: string) => void
}

export function EscalarDevDialog({ open, onOpenChange, ticketId, onDone, onError }: Props) {
  const [motivo, setMotivo] = useState('')
  const [repo, setRepo] = useState<GithubRepo | ''>('')
  const [enviando, setEnviando] = useState(false)

  async function confirmar() {
    const m = motivo.trim()
    if (!m) {
      onError('Informe o motivo da escalada.')
      return
    }
    if (!repo) {
      onError('Escolha o produto: SGC, PDV ou SGI.')
      return
    }
    setEnviando(true)
    try {
      const res = await kanbanDevApi.escalar(ticketId, m, repo)
      const card = res?.data?.dev_ticket
      const sync = res?.data?.github_sync
      onOpenChange(false)
      setMotivo('')
      setRepo('')
      onDone({
        githubIssueUrl: (card?.github_issue_url as string | undefined) || (sync?.issue_url as string | undefined) || null,
        githubSyncError: (sync?.error as string | undefined) || (card?.github_sync_error as string | undefined) || null,
      })
    } catch (err: any) {
      onError(err?.message ?? 'Tente novamente.')
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!enviando) onOpenChange(v) }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Escalar para o Dev</DialogTitle>
          <DialogDescription>
            Cria um card no Kanban Dev do Portal e uma Issue no GitHub (Project Kanban Dev).
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1">
          <div>
            <label className="text-xs font-medium uppercase text-muted-foreground">Produto / repositório</label>
            <div className="mt-1.5 flex gap-2">
              {REPOS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  disabled={enviando}
                  onClick={() => setRepo(r.id)}
                  className={`flex-1 rounded-md border px-2 py-2 text-sm font-medium transition-colors ${
                    repo === r.id
                      ? 'border-status-pending-dev-bd bg-status-pending-dev text-status-pending-dev-fg'
                      : 'bg-background hover:bg-muted'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="escalar-dev-motivo" className="text-xs font-medium uppercase text-muted-foreground">
              Motivo
            </label>
            <textarea
              id="escalar-dev-motivo"
              value={motivo}
              disabled={enviando}
              onChange={(e) => setMotivo(e.target.value)}
              rows={4}
              placeholder="É o que o Dev vai ler primeiro…"
              className="mt-1.5 w-full rounded-md border bg-background px-3 py-2 text-sm"
            />
          </div>
        </div>

        <DialogFooter>
          <button
            type="button"
            disabled={enviando}
            onClick={() => onOpenChange(false)}
            className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={enviando || !motivo.trim() || !repo}
            onClick={confirmar}
            className="rounded-md border border-status-pending-dev-bd bg-status-pending-dev px-3 py-1.5 text-sm font-medium text-status-pending-dev-fg disabled:opacity-50"
          >
            {enviando ? 'Escalando…' : 'Escalar'}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
