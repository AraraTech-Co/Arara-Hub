import { useCallback, useEffect, useState } from 'react'
import { api, type Area, dataBr, ErroApi, type Indicador, instanteBr, nomeMes, type Resumo as TResumo } from './lib/api'
import { enderecoDaLista } from './lib/lista'

const MENSAGEM: Record<string, string> = {
  universo_a_definir: 'Universo de tickets a definir.',
  base_nao_cadastrada: 'Base ainda não cadastrada.',
  fonte_nao_configurada: 'Fonte ainda não configurada.',
  falha_leitura: 'Não foi possível consultar a fonte.',
  leitura_incompleta: 'A leitura não terminou; nenhum número foi publicado.',
  sem_permissao: 'Você não tem acesso a este indicador.',
  meta_nao_cadastrada: 'Meta não cadastrada.',
  resolucao_sem_data_confiavel: 'A definir: a data de resolução não é gravada em todas as mudanças.',
  sem_analistas: 'Sem analistas no período.',
}

function formatar(i: Indicador): string {
  if (i.value === null) return '—'
  if (i.unit === 'minutos') {
    const h = Math.floor(i.value / 60)
    const m = Math.round(i.value % 60)
    return `${h}h ${String(m).padStart(2, '0')}m`
  }
  if (i.unit === 'BRL') return i.value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  if (i.unit === '%') return `${i.value.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`
  return i.value.toLocaleString('pt-BR')
}

function fimInclusivo(fimExclusivo: string): string {
  const d = new Date(`${fimExclusivo}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

type Props = { onAbrirKanban: () => void; onAbrirMarketing: () => void; onSessaoPerdida: () => void }

export function Resumo({ onAbrirKanban, onAbrirMarketing, onSessaoPerdida }: Props) {
  const [mes, setMes] = useState('')
  const [dados, setDados] = useState<TResumo | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(() => {
    setCarregando(true)
    setErro(null)
    api
      .resumo(mes || undefined)
      .then((r) => {
        setDados(r)
        if (!mes) setMes(r.periodo.mes)
      })
      .catch((e) => {
        if (e instanceof ErroApi && (e.status === 401 || (e.status === 403 && e.codigo !== 'sem_permissao'))) return onSessaoPerdida()
        setErro(e instanceof Error ? e.message : 'Falha ao carregar o resumo.')
      })
      .finally(() => setCarregando(false))
  }, [mes, onSessaoPerdida])

  useEffect(carregar, [carregar])

  return (
    <>
      <div className="cabeca">
        <div>
          <h1>Resumo da gestão</h1>
          <p className="mudo">
            {dados ? <>Consultado em {instanteBr(dados.gerado_em)} · cada área tem a sua referência</> : 'Carregando…'}
          </p>
        </div>
        <button type="button" className="botao" onClick={carregar} disabled={carregando}>
          {carregando ? 'Atualizando…' : 'Atualizar dados'}
        </button>
      </div>

      <section className="filtros" aria-label="Período">
        <label>
          Período dos movimentos
          <input type="month" value={mes} min="2000-01" max="2100-12" onChange={(e) => e.target.value && setMes(e.target.value)} />
        </label>
        <p className="mudo nota-periodo">
          O período muda só os números marcados “no período”. Os marcados “agora” são a situação atual.
        </p>
      </section>

      {erro && (
        <p className="aviso aviso-erro" role="alert">
          {erro} <button type="button" className="link" onClick={carregar}>Tentar de novo</button>
        </p>
      )}

      <div className="areas" aria-busy={carregando}>
        {dados?.areas.map((a) => <AreaCartao key={a.area_key} area={a} onAbrirKanban={onAbrirKanban} onAbrirMarketing={onAbrirMarketing} />)}
        {!dados && carregando && <p className="mudo">Carregando áreas…</p>}
      </div>
    </>
  )
}

/** Áreas que só mostram totais aqui: o detalhe fica no app de origem. */
const ORIGEM: Record<string, { nome: string; url: string }> = {
  vendas: { nome: 'Abrir no CRM', url: 'https://crm.arara-tech.com/' },
  horas: { nome: 'Abrir no Horas', url: 'https://suporte.arara-tech.com/horas/' },
}

function AreaCartao({ area, onAbrirKanban, onAbrirMarketing }: { area: Area; onAbrirKanban: Props['onAbrirKanban']; onAbrirMarketing: () => void }) {
  const semNumero = area.indicadores.length === 0 || area.state !== 'ok'
  return (
    <section className={`area area-${area.area_key}`} aria-labelledby={`area-${area.area_key}`}>
      <header className="area-topo">
        <h2 id={`area-${area.area_key}`}>{area.label}</h2>
        {area.area_key === 'kanban' && (
          <button type="button" className="link" onClick={onAbrirKanban}>Abrir o quadro</button>
        )}
        {area.area_key === 'marketing' && (
          <button type="button" className="link" onClick={onAbrirMarketing}>Abrir marketing</button>
        )}
        {ORIGEM[area.area_key] && (
          <a className="link" href={ORIGEM[area.area_key].url} target="_blank" rel="noopener noreferrer">{ORIGEM[area.area_key].nome} ↗</a>
        )}
      </header>
      {semNumero && area.indicadores.length === 0 && (
        <p className={`estado ${area.state === 'erro' ? 'estado-erro' : ''}`}>
          {area.state === 'erro' ? '⚠ ' : 'ⓘ '}
          {MENSAGEM[area.reason_code ?? ''] ?? 'Indisponível.'}
        </p>
      )}
      {semNumero && area.indicadores.length > 0 && (
        <p className={`estado ${area.state === 'erro' ? 'estado-erro' : ''}`}>
          {area.state === 'erro' ? '⚠ ' : 'ⓘ '}
          {MENSAGEM[area.reason_code ?? area.state] ?? 'Indisponível.'}
          {area.state === 'erro' && ' Use “Atualizar dados” para tentar de novo.'}
        </p>
      )}
      {area.state === 'ok' && area.indicadores.length > 0 && (
        <>
          <ul className="indicadores">
            {area.indicadores.map((i) => (
              <IndicadorItem key={i.metric_key} i={i} />
            ))}
          </ul>
          {area.indicadores[0] && area.area_key !== 'kanban' && (
            <p className="mudo nota">Fonte: {area.indicadores[0].source_label}. Passe o mouse sobre um número para ver o que entra nele.</p>
          )}
          {area.area_key === 'kanban' && (
            <p className="mudo nota">
              Fonte: Kanban da gestão · cartões não arquivados. “Vencidos” também aparecem na coluna de status: não somar.
            </p>
          )}
        </>
      )}
    </section>
  )
}

function IndicadorItem({ i }: { i: Indicador }) {
  const lista = enderecoDaLista(i)
  const ref =
    i.tipo === 'periodo' && i.period_start && i.period_end
      ? `no período ${dataBr(i.period_start)} a ${dataBr(fimInclusivo(i.period_end))}`
      : 'agora'
  const miolo = (
    <>
        <span className="indicador-valor">{formatar(i)}</span>
        <span className="indicador-nome">{i.label}</span>
        {i.detail && <span className="indicador-detalhe">{i.detail}</span>}
        {i.value === null && i.reason_code && <span className="indicador-motivo">{MENSAGEM[i.reason_code] ?? 'Indisponível.'}</span>}
        <span className="indicador-ref">
          <span className={`selo selo-${i.tipo}`}>{i.tipo === 'periodo' ? nomeMes(i.period_start!.slice(0, 7)) : 'Agora'}</span>
          <span className="sr"> {ref}. {i.unit}. {i.universe}.</span>
        </span>
    </>
  )
  return (
    <li className="indicador">
      {lista ? (
        <a className="indicador-caixa indicador-link" href={lista} target="_blank" rel="noopener" title={i.universe}>
          {miolo}
          <span className="indicador-abrir">Ver lista ↗</span>
        </a>
      ) : (
        <div className="indicador-caixa" title={i.universe}>{miolo}</div>
      )}
    </li>
  )
}
