// Um mês só pode ser fechado depois que termina, no horário de São Paulo —
// a mesma regra do servidor (POST /month-closures/:month/close recusa antes).

/** 'AAAA-MM' de agora em São Paulo. */
export function mesAtualSaoPaulo(agora = new Date()) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).formatToParts(agora);
  const y = p.find((x) => x.type === 'year')?.value;
  const m = p.find((x) => x.type === 'month')?.value;
  return `${y}-${m}`;
}

/** true quando o mês 'AAAA-MM' já terminou em São Paulo. */
export function mesTerminou(mes, agora = new Date()) {
  return /^\d{4}-\d{2}$/.test(String(mes || '')) && mes < mesAtualSaoPaulo(agora);
}

/** Último dia do mês 'AAAA-MM' como 'DD/MM/AAAA'. */
export function ultimoDiaDoMes(mes) {
  const [y, m] = String(mes).split('-').map(Number);
  const d = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}
