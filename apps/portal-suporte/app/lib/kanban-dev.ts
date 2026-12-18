// =============================================================================
// Kanban Dev — vocabulário do quadro (espelho de leitura das regras do servidor).
//
// A VERDADE mora no servidor (POST /dev/tickets/:id/mover, publicado por
// scripts/kanban-dev-regras.py). Arraste é livre para developer+: campos
// faltantes NÃO bloqueiam o move — a tela mostra "!" cumulativo via
// `pendenciasDoCard` e o painel completa o que falta.
//
// Decisão 7 do plano (docs/plans/plano-kanban-dev-portal-suporte.md): 10 status
// em dado, colunas em menor número na tela — transitórios viravam marcador no
// card, dentro da coluna vizinha. `descartado` fica atrás de filtro.
//
// REVISADO em 01/09/2026, a pedido do Leonardo: `teste_aprovado` ganhou coluna
// própria. O motivo é que ele não é transitório na prática — um card aprovado
// pode esperar dias pela aplicação no cliente, e como marcador dentro de "Em
// Testes" essa fila ficava invisível: quem olhava o quadro via "em teste" onde
// já não havia teste nenhum. `desenvolvimento_finalizado` e `teste_reprovado`
// seguem como marcador, que ali a decisão continua valendo — os dois duram
// minutos e voltam para a mesma mesa.
//
// REVISADO em 14/09/2026 (documentação de melhorias do Cristiano, item 2.6):
// `teste_reprovado` também ganhou coluna própria. Como marcador dentro de "Em
// Desenvolvimento" a reprovação sumia no meio do trabalho novo, e o documento
// pede que ela seja formal e rastreável: ao reprovar, o QA registra motivo,
// comportamento encontrado e esperado. E "Em Revisão" deixou de ser
// obrigatória — Dev Finalizado pode ir direto para Pronto para Teste.
//
// REVISADO em 25/09/2026: coluna Em Revisão removida (redundante com Dev
// Finalizado). Servidores HML removidos 03/12/2026.
//
// REVISADO em 03/12/2026: move soft + pendências cumulativas no card ("!").
// =============================================================================

export type DevStatus =
  | 'no_status'
  | 'backlog'
  | 'em_desenvolvimento'
  | 'pausado'
  | 'desenvolvimento_finalizado'
  | 'pronto_para_teste'
  | 'em_testes'
  | 'teste_reprovado'
  | 'teste_aprovado'
  | 'aplicado_no_cliente'
  | 'descartado'

export const DEV_LABELS: Record<DevStatus, string> = {
  // IDs estáveis; labels mudaram em 15/09/2026: 1ª coluna = Backlog (triagem),
  // 2ª = Aguardando Início (pronto para puxar, com esforço/prazo definido).
  no_status: 'Backlog',
  backlog: 'Aguardando Início',
  em_desenvolvimento: 'Em Desenvolvimento',
  pausado: 'Pausado',
  desenvolvimento_finalizado: 'Dev Finalizado',
  pronto_para_teste: 'Pronto para Teste',
  em_testes: 'Em Testes',
  teste_reprovado: 'Teste Reprovado',
  teste_aprovado: 'Teste Aprovado',
  aplicado_no_cliente: 'Aplicado no Cliente',
  descartado: 'Descartado',
}

/** Colunas da tela; os transitórios restantes agrupam na coluna que os contém. */
export const DEV_COLUNAS: { id: string; titulo: string; statuses: DevStatus[] }[] = [
  { id: 'no_status', titulo: 'Backlog', statuses: ['no_status'] },
  { id: 'backlog', titulo: 'Aguardando Início', statuses: ['backlog'] },
  { id: 'em_desenvolvimento', titulo: 'Em Desenvolvimento', statuses: ['em_desenvolvimento'] },
  // Trabalho começado que parou por uma pendência. Fica ao lado de Em
  // Desenvolvimento porque é dali que o card sai e é para lá que ele volta.
  { id: 'pausado', titulo: 'Pausado', statuses: ['pausado'] },
  { id: 'dev_finalizado', titulo: 'Dev Finalizado', statuses: ['desenvolvimento_finalizado'] },
  { id: 'pronto_para_teste', titulo: 'Pronto p/ Teste', statuses: ['pronto_para_teste'] },
  { id: 'em_testes', titulo: 'Em Testes', statuses: ['em_testes'] },
  // Reprovado espera o dev ler o que falhou e puxar de volta — visível, não
  // escondido dentro da coluna de trabalho.
  { id: 'teste_reprovado', titulo: 'Teste Reprovado', statuses: ['teste_reprovado'] },
  // Fila de espera pela aplicação no cliente. Aprovado NÃO é o fim: o card
  // ainda precisa ir para o cliente, e essa espera é trabalho de alguém.
  { id: 'teste_aprovado', titulo: 'Teste Aprovado', statuses: ['teste_aprovado'] },
  { id: 'aplicado', titulo: 'Aplicado no Cliente', statuses: ['aplicado_no_cliente'] },
]

/** Marcador exibido no card quando o status é transitório dentro da coluna. */
// Vazio desde que `teste_reprovado` ganhou coluna (14/09/2026). Mantido: é o
// lugar certo se outro status transitório voltar a morar dentro de coluna.
export const DEV_MARCADOR: Partial<Record<DevStatus, { texto: string; classe: string }>> = {}

/** Espelho das transições do servidor — para a tela só oferecer o possível. */
export const DEV_TRANSICOES: Record<DevStatus, DevStatus[]> = {
  no_status: ['backlog', 'descartado'],
  backlog: ['em_desenvolvimento', 'descartado'],
  em_desenvolvimento: ['desenvolvimento_finalizado', 'pausado', 'descartado'],
  pausado: ['em_desenvolvimento', 'descartado'],
  desenvolvimento_finalizado: ['pronto_para_teste', 'em_desenvolvimento'],
  pronto_para_teste: ['em_testes', 'em_desenvolvimento'],
  em_testes: ['teste_aprovado', 'teste_reprovado'],
  teste_reprovado: ['em_desenvolvimento'],
  teste_aprovado: ['aplicado_no_cliente'],
  aplicado_no_cliente: [],
  descartado: [],
}

/**
 * O que cada etapa pedia no dialog antigo — textos de declaração e flags
 * ainda úteis no painel. O move em si não bloqueia; ver `pendenciasDoCard`.
 */
export const DEV_EXIGE: Partial<Record<DevStatus, {
  declaracao?: string
  motivo?: boolean
  versao?: boolean
  qa?: boolean
  responsavel?: boolean
  revisor?: boolean
  linkGithub?: boolean
  /** Servidor de teste (Ticket.environment) ao entrar em Pronto p/ Teste. */
  servidorTeste?: boolean
  /** Reprovação estruturada: motivo, encontrado e esperado obrigatórios. */
  reprovacao?: boolean
  /** Ao entrar em Aguardando Início: ASAP | ½ | 1 | 2 | 4+ sprints. */
  esforco?: boolean
}>> = {
  // Aguardando Início: estimar + delegar (checklist cumulativo).
  backlog: { esforco: true, responsavel: true },
  em_desenvolvimento: { responsavel: true },
  pausado: { motivo: true },
  desenvolvimento_finalizado: {
    declaracao: 'Declaro que o código está versionado, as alterações identificadas e os critérios de aceite atendidos.',
    linkGithub: true,
  },
  pronto_para_teste: { servidorTeste: true },
  teste_aprovado: { qa: true, declaracao: 'Declaro que os cenários e critérios de aceite foram validados.' },
  teste_reprovado: { qa: true, reprovacao: true },
  aplicado_no_cliente: { versao: true },
  descartado: { motivo: true },
}

/** Tronco do pipeline — ordem para acumular pendências ao saltar etapas. */
export const ORDEM_PIPELINE: DevStatus[] = [
  'no_status',
  'backlog',
  'em_desenvolvimento',
  'desenvolvimento_finalizado',
  'pronto_para_teste',
  'em_testes',
  'teste_aprovado',
  'aplicado_no_cliente',
]

/** De onde cada ramo lateral “sai” do tronco (para acumular até ali + o ramo). */
const RAMO_SAI_DE: Partial<Record<DevStatus, DevStatus>> = {
  pausado: 'em_desenvolvimento',
  teste_reprovado: 'em_testes',
  descartado: 'no_status', // descarte acumula só o motivo próprio + o que o card já tinha no tronco
}

export type PendenciaId =
  | 'esforco'
  | 'responsavel'
  | 'descricao'
  | 'linkGithub'
  | 'declaracao_dev'
  | 'declaracao_qa'
  | 'reprovacao'
  | 'versao'
  | 'servidorTeste'
  | 'motivo_pausa'
  | 'motivo_descarte'

export type Pendencia = { id: PendenciaId; label: string }

const LABEL: Record<PendenciaId, string> = {
  esforco: 'Estimar esforço',
  responsavel: 'Delegar responsável',
  descricao: 'Preencher descrição',
  linkGithub: 'Informar link do Pull Request',
  declaracao_dev: 'Registrar declaração de conclusão do desenvolvimento',
  declaracao_qa: 'Registrar declaração de aprovação do teste',
  reprovacao: 'Registrar motivo da reprovação',
  versao: 'Informar versão aplicada',
  servidorTeste: 'Escolher servidor de teste',
  motivo_pausa: 'Informar motivo da pausa',
  motivo_descarte: 'Informar motivo do descarte',
}

/** Slugs válidos — espelho de `servidores-teste.ts` (evita import circular na checklist). */
const SERVIDORES_TESTE_CHECK = new Set([
  'sgc-hefler', 'sgc-cris', 'sgc-mayne', 'sgc-will', 'sgc-eron',
])

export type CardPendencias = {
  status: string
  esforco_entrega?: string | null
  assignee?: { id?: string | null } | null
  assigned_to?: string | null
  description?: string | null
  pull_request_url?: string | null
  version?: string | null
  environment?: string | null
  motivo_pausa?: string | null
  declaracoes?: { etapa?: string | null; texto?: string | null }[] | null
  reprovacoes?: { motivo?: string | null; encontrado?: string | null; esperado?: string | null }[] | null
  migrado?: boolean
  /** Pendurado no Projeto: estimativa vive no Roadmap, não no quadro. */
  projeto_id?: string | null
}

function temDeclaracao(card: CardPendencias, etapa: string): boolean {
  return (card.declaracoes || []).some((d) => String(d.etapa || '') === etapa && String(d.texto || '').trim())
}

function temReprovacao(card: CardPendencias): boolean {
  if ((card.reprovacoes || []).some((r) => String(r.motivo || '').trim())) return true
  return temDeclaracao(card, 'teste_reprovado')
}

function temResponsavel(card: CardPendencias): boolean {
  return !!(String(card.assignee?.id || card.assigned_to || '').trim())
}

function temEsforco(card: CardPendencias): boolean {
  return !!String(card.esforco_entrega || '').trim()
}

function temDescricao(card: CardPendencias): boolean {
  return !!String(card.description || '').trim()
}

function temPr(card: CardPendencias): boolean {
  return !!String(card.pull_request_url || '').trim()
}

function temVersao(card: CardPendencias): boolean {
  return !!String(card.version || '').trim()
}

function temServidorTeste(card: CardPendencias): boolean {
  return SERVIDORES_TESTE_CHECK.has(String(card.environment || '').trim())
}

function temMotivoPausa(card: CardPendencias): boolean {
  return !!String(card.motivo_pausa || '').trim() || temDeclaracao(card, 'pausado')
}

function temMotivoDescarte(card: CardPendencias): boolean {
  return temDeclaracao(card, 'descartado')
}

/** Etapas do tronco até `ate` (inclusive), se `ate` estiver no tronco. */
function etapasDoTroncoAte(ate: DevStatus): DevStatus[] {
  const i = ORDEM_PIPELINE.indexOf(ate)
  if (i < 0) return []
  return ORDEM_PIPELINE.slice(0, i + 1)
}

/**
 * Status efetivos cujas exigências entram no checklist do card na coluna atual.
 * Ramos somam o tronco até o ponto de saída + a etapa do ramo.
 * Descartado: só o motivo do descarte + o que o card já cobriu no tronco se
 * alguém saltou (tratamos descarte como acumulando backlog…aplicado? Não —
 * o plano diz: saltar para Aplicado pede tudo até Aplicado. Descartar pede
 * motivo; se o card já passou por etapas, as pendências daquelas etapas
 * continuam até preenchidas — usamos o status atual só para o ramo, e o
 * “máximo atingido” não existe no modelo. Para descarte vindo de qualquer
 * lugar, pedimos motivo_descarte + exigências do tronco até onde o card
 * *estava* não temos. Simplificação alinhada ao pedido: no status atual,
 * acumula exigências de todas as etapas do tronco até o status (ou até a
 * saída do ramo).
 */
function etapasParaChecklist(status: DevStatus): DevStatus[] {
  if (status === 'descartado') {
    // Motivo do descarte + tudo do tronco (salto para descartado a partir do
    // backlog ainda pode ter pulado etapas — o "!" lista o acumulado do tronco
    // inteiro seria excessivo). Pedido: cumulativo conforme evolui. Em
    // descartado, só o motivo do ramo + o que já seria exigido se o card
    // tivesse ficado na última coluna “de trabalho”. Usamos tronco até
    // em_desenvolvimento como base mínima + motivo — na prática o card
    // descartado costuma ter vindo de cedo. Melhor: tronco vazio + motivo,
    // e se faltava esforço/responsável já no status anterior o usuário já
    // via "!". Ao descartar, só motivo.
    return ['descartado']
  }
  const sai = RAMO_SAI_DE[status]
  if (sai) return [...etapasDoTroncoAte(sai), status]
  return etapasDoTroncoAte(status)
}

function exigenciasDaEtapa(etapa: DevStatus, card: CardPendencias): PendenciaId[] {
  switch (etapa) {
    case 'backlog': {
      // Card de projeto: estimativa/data vêm do Roadmap — o quadro não pede esforço.
      const ids: PendenciaId[] = ['responsavel']
      if (!String(card.projeto_id || '').trim()) ids.unshift('esforco')
      return ids
    }
    case 'em_desenvolvimento':
      return ['descricao']
    case 'desenvolvimento_finalizado':
      return ['linkGithub', 'declaracao_dev']
    case 'pronto_para_teste':
      return ['servidorTeste']
    case 'teste_aprovado':
      return ['declaracao_qa']
    case 'teste_reprovado':
      return ['reprovacao']
    case 'aplicado_no_cliente':
      return ['versao']
    case 'pausado':
      return ['motivo_pausa']
    case 'descartado':
      return ['motivo_descarte']
    default:
      return []
  }
}

function preenchida(id: PendenciaId, card: CardPendencias): boolean {
  switch (id) {
    case 'esforco': return temEsforco(card)
    case 'responsavel': return temResponsavel(card)
    case 'descricao': return temDescricao(card)
    case 'linkGithub': return temPr(card)
    case 'declaracao_dev': return temDeclaracao(card, 'desenvolvimento_finalizado') || !!card.migrado
    case 'declaracao_qa': return temDeclaracao(card, 'teste_aprovado') || !!card.migrado
    case 'reprovacao': return temReprovacao(card) || !!card.migrado
    case 'versao': return temVersao(card) || !!card.migrado
    case 'servidorTeste': return temServidorTeste(card) || !!card.migrado
    case 'motivo_pausa': return temMotivoPausa(card)
    case 'motivo_descarte': return temMotivoDescarte(card) || !!card.migrado
    default: return true
  }
}

/**
 * Lista cumulativa do que falta no card para a etapa atual.
 * Vazio = card “completo” para aquela coluna (sem "!").
 */
export function pendenciasDoCard(card: CardPendencias): Pendencia[] {
  const st = String(card.status || 'no_status') as DevStatus
  if (st === 'no_status') return []
  const etapas = etapasParaChecklist(st)
  const ids: PendenciaId[] = []
  const visto = new Set<PendenciaId>()
  for (const etapa of etapas) {
    for (const id of exigenciasDaEtapa(etapa, card)) {
      if (visto.has(id)) continue
      visto.add(id)
      ids.push(id)
    }
  }
  return ids
    .filter((id) => !preenchida(id, card))
    .map((id) => ({ id, label: LABEL[id] }))
}

function dataDoRoadmap(v: unknown): string {
  const s = String(v || '').slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''
}

export function estimadoNoProjeto(card: {
  inicio_planejado?: string | null
  previsao_entrega?: string | null
}): boolean {
  return !!dataDoRoadmap(card.inicio_planejado) && !!dataDoRoadmap(card.previsao_entrega)
}

/** Motivo para o quadro recusar o movimento. Vazio = pode mover. */
export function motivoBloqueioMoveProjeto(
  card: {
    status?: string | null
    projeto_id?: string | null
    inicio_planejado?: string | null
    previsao_entrega?: string | null
    bloqueado_projeto?: boolean | null
  },
  para: string,
): string {
  if (!String(card.projeto_id || '').trim()) return ''
  if (card.bloqueado_projeto) {
    return 'Card bloqueado por dependência no projeto. Desbloqueie no Roadmap antes de mover.'
  }
  if (String(card.status || 'no_status') === 'no_status' && para !== 'descartado' && !estimadoNoProjeto(card)) {
    return 'Card do projeto só sai do Backlog depois de estimado no Roadmap (início e previsão).'
  }
  return ''
}

/** Número exibido no quadro Dev — usa `dev_ticket_number` real quando existir. */
export type CardNumeroDev = {
  ticket_number?: string | null
  dev_ticket_number?: string | null
  devTicketNumber?: string | null
}

export function numeroDevDoCard(card: CardNumeroDev): string {
  return numeroDev(
    card.ticket_number,
    card.dev_ticket_number ?? card.devTicketNumber,
  )
}

export function numeroDev(
  ticketNumber: string | null | undefined,
  devTicketNumber?: string | null,
): string {
  const dev = String(devTicketNumber || '').trim()
  if (dev) return dev
  const n = String(ticketNumber || '').trim()
  if (n.startsWith('DEV-')) return n
  const m = n.match(/(\d+)\s*$/)
  return m ? `DEV-${String(parseInt(m[1], 10)).padStart(5, '0')}` : n || 'DEV-?'
}

/**
 * O card que já ocupa a vaga da pessoa em Em Desenvolvimento, ou null.
 *
 * Um card em desenvolvimento por pessoa (06/11/2026). A regra mora no servidor
 * (`POST /dev/tickets/:id/mover`); esta é a cortesia da tela, para avisar antes
 * de mandar e dizer qual card pausar. Mesma conta do servidor: mesmo
 * responsável, status `em_desenvolvimento`, outro card.
 */
export function cardAtivoDaPessoa<T extends { id: string; status: string; assignee?: { id: string } | null }>(
  cards: T[],
  responsavel: string | null | undefined,
  idDoCard: string,
): T | null {
  const quem = String(responsavel || '').trim()
  if (!quem) return null
  return cards.find((c) =>
    c.id !== idDoCard && c.status === 'em_desenvolvimento' && String(c.assignee?.id || '') === quem,
  ) || null
}

/**
 * O corpo de `POST /tickets/:id/assign` quando a troca vem do seletor de
 * responsável do quadro Dev.
 *
 * `force: true` porque a troca ali é deliberada: sem ele, a rota recusa com
 * 409 ("já atribuído a outro atendente") todo card que já tem dono — e trocar
 * o responsável de um card Dev atribuído não funcionava. A regra de um card em
 * desenvolvimento por pessoa continua valendo: ela é conferida no servidor
 * depois do `force`, e não é dispensada por ele.
 */
export function corpoDaTrocaDeResponsavel(novo: string | null | undefined): { assignee_id: string | null; force: true } {
  return { assignee_id: String(novo || '').trim() || null, force: true }
}
