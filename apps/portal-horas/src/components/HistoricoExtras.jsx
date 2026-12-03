import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, getErrorMessage } from '../api/client.js';
import { HourTypeBadge } from './hour-type/HourTypeBadge.jsx';

const TIPOS_EXTRA = new Set(['EXTRA', 'BIP_ATTENDANCE']);

function mesAnterior(ym) {
  const [y, m] = String(ym).split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
}
function hhmm(min) {
  const m = Math.max(0, Math.round(Number(min) || 0));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}
const soma2 = (a, b) => Math.round(((Number(a) || 0) + (Number(b) || 0)) * 100) / 100;

/**
 * Histórico de horas extras e atendimentos de uma pessoa: o mês selecionado no
 * Financeiro e o anterior. Os valores vêm do próprio Financeiro (mesma regra,
 * inclusive o congelado de mês fechado); a lista, dos lançamentos do mês.
 */
export default function HistoricoExtras({ userId, fullName, month, onClose, moneyFmt, numFmt }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language?.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en-US';
  const meses = useMemo(() => [month, mesAnterior(month)], [month]);
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');

  useEffect(() => {
    let cancelado = false;
    setDados(null);
    setErro('');
    (async () => {
      try {
        const [feriadosRes, ...porMes] = await Promise.all([
          api.get('/api/holidays').catch(() => ({ data: [] })),
          ...meses.map(async (m) => {
            const [fin, lanc] = await Promise.all([
              api.get('/api/finance/investment-calculator', { params: { month: m } }),
              api.get('/api/hour-entries', { params: { user_id: userId, month: m, limit: 5000 } }),
            ]);
            const linha = (fin.data?.rows || []).find((r) => String(r.userId) === String(userId)) || null;
            const lista = (Array.isArray(lanc.data) ? lanc.data : [])
              .filter((e) => TIPOS_EXTRA.has(e.hourType))
              .sort((a, b) =>
                String(a.date).localeCompare(String(b.date)) || String(a.startTime || '').localeCompare(String(b.startTime || '')),
              );
            return { month: m, linha, congelado: fin.data?.congelado || null, lista };
          }),
        ]);
        const feriados = new Set(
          (Array.isArray(feriadosRes.data) ? feriadosRes.data : []).map((h) => String(h.date || '').slice(0, 10)),
        );
        if (!cancelado) setDados({ feriados, porMes });
      } catch (e) {
        if (!cancelado) setErro(getErrorMessage(e));
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [userId, meses]);

  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const nomeMes = (ym) => {
    const [y, m] = ym.split('-').map(Number);
    const s = new Date(y, m - 1, 1).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  };
  const dia = (iso) => {
    const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit' });
  };
  const marcaDia = (iso) => {
    const d = String(iso).slice(0, 10);
    if (dados?.feriados.has(d)) return t('finance.historico.feriado', { defaultValue: 'Feriado' });
    const [y, m, dd] = d.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, dd)).getUTCDay();
    return dow === 0 || dow === 6 ? t('finance.historico.fimDeSemana', { defaultValue: 'Fim de semana' }) : '';
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={t('finance.historico.titulo', { defaultValue: 'Histórico de horas extras' })}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="max-h-[88vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-ink">
              {t('finance.historico.titulo', { defaultValue: 'Histórico de horas extras' })}
            </h2>
            <p className="text-sm text-ink-muted">
              {fullName} · {t('finance.historico.periodo', { defaultValue: '{{de}} e {{ate}}', de: nomeMes(meses[1]), ate: nomeMes(meses[0]) })}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('finance.historico.fechar', { defaultValue: 'Fechar' })}
            className="rounded-lg p-1.5 text-ink-muted hover:bg-gray-100"
          >
            <X size={18} />
          </button>
        </div>

        {erro && <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{erro}</p>}
        {!dados && !erro && (
          <p className="mt-4 text-sm text-ink-muted">{t('finance.loading')}</p>
        )}

        {dados?.porMes.map(({ month: m, linha, congelado, lista }) => {
          const c = linha?.cct;
          const cem = c ? soma2(c.excedenteValue, c.fimDeSemanaValue) : 0;
          const cemMin = c ? (c.excedenteMinutes || 0) + (c.fimDeSemanaMinutes || 0) : 0;
          return (
            <section key={m} className="mt-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-gray-200 pb-2">
                <h3 className="font-semibold text-ink">{nomeMes(m)}</h3>
                {congelado && (
                  <span className="text-xs text-ink-muted">
                    {t('finance.historico.congelado', { defaultValue: 'Valores do fechamento do mês' })}
                  </span>
                )}
              </div>

              {!linha ? (
                <p className="mt-2 text-sm text-ink-muted">
                  {t('finance.historico.semLinha', { defaultValue: 'Sem dados do Financeiro para esta pessoa neste mês.' })}
                </p>
              ) : (
                <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
                  {c ? (
                    <>
                      <div className="rounded-lg border border-gray-200 px-3 py-2">
                        <div className="text-xs text-ink-muted">{t('finance.historico.he75', { defaultValue: 'Horas 75%' })}</div>
                        <div className="font-semibold tabular-nums text-ink">{moneyFmt.format(c.faixaValue)}</div>
                        <div className="text-xs tabular-nums text-ink-muted">
                          {hhmm(c.faixaMinutes)} · {numFmt.format((c.faixaMinutes || 0) / 60)} h
                        </div>
                      </div>
                      <div className="rounded-lg border border-gray-200 px-3 py-2">
                        <div className="text-xs text-ink-muted">{t('finance.historico.he100', { defaultValue: 'Horas 100%' })}</div>
                        <div className="font-semibold tabular-nums text-ink">{moneyFmt.format(cem)}</div>
                        <div className="text-xs tabular-nums text-ink-muted">
                          {hhmm(cemMin)} · {numFmt.format(cemMin / 60)} h
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="rounded-lg border border-gray-200 px-3 py-2 sm:col-span-2">
                      <div className="text-xs text-ink-muted">{t('finance.col.extraAttH')}</div>
                      <div className="font-semibold tabular-nums text-ink">{moneyFmt.format(linha.extraAndAttendanceValue)}</div>
                      <div className="text-xs tabular-nums text-ink-muted">{numFmt.format(linha.extraAndAttendanceHours)} h</div>
                    </div>
                  )}
                  <div className="rounded-lg border border-gray-200 px-3 py-2">
                    <div className="text-xs text-ink-muted">
                      {t('finance.historico.pendente', { defaultValue: 'Aguardando aprovação' })}
                    </div>
                    <div className="font-semibold tabular-nums text-ink">{moneyFmt.format(linha.pendingIncrementalCost || 0)}</div>
                    <div className="text-xs text-ink-muted">
                      {t('finance.historico.pendenteNota', { defaultValue: 'não entra nos valores ao lado' })}
                    </div>
                  </div>
                </div>
              )}

              {lista.length === 0 ? (
                <p className="mt-3 text-sm text-ink-muted">
                  {t('finance.historico.semLancamentos', { defaultValue: 'Nenhuma hora extra ou atendimento lançado neste mês.' })}
                </p>
              ) : (
                <div className="mt-3 overflow-x-auto rounded-lg border border-gray-200">
                  <table className="w-full min-w-[520px] border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-ink-muted">
                        <th className="px-3 py-2">{t('finance.historico.data', { defaultValue: 'Data' })}</th>
                        <th className="px-3 py-2">{t('finance.historico.tipo', { defaultValue: 'Tipo' })}</th>
                        <th className="px-3 py-2">{t('finance.historico.horario', { defaultValue: 'Horário' })}</th>
                        <th className="px-3 py-2 text-right">{t('finance.historico.duracao', { defaultValue: 'Duração' })}</th>
                        <th className="px-3 py-2">{t('finance.historico.status', { defaultValue: 'Status' })}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lista.map((e) => (
                        <tr key={e.id} className="border-b border-gray-100 last:border-0">
                          <td className="whitespace-nowrap px-3 py-2">
                            {dia(e.date)}
                            {marcaDia(e.date) && (
                              <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted">
                                {marcaDia(e.date)}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <HourTypeBadge type={e.hourType} compact />
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                            {e.startTime && e.endTime ? `${e.startTime} – ${e.endTime}` : '—'}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">{hhmm(e.durationMinutes)}</td>
                          <td className="px-3 py-2">
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                                e.status === 'APPROVED' || e.status === 'ADJUSTED'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : e.status === 'PENDING'
                                    ? 'bg-amber-100 text-amber-800'
                                    : e.status === 'REJECTED'
                                      ? 'bg-red-100 text-red-800'
                                      : 'bg-gray-100 text-gray-800'
                              }`}
                            >
                              {t(`dashboard.entryStatus.${e.status}`, { defaultValue: e.status })}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
