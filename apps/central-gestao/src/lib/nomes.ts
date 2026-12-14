/** Nomes e formatos que a tela mostra. Sem dependência do Vite: os testes carregam este arquivo direto. */
export type Status = 'para_decidir' | 'em_andamento' | 'aguardando' | 'concluido'
export const STATUS: { id: Status; nome: string }[] = [
  { id: 'para_decidir', nome: 'Para decidir' },
  { id: 'em_andamento', nome: 'Em andamento' },
  { id: 'aguardando', nome: 'Aguardando' },
  { id: 'concluido', nome: 'Concluído' },
]

export type StatusMkt = 'planejado' | 'em_andamento' | 'concluido' | 'cancelado'
export const STATUS_MKT: { id: StatusMkt; nome: string }[] = [
  { id: 'planejado', nome: 'Planejado' },
  { id: 'em_andamento', nome: 'Em andamento' },
  { id: 'concluido', nome: 'Concluído' },
  { id: 'cancelado', nome: 'Cancelado' },
]

export const ORIGENS = [
  { id: 'reuniao', nome: 'Reunião' },
  { id: 'area', nome: 'Área' },
  { id: 'outro', nome: 'Outro' },
]

export const MARCOS = [
  { id: 'adiado', nome: 'Adiado' },
  { id: 'aplicado_no_cliente', nome: 'Aplicado no cliente' },
  { id: 'aceito_pelo_cliente', nome: 'Aceito pelo cliente' },
]

/** Data AAAA-MM-DD → DD/MM/AAAA, sem passar por fuso. */
export function dataBr(d: string | null): string {
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return ''
  return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`
}

export function instanteBr(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })
}

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
/** AAAA-MM → "dezembro de 2026". */
export const nomeMes = (mes: string) => `${MESES[Number(mes.slice(5, 7)) - 1]} de ${mes.slice(0, 4)}`
