/**
 * Horário de atendimento e janela de plantão (Fluxo v2, entrega 2), como o
 * motor de 485 calculava. O simulador (490k) usa as mesmas peças (`relogio`,
 * `emMinutos`, `dentroDasFaixas`) com a configuração dele.
 *
 * Toda leitura de "agora" vem do `agoraMs` recebido (o relógio do ctx): os
 * handlers liam `Date.now()`, e é isso que o parâmetro substitui.
 */

type Obj = Record<string, any>
export type Faixa = [string, string]
export type Horario = { fuso: string; atendimento: Obj; plantao: Obj; excecoes: Obj }

export const HORARIO_PADRAO: Horario = {
  fuso: 'America/Sao_Paulo',
  atendimento: { '1': [['09:00', '18:00']], '2': [['09:00', '18:00']], '3': [['09:00', '18:00']], '4': [['09:00', '18:00']], '5': [['09:00', '18:00']] },
  // Decisão do Leonardo (09/10): seg–sex 18–22, sáb–dom 8–22.
  plantao: {
    '1': [['18:00', '22:00']], '2': [['18:00', '22:00']], '3': [['18:00', '22:00']], '4': [['18:00', '22:00']], '5': [['18:00', '22:00']],
    '6': [['08:00', '22:00']], '0': [['08:00', '22:00']],
  },
  excecoes: {},
}

/** `_horarioConfig`: `waHorario`/`wa_horario` de SystemSettings (objeto ou JSON); sem ele, o padrão. */
export function horarioConfig(cfg: Obj | null | undefined): Horario {
  let cru: any = cfg && (cfg.waHorario || cfg.wa_horario)
  if (typeof cru === 'string') {
    try { cru = JSON.parse(cru) } catch { cru = null }
  }
  if (!cru || typeof cru !== 'object') return HORARIO_PADRAO
  return {
    fuso: String(cru.fuso || cru.timezone || HORARIO_PADRAO.fuso),
    atendimento: cru.atendimento || HORARIO_PADRAO.atendimento,
    plantao: cru.plantao || HORARIO_PADRAO.plantao,
    excecoes: cru.excecoes || {},
  }
}

export type Relogio = { data: string; dia: number; minutos: number; ms: number }

/** `_relogio`: data, dia da semana e minutos do dia no fuso. Sem `Intl`, UTC-3 explícito. */
export function relogio(fuso: string, quando: unknown, agoraMs: number): Relogio {
  let base = quando ? new Date(quando as string) : new Date(agoraMs)
  if (isNaN(base.getTime())) base = new Date(agoraMs)
  try {
    const partes = new Intl.DateTimeFormat('en-CA', {
      timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(base)
    const p: Obj = {}
    for (const x of partes) p[x.type] = x.value
    const hora = parseInt(p.hour, 10) % 24
    const data = p.year + '-' + p.month + '-' + p.day
    const dia = new Date(data + 'T00:00:00Z').getUTCDay()
    return { data, dia, minutos: hora * 60 + parseInt(p.minute, 10), ms: base.getTime() }
  } catch {
    const d = new Date(base.getTime() - 3 * 3600 * 1000)
    const mm = String(d.getUTCMonth() + 1)
    const dd = String(d.getUTCDate())
    return {
      data: d.getUTCFullYear() + '-' + (mm.length < 2 ? '0' + mm : mm) + '-' + (dd.length < 2 ? '0' + dd : dd),
      dia: d.getUTCDay(),
      minutos: d.getUTCHours() * 60 + d.getUTCMinutes(),
      ms: base.getTime(),
    }
  }
}

/** `_emMinutos` (485) = `_emMin` (490k). */
export function emMinutos(hhmm: unknown): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim())
  if (!m) return null
  const h = parseInt(m[1], 10)
  const mi = parseInt(m[2], 10)
  if (h > 24 || mi > 59) return null
  return h * 60 + mi
}

/** `_faixasDoDia`: exceção por data substitui o dia; exceção com lista vazia = fechado. */
export function faixasDoDia(tabela: Obj | null | undefined, excecoes: Obj | null | undefined, rel: Relogio): any[] {
  if (excecoes && Object.prototype.hasOwnProperty.call(excecoes, rel.data)) return excecoes[rel.data] || []
  return (tabela && tabela[String(rel.dia)]) || []
}

/** `_dentroDasFaixas`: faixa inválida não abre nada. */
export function dentroDasFaixas(faixas: any[] | null | undefined, minutos: number): boolean {
  for (const f of faixas || []) {
    const ini = emMinutos(f[0])
    const fim = emMinutos(f[1])
    if (ini === null || fim === null || fim <= ini) continue
    if (minutos >= ini && minutos < fim) return true
  }
  return false
}

/** As funções de horário de `_triagem`, sobre a configuração e o relógio da chamada. */
export class Expediente {
  constructor(readonly h: Horario, private readonly agoraMs: () => number) {}

  rel(quando?: unknown): Relogio {
    return relogio(this.h.fuso, quando, this.agoraMs())
  }

  /** `_estaAberto`. */
  estaAberto(quando?: unknown): boolean {
    const rel = this.rel(quando)
    return dentroDasFaixas(faixasDoDia(this.h.atendimento, this.h.excecoes, rel), rel.minutos)
  }

  /** `_inicioDaJanelaDePlantao`: começo (ms) da faixa de plantão que vale agora; fora, `null`. */
  inicioDaJanelaDePlantao(quando?: unknown): number | null {
    const rel = this.rel(quando)
    const faixas = (this.h.plantao && this.h.plantao[String(rel.dia)]) || []
    for (const f of faixas) {
      const ini = emMinutos(f[0])
      const fim = emMinutos(f[1])
      if (ini === null || fim === null || fim <= ini) continue
      if (rel.minutos >= ini && rel.minutos < fim) return rel.ms - (rel.minutos - ini) * 60000
    }
    return null
  }

  /** `_prazoDeAvisoVencido`: sem prazo (ou 0), sim; senão conta da abertura da janela. */
  prazoDeAvisoVencido(c: Obj | null | undefined, agoraMs: number, prazoGlobal: unknown): boolean {
    const minutos = typeof prazoGlobal === 'number' ? prazoGlobal : 0
    if (!(minutos > 0)) return true
    let espera = new Date(String((c && c.aguardando_desde) || '')).getTime()
    if (isNaN(espera)) espera = agoraMs
    const abertura = this.inicioDaJanelaDePlantao(agoraMs)
    const partida = abertura !== null && abertura > espera ? abertura : espera
    return agoraMs >= partida + minutos * 60000
  }

  /** `_emPlantao`: a exceção fecha o atendimento, não o plantão. */
  emPlantao(quando?: unknown): boolean {
    const rel = this.rel(quando)
    return dentroDasFaixas((this.h.plantao && this.h.plantao[String(rel.dia)]) || [], rel.minutos)
  }

  /** `_proximaAbertura`. */
  proximaAbertura(desde?: unknown): { dia: number; data: string; hora: string } | null {
    let partida = desde ? new Date(desde as string).getTime() : this.agoraMs()
    if (isNaN(partida)) partida = this.agoraMs()
    for (let d = 0; d < 14; d++) {
      const rel = this.rel(partida + d * 86400000)
      const faixas = faixasDoDia(this.h.atendimento, this.h.excecoes, rel)
      for (const f of faixas || []) {
        const ini = emMinutos(f[0])
        const fim = emMinutos(f[1])
        if (ini === null || fim === null || fim <= ini) continue
        if (d === 0 && ini <= rel.minutos) continue
        const hh = String(Math.floor(ini / 60))
        const mm = String(ini % 60)
        return { dia: rel.dia, data: rel.data, hora: (hh.length < 2 ? '0' + hh : hh) + ':' + (mm.length < 2 ? '0' + mm : mm) }
      }
    }
    return null
  }

  /** `_textoProximaAbertura`. */
  textoProximaAbertura(): string {
    const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']
    const p = this.proximaAbertura()
    if (!p) return 'no próximo horário de atendimento'
    const hoje = this.rel()
    if (p.data === hoje.data) return 'hoje às ' + p.hora
    const amanha = this.rel(hoje.ms + 86400000)
    if (p.data === amanha.data) return 'amanhã às ' + p.hora
    return DIAS[p.dia] + ' às ' + p.hora
  }
}
