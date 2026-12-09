import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { format } from 'date-fns';
import { useTranslation } from 'react-i18next';
import { api, getErrorMessage } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { fetchAdminIds } from '../lib/team.js';
import FechamentoMes from '../components/FechamentoMes.jsx';
import HistoricoExtras from '../components/HistoricoExtras.jsx';
import { AVISO_CADASTRO_INCOMPLETO, cadastroIncompleto } from '../lib/cadastro-incompleto.js';

function currentMonthYm() {
  return format(new Date(), 'yyyy-MM');
}

function shiftMonthYm(ym, delta) {
  const [y, m] = String(ym).split('-').map(Number);
  return format(new Date(y, (m || 1) - 1 + delta, 1), 'yyyy-MM');
}

/** Minutos inteiros → HH:MM (a duração exata, sem hora decimal). */
function hhmm(minutos) {
  const m = Math.max(0, Math.round(Number(minutos) || 0));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

/** Minutos inteiros → hora decimal (minutos ÷ 60), o formato da folha. */
function horasDecimais(minutos) {
  return Math.max(0, Math.round(Number(minutos) || 0)) / 60;
}

export default function Finance() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const semCadastro = cadastroIncompleto(user);
  const [month, setMonth] = useState(currentMonthYm);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [adminIds, setAdminIds] = useState(() => new Set());
  const [recarga, setRecarga] = useState(0);
  const [historico, setHistorico] = useState(null); // { userId, fullName }

  const moneyFmt = useMemo(() => {
    const locale = i18n.language?.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en-US';
    return new Intl.NumberFormat(locale, { style: 'currency', currency: 'BRL' });
  }, [i18n.language]);

  const numFmt = useMemo(() => {
    const locale = i18n.language?.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en-US';
    return new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }, [i18n.language]);

  useEffect(() => {
    let cancelled = false;
    if (semCadastro) {
      setData(null);
      setError('');
      setLoading(false);
      return () => {
        cancelled = true;
      };
    }
    (async () => {
      setLoading(true);
      setError('');
      try {
        const params = { month };
        const [res, ids] = await Promise.all([
          api.get('/api/finance/investment-calculator', { params }),
          isAdmin ? fetchAdminIds() : Promise.resolve(new Set()),
        ]);
        if (!cancelled) {
          setData(res.data);
          setAdminIds(ids);
        }
      } catch (err) {
        if (!cancelled) setError(getErrorMessage(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [month, isAdmin, recarga, semCadastro]);

  const rows = data?.rows ?? [];
  const totals = data?.totals;

  // Admins não entram no relatório do time; recomputa o rodapé sem eles.
  const visibleRows = useMemo(
    () => (isAdmin ? rows.filter((r) => !adminIds.has(String(r.userId))) : rows),
    [rows, isAdmin, adminIds]
  );

  // Usuario normal: uma linha so — usamos no card de resumo do custo total.
  const selfRow = !isAdmin && visibleRows.length === 1 ? visibleRows[0] : null;

  const visibleTotals = useMemo(() => {
    if (!isAdmin) return totals;
    if (!visibleRows.length) return null;
    const sum = (field) => visibleRows.reduce((s, r) => s + (Number(r[field]) || 0), 0);
    return {
      normalHours: sum('normalHours'),
      extraAndAttendanceHours: sum('extraAndAttendanceHours'),
      extraAndAttendanceValue: sum('extraAndAttendanceValue'),
      standbyAndBackupHours: sum('standbyAndBackupHours'),
      standbyAndBackupValue: sum('standbyAndBackupValue'),
      incrementalHours: sum('incrementalHours'),
      incrementalTotal: sum('incrementalTotal'),
      totalCost: sum('totalCost'),
      pendingIncrementalCost: sum('pendingIncrementalCost'),
    };
  }, [isAdmin, totals, visibleRows]);

  // Linhas calculadas pela CCT (CLT a partir de outubro/2026).
  const cctRows = useMemo(() => visibleRows.filter((r) => r.cct), [visibleRows]);

  const monthLocale = i18n.language?.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en-US';
  const [monthY, monthM] = String(month).split('-').map(Number);
  const rawMonthLabel = new Date(monthY, (monthM || 1) - 1, 1).toLocaleDateString(monthLocale, {
    month: 'long',
    year: 'numeric',
  });
  const monthLabel = rawMonthLabel.charAt(0).toUpperCase() + rawMonthLabel.slice(1);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-ink">{t('finance.title')}</h1>
          <p className="mt-1 text-sm text-ink-muted">
            {isAdmin ? t('finance.subtitleAdmin') : t('finance.subtitleSelf')}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label={t('finance.month')}
            onClick={() => setMonth((m) => shiftMonthYm(m, -1))}
            className="inline-flex rounded-lg border border-gray-300 p-2 text-ink hover:bg-gray-50"
          >
            <ChevronLeft size={16} />
          </button>
          <span className="min-w-[9.5rem] text-center text-sm font-semibold text-ink">{monthLabel}</span>
          <button
            type="button"
            aria-label={t('finance.month')}
            onClick={() => setMonth((m) => shiftMonthYm(m, 1))}
            className="inline-flex rounded-lg border border-gray-300 p-2 text-ink hover:bg-gray-50"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      {!semCadastro && (
        <FechamentoMes month={month} isAdmin={isAdmin} onMudou={() => setRecarga((n) => n + 1)} />
      )}

      {data && !loading && (
        <div className="rounded-lg border border-gray-200 bg-gray-50/60 px-4 py-3 text-sm text-ink-muted">
          <p>
            {t('finance.workingDays')}:{' '}
            <span className="font-medium text-ink">{data.workingDaysInMonth}</span>
            {' · '}
            {t('finance.expectedHours')}:{' '}
            <span className="font-medium text-ink">{numFmt.format(data.expectedHoursDefault)}h</span>
          </p>
          <p className="mt-1 text-xs">{t('finance.approvedOnlyHint')}</p>
          {data.congelado && (
            <p className="mt-1 text-xs font-medium text-ink">
              {t('finance.congelado', {
                defaultValue:
                  'Valores congelados no fechamento do mês: mudanças posteriores de salário, valor hora, feriado ou lançamento não alteram este resultado.',
              })}
            </p>
          )}
        </div>
      )}

      {semCadastro && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {t('finance.cadastroIncompleto', { defaultValue: AVISO_CADASTRO_INCOMPLETO })}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {loading && <p className="text-sm text-ink-muted">{t('finance.loading')}</p>}

      {!loading && data && visibleRows.length === 0 && (
        <p className="text-sm text-ink-muted">{t('finance.noRows')}</p>
      )}

      {/* Resumo em destaque: usuario normal nao precisa caçar a ultima coluna da tabela. */}
      {!isAdmin && !loading && selfRow && (
        <div className="rounded-xl border border-gray-200 bg-white px-5 py-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
            {t('finance.selfSummaryLabel')}
          </p>
          <p className="mt-1 text-sm text-ink-muted">
            {selfRow.fullName}
            {selfRow.squad ? ` · ${selfRow.squad}` : ''}
          </p>
          <p className="mt-3 text-3xl font-semibold tabular-nums tracking-tight text-ink">
            {moneyFmt.format(selfRow.totalCost)}
          </p>
          <p className="mt-1 text-sm text-ink-muted">
            {t('finance.selfSummaryBreakdown', {
              incremental: moneyFmt.format(selfRow.incrementalTotal),
              normalHours: numFmt.format(selfRow.normalHours),
            })}
          </p>
          {selfRow.pendingIncrementalCost > 0 && (
            <p className="mt-2 text-xs text-ink-muted">
              {t('finance.pendingCostNote', {
                amount: moneyFmt.format(selfRow.pendingIncrementalCost),
              })}
            </p>
          )}
          {selfRow.hasRateWarning && (
            <p className="mt-3 text-sm text-amber-800">{t('finance.rateWarningDetail')}</p>
          )}
        </div>
      )}

      {!loading && visibleRows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm">
          <table className="min-w-[960px] w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50/90 text-left text-xs font-semibold uppercase tracking-wide text-ink-muted">
                {isAdmin && <th className="px-3 py-3">{t('finance.col.employee')}</th>}
                <th className="px-3 py-3">{t('finance.col.squad')}</th>
                <th className="px-3 py-3 text-right">{t('finance.col.monthlyRate')}</th>
                <th className="px-3 py-3 text-right">{t('finance.col.hourlyRef')}</th>
                <th className="px-3 py-3 text-right">{t('finance.col.expectedHours')}</th>
                <th className="px-3 py-3 text-right">{t('finance.col.normalHours')}</th>
                <th className="px-3 py-3 text-right">{t('finance.col.extraAttH')}</th>
                <th className="px-3 py-3 text-right">{t('finance.col.extraAttValue')}</th>
                <th className="px-3 py-3 text-right">{t('finance.col.standbyH')}</th>
                <th className="px-3 py-3 text-right">{t('finance.col.standbyValue')}</th>
                <th className="px-3 py-3 text-right">{t('finance.col.incrementalHours')}</th>
                <th className="px-3 py-3 text-right">{t('finance.col.incremental')}</th>
                <th className="sticky right-0 z-10 bg-gray-50 px-3 py-3 text-right shadow-[-6px_0_8px_-6px_rgba(0,0,0,0.12)]">
                  {t('finance.col.totalCost')}
                </th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => (
                <tr key={row.userId} className="border-b border-gray-100 last:border-0">
                  {isAdmin && (
                    <td className="px-3 py-3">
                      <div className="font-medium text-ink">
                        <button
                          type="button"
                          onClick={() => setHistorico({ userId: row.userId, fullName: row.fullName })}
                          title={t('finance.historico.abrir', { defaultValue: 'Ver histórico de horas extras dos últimos 2 meses' })}
                          className="text-left font-medium text-ink underline decoration-dotted underline-offset-4 hover:text-accent"
                        >
                          {row.fullName}
                        </button>
                        {row.contractType === 'CLT' && (
                          <span className="ml-2 whitespace-nowrap rounded bg-gray-100 px-1.5 py-0.5 align-middle text-[10px] font-semibold text-ink-muted">
                            {row.cct ? 'CLT · CCT' : 'CLT'}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-ink-muted">{row.email}</div>
                      {row.hasRateWarning && (
                        <div className="mt-1 text-xs text-amber-700">{t('finance.rateWarning')}</div>
                      )}
                      {row.rateOriginPending && (
                        <div className="mt-1 text-xs text-amber-700">
                          {t('finance.rateOriginPending', {
                            defaultValue: 'Revisar tipo de remuneração no cadastro',
                          })}
                        </div>
                      )}
                      {row.ignoredEntries > 0 && (
                        <div className="mt-1 text-xs text-amber-700">
                          {t('finance.ignoredEntries', {
                            defaultValue: '{{count}} lançamento(s) com duração inválida fora da conta',
                            count: row.ignoredEntries,
                          })}
                        </div>
                      )}
                    </td>
                  )}
                  <td className="px-3 py-3 text-ink-muted">{row.squad || t('finance.empty')}</td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {row.monthlyRate != null ? moneyFmt.format(row.monthlyRate) : '—'}
                    {row.basePorHoras && (
                      <div className="text-xs text-ink-muted whitespace-nowrap">
                        {t('finance.basePorHoras', {
                          defaultValue: 'pago pelas horas: {{valor}}',
                          valor: moneyFmt.format(row.basePayment || 0),
                        })}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {row.referenceHourlyRate != null
                      ? moneyFmt.format(row.referenceHourlyRate)
                      : '—'}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {numFmt.format(row.expectedHours)}h
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {numFmt.format(row.normalHours)}h
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {numFmt.format(row.extraAndAttendanceHours)}h
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {moneyFmt.format(row.extraAndAttendanceValue)}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {numFmt.format(row.standbyAndBackupHours)}h
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {moneyFmt.format(row.standbyAndBackupValue)}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums font-medium text-ink">
                    {numFmt.format(row.incrementalHours)}h
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums font-medium text-ink">
                    {moneyFmt.format(row.incrementalTotal)}
                  </td>
                  <td className="sticky right-0 z-10 bg-white px-3 py-3 text-right tabular-nums font-semibold text-ink shadow-[-6px_0_8px_-6px_rgba(0,0,0,0.12)]">
                    <div>{moneyFmt.format(row.totalCost)}</div>
                    {row.pendingIncrementalCost > 0 && (
                      <div className="mt-0.5 text-xs font-normal text-ink-muted">
                        {t('finance.pendingCostNote', {
                          amount: moneyFmt.format(row.pendingIncrementalCost),
                        })}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            {isAdmin && visibleTotals && visibleRows.length >= 1 && (
              <tfoot>
                <tr className="border-t-2 border-gray-200 bg-gray-50/90 font-semibold text-ink">
                  <td className="px-3 py-3" colSpan={5}>
                    {t('finance.totals')}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {numFmt.format(visibleTotals.normalHours)}h
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {numFmt.format(visibleTotals.extraAndAttendanceHours)}h
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {moneyFmt.format(visibleTotals.extraAndAttendanceValue)}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {numFmt.format(visibleTotals.standbyAndBackupHours)}h
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {moneyFmt.format(visibleTotals.standbyAndBackupValue)}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {numFmt.format(visibleTotals.incrementalHours)}h
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">{moneyFmt.format(visibleTotals.incrementalTotal)}</td>
                  <td className="sticky right-0 z-10 bg-gray-50 px-3 py-3 text-right tabular-nums shadow-[-6px_0_8px_-6px_rgba(0,0,0,0.12)]">
                    <div>{moneyFmt.format(visibleTotals.totalCost)}</div>
                    {visibleTotals.pendingIncrementalCost > 0 && (
                      <div className="mt-0.5 text-xs font-normal text-ink-muted">
                        {t('finance.pendingCostNote', {
                          amount: moneyFmt.format(visibleTotals.pendingIncrementalCost),
                        })}
                      </div>
                    )}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {/* Abertura das linhas calculadas pela CCT: os valores são os da tabela acima. */}
      {!loading && cctRows.length > 0 && (
        <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <div>
            <h2 className="text-base font-semibold text-ink">
              {t('finance.cct.title', { defaultValue: 'CLT: regra da CCT SINDPD-SP 2026/2027' })}
            </h2>
            <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-ink-muted">
              <li>{t('finance.cct.p1', { defaultValue: 'Dia útil: as 2 primeiras horas de trabalho do dia a 1,75×; as demais do mesmo dia a 2×. Hora extra e atendimento dividem a faixa do dia.' })}</li>
              <li>{t('finance.cct.p2', { defaultValue: 'Sábado, domingo e feriado: 2× desde o primeiro minuto.' })}</li>
              <li>{t('finance.cct.p3', { defaultValue: 'Sobreaviso: 0,333 da hora (o coeficiente da folha), que continua durante o atendimento. Backup: 1/3 da hora, em rubrica própria.' })}</li>
              <li>{t('finance.cct.p4', { defaultValue: 'Vale para CLT a partir de outubro/2026. Minuto repetido entre lançamentos conta uma vez; lançamento sem horário conta no dia da data.' })}</li>
              <li>{t('finance.cct.p5', { defaultValue: 'Cada coluna mostra o tempo em horas:minutos e em hora decimal (minutos ÷ 60). Na folha, lance a hora decimal: 0:40 vira 0,67 h. Com 2 casas, a folha pode dar alguns centavos de diferença.' })}</li>
            </ul>
          </div>
          <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
            <table className="min-w-[900px] w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  <th className="px-3 py-3">{t('finance.col.employee')}</th>
                  <th className="px-3 py-3 text-right">{t('finance.cct.col.faixa', { defaultValue: 'Horas 75% (dia útil, 2 primeiras)' })}</th>
                  <th className="px-3 py-3 text-right">{t('finance.cct.col.excedente', { defaultValue: '100%: dia útil após 2h' })}</th>
                  <th className="px-3 py-3 text-right">{t('finance.cct.col.fimDeSemana', { defaultValue: '100%: fim de semana/feriado' })}</th>
                  <th className="px-3 py-3 text-right">{t('finance.cct.col.cem', { defaultValue: 'Horas 100% (total)' })}</th>
                  <th className="px-3 py-3 text-right">{t('finance.cct.col.sobreaviso', { defaultValue: 'Sobreaviso 0,333' })}</th>
                  <th className="px-3 py-3 text-right">{t('finance.cct.col.backup', { defaultValue: 'Backup 1/3' })}</th>
                  <th className="px-3 py-3 text-right">{t('finance.col.incremental')}</th>
                </tr>
              </thead>
              <tbody>
                {cctRows.map((row) => {
                  const c = row.cct;
                  const cel = (minutos, valor) => (
                    <>
                      <div className="tabular-nums">{moneyFmt.format(valor)}</div>
                      <div className="text-xs text-ink-muted tabular-nums whitespace-nowrap">
                        {hhmm(minutos)} · {numFmt.format(horasDecimais(minutos))} h
                      </div>
                    </>
                  );
                  const av = c.avisos || {};
                  return (
                    <tr key={row.userId} className="border-b border-gray-100 last:border-0">
                      <td className="px-3 py-3">
                        <div className="font-medium text-ink">{row.fullName}</div>
                        {av.semHorario > 0 && (
                          <div className="mt-1 text-xs text-amber-700">
                            {t('finance.cct.semHorario', { defaultValue: '{{count}} lançamento(s) sem horário: contados no dia da data', count: av.semHorario })}
                          </div>
                        )}
                        {av.minutosSobrepostos > 0 && (
                          <div className="mt-1 text-xs text-amber-700">
                            {t('finance.cct.sobrepostos', { defaultValue: '{{tempo}} repetidos entre lançamentos: contados uma vez', tempo: hhmm(av.minutosSobrepostos) })}
                          </div>
                        )}
                        {av.duracaoMaiorQueHorario > 0 && (
                          <div className="mt-1 text-xs text-amber-700">
                            {t('finance.cct.duracaoMaior', { defaultValue: '{{count}} lançamento(s) com duração maior que o horário: {{tempo}} fora', count: av.duracaoMaiorQueHorario, tempo: hhmm(av.minutosForaPorHorario) })}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right">{cel(c.faixaMinutes, c.faixaValue)}</td>
                      <td className="px-3 py-3 text-right">{cel(c.excedenteMinutes, c.excedenteValue)}</td>
                      <td className="px-3 py-3 text-right">{cel(c.fimDeSemanaMinutes, c.fimDeSemanaValue)}</td>
                      <td className="px-3 py-3 text-right font-semibold">
                        {cel(
                          (c.excedenteMinutes || 0) + (c.fimDeSemanaMinutes || 0),
                          Math.round(((c.excedenteValue || 0) + (c.fimDeSemanaValue || 0)) * 100) / 100,
                        )}
                      </td>
                      <td className="px-3 py-3 text-right">{cel(c.sobreavisoMinutes, c.sobreavisoValue)}</td>
                      <td className="px-3 py-3 text-right">{cel(c.backupMinutes, c.backupValue)}</td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums">{moneyFmt.format(row.incrementalTotal)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {historico && (
        <HistoricoExtras
          userId={historico.userId}
          fullName={historico.fullName}
          month={month}
          moneyFmt={moneyFmt}
          numFmt={numFmt}
          onClose={() => setHistorico(null)}
        />
      )}
    </div>
  );
}
