// Aviso ao time escolhido (PRD v3, item 4, 03/12/2026).
//
// Chamado aberto sem responsável e com time: o servidor toca o sino dos
// membros ativos do time, menos quem abriu. Com responsável, quem avisa é a
// atribuição, como antes. Time sem ninguém para avisar: o sino vai para quem
// abriu (decisão de 03/12), e o histórico registra isso.

/** O wizard pede o aviso só com time escolhido e sem responsável. */
export function deveAvisarTime(teamId: string | null | undefined, assignedTo: string | null | undefined): boolean {
  const time = String(teamId ?? '').trim();
  const resp = String(assignedTo ?? '').trim();
  const temTime = time !== '' && time !== 'none';
  const temResponsavel = resp !== '' && resp !== 'none-unassigned';
  return temTime && !temResponsavel;
}

type DetalheDoAviso = {
  time?: unknown;
  enviados?: unknown;
  falhas?: unknown;
  leitura_falhou?: unknown;
  quem_abriu?: unknown;
};

const pessoas = (n: number) => (n === 1 ? '1 pessoa' : `${n} pessoas`);

/** Texto do evento "Time avisado" no histórico do chamado. */
export function textoDoAvisoAoTime(d: DetalheDoAviso | null | undefined): string {
  const time = d && typeof d.time === 'string' && d.time.trim() ? d.time.trim() : 'Time';
  const enviados = Number(d?.enviados) || 0;
  const falhas = Number(d?.falhas) || 0;
  if (d?.leitura_falhou === true) return `${time}: não foi possível ler os membros`;
  if (enviados === 0 && falhas === 0) {
    // Ninguém no time: o sino vai para quem abriu (03/12). Evento antigo não tem o campo.
    if (d?.quem_abriu === 'avisado') return `${time}: ninguém no time, avisado quem abriu`;
    if (d?.quem_abriu === 'falhou') return `${time}: ninguém no time, e o aviso a quem abriu falhou`;
    return `${time}: ninguém para avisar`;
  }
  const partes = [`${time} (${pessoas(enviados)})`];
  if (falhas > 0) partes.push(`${falhas === 1 ? '1 aviso falhou' : `${falhas} avisos falharam`}`);
  return partes.join(', ');
}
