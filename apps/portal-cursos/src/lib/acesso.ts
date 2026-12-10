/**
 * Quem entra no Aprendizado decide o servidor: a plataforma confere o acesso ao
 * app (membership dada em Membros → Aplicativos, dono ou admin global). A tela
 * só pergunta e mostra o resultado; não olha papel global.
 */
export type Acesso = 'ok' | 'sem_acesso' | 'erro'

export const AVISO_SEM_ACESSO = 'Sem acesso ao Aprendizado. Peça a quem administra a equipe.'
export const AVISO_ERRO_ACESSO = 'Não foi possível conferir seu acesso. Tente de novo.'

export function acessoPeloStatus(status: number): Acesso {
  if (status >= 200 && status < 300) return 'ok'
  if (status === 401 || status === 403) return 'sem_acesso'
  return 'erro'
}

type Buscar = (url: string, init: { headers: Record<string, string> }) => Promise<{ status: number }>

export async function conferirAcesso(buscar: Buscar, url: string, token: string | null): Promise<Acesso> {
  if (!token) return 'sem_acesso'
  try {
    const res = await buscar(url, { headers: { Authorization: `Bearer ${token}` } })
    return acessoPeloStatus(res.status)
  } catch {
    return 'erro'
  }
}
