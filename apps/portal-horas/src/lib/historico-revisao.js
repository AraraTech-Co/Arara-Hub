// Trilha de revisão de um lançamento (aprovar, ajustar, rejeitar, contestar,
// aceitar a rejeição), gravada pelo servidor em review_history. Lançamento
// antigo, de antes dessa trilha, só tem rejection_history ({ date, reason,
// manager }); nesse caso as rejeições dele viram a trilha.

export const ACOES = Object.freeze({
  APPROVE: 'aprovou',
  ADJUST: 'ajustou',
  REJECT: 'rejeitou',
  CONTEST: 'contestou',
  ACCEPT_REJECTION: 'aceitou a rejeição',
});

/**
 * Lançamento (camelCase ou snake_case) → linhas da trilha em ordem de tempo:
 * [{ at, acao, quem, mensagem }]. `acao` é a chave original (APPROVE, …).
 */
export function linhasDoHistorico(lancamento) {
  const e = lancamento || {};
  const revisao = e.reviewHistory ?? e.review_history;
  const rejeicoes = e.rejectionHistory ?? e.rejection_history;
  let linhas;
  if (Array.isArray(revisao) && revisao.length) {
    linhas = revisao
      .filter((h) => h && typeof h === 'object')
      .map((h) => ({
        at: h.at || null,
        acao: String(h.action || '').toUpperCase() || null,
        quem: h.actorName || h.actor_name || null,
        mensagem: typeof h.message === 'string' && h.message.trim() ? h.message.trim() : null,
      }));
  } else if (Array.isArray(rejeicoes) && rejeicoes.length) {
    linhas = rejeicoes
      .filter((h) => h && typeof h === 'object')
      .map((h) => ({
        at: h.date || null,
        acao: 'REJECT',
        quem: h.manager || null,
        mensagem: typeof h.reason === 'string' && h.reason.trim() ? h.reason.trim() : null,
      }));
  } else {
    linhas = [];
  }
  // Ordenação estável: com o mesmo horário, vale a ordem em que foi gravado.
  return linhas.sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
}
