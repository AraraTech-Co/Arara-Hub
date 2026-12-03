import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ACOES, linhasDoHistorico } from '../lib/historico-revisao.js';

/** "Histórico (n)" recolhível com a trilha de revisão de um lançamento. */
export default function HistoricoRevisao({ lancamento, className = '' }) {
  const { t, i18n } = useTranslation();
  const [aberto, setAberto] = useState(false);
  const linhas = linhasDoHistorico(lancamento);
  if (!linhas.length) return null;
  const locale = i18n.language?.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en-US';
  const quando = (iso) => {
    const d = iso ? new Date(iso) : null;
    return d && !Number.isNaN(d.getTime())
      ? d.toLocaleString(locale, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      : '—';
  };
  const cor = (acao) =>
    acao === 'APPROVE' || acao === 'ADJUST'
      ? 'text-emerald-700'
      : acao === 'REJECT'
        ? 'text-red-700'
        : acao === 'CONTEST'
          ? 'text-amber-700'
          : 'text-ink';
  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => setAberto((v) => !v)}
        aria-expanded={aberto}
        className="block text-left text-xs font-medium text-ink-muted underline decoration-dotted underline-offset-4 hover:text-ink"
      >
        {aberto
          ? t('historicoRevisao.ocultar', { defaultValue: 'Ocultar histórico' })
          : t('historicoRevisao.ver', { defaultValue: 'Histórico ({{n}})', n: linhas.length })}
      </button>
      {aberto && (
        <ol className="mt-2 space-y-1 border-l border-gray-200 pl-3 text-xs">
          {linhas.map((l, i) => (
            <li key={i}>
              <span className="tabular-nums text-ink-muted">{quando(l.at)}</span>{' '}
              <span className="font-medium text-ink">{l.quem || '—'}</span>{' '}
              <span className={`font-medium ${cor(l.acao)}`}>
                {t(`historicoRevisao.acao.${l.acao}`, { defaultValue: ACOES[l.acao] || l.acao || '—' })}
              </span>
              {l.mensagem && <span className="text-ink-muted">: “{l.mensagem}”</span>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
