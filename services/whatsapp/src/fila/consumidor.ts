/**
 * Worker da fila.
 *
 * Cada partição tem um dono por vez: a chave `dono:<p>` (SET NX PX), renovada
 * enquanto o worker vive. Com um dono só, a ordem da conversa é a ordem da
 * stream. Os workers vivos se enxergam (`workers`, com o último sinal de vida)
 * e cada um fica com no máximo ⌈N / vivos⌉ partições, então `replicas: 2`
 * divide o trabalho sem configuração.
 *
 * Worker que morre: a posse expira, outro assume e lê primeiro as entradas
 * pendentes (entregues e não confirmadas) — por isso o processamento tem de
 * ser idempotente (a entrada é: id único da mensagem por conversa).
 *
 * Falha: a partição para naquela entrada (as seguintes da mesma conversa
 * esperam, para não inverter a ordem) e tenta de novo com espera crescente;
 * na `tentativas`-ésima tentativa vai para `mortas` e a fila anda. As
 * tentativas contam FALHAS da própria entrada: a contagem de entregas do Redis
 * também sobe para as que vieram no mesmo lote e nem rodaram.
 */
import { randomUUID } from 'node:crypto'
import type { Redis } from 'ioredis'
import { CONSUMIDOR, GRUPO, type Fila, type Trabalho } from './fila.js'

/** `entrega`: qual tentativa é esta (1 na primeira, 2 depois de uma falha…). */
export type Processar = (t: Trabalho, meta: { id: string; particao: number; entrega: number }) => Promise<void>

export type OpcoesDoConsumidor = {
  tentativas?: number
  posseMs?: number
  bloqueioMs?: number
  lote?: number
  esperaBaseMs?: number
  log?: { warn: (o: unknown, m?: string) => void; error: (o: unknown, m?: string) => void }
}

// Renova só se ainda for o dono; solta só se ainda for o dono.
const RENOVAR = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) else return 0 end`
const SOLTAR = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end`

type Estado = { modo: '0' | '>'; esperaAte: number; falhas: number }

export class Consumidor {
  readonly id = randomUUID()
  private parando = false
  private rodando: Promise<void> | null = null
  private donas = new Map<number, Estado>()
  private relogioDaPosse: NodeJS.Timeout | null = null
  private cuidando: Promise<void> | null = null
  private readonly o: Required<Omit<OpcoesDoConsumidor, 'log'>> & Pick<OpcoesDoConsumidor, 'log'>

  constructor(
    /** Conexão só para o XREADGROUP bloqueante. */
    private readonly leitura: Redis,
    /** Conexão para o resto. */
    private readonly cmd: Redis,
    private readonly fila: Fila,
    private readonly processar: Processar,
    opcoes: OpcoesDoConsumidor = {},
  ) {
    this.o = {
      tentativas: opcoes.tentativas ?? 5,
      posseMs: opcoes.posseMs ?? 30_000,
      bloqueioMs: opcoes.bloqueioMs ?? 2_000,
      lote: opcoes.lote ?? 20,
      esperaBaseMs: opcoes.esperaBaseMs ?? 1_000,
      log: opcoes.log,
    }
  }

  particoesDonas(): number[] {
    return [...this.donas.keys()].sort((a, b) => a - b)
  }

  iniciar(): void {
    if (this.rodando) return
    // A posse é renovada por um relógio próprio, não entre um lote e outro:
    // um lote lento (Avisa demorando) não pode deixar a posse vencer no meio.
    this.relogioDaPosse = setInterval(() => { void this.posse() }, Math.max(50, Math.floor(this.o.posseMs / 3)))
    this.rodando = this.posse()
      .then(() => this.laco())
      .catch((e) => { this.o.log?.error({ err: e }, 'consumidor parou com erro') })
  }

  /** Uma rodada de posse por vez. */
  private posse(): Promise<void> {
    if (!this.cuidando) {
      this.cuidando = this.cuidarDaPosse()
        .catch((e) => { this.o.log?.warn({ err: e }, 'falha ao renovar a posse') })
        .finally(() => { this.cuidando = null })
    }
    return this.cuidando
  }

  private pararRelogio(): void {
    if (this.relogioDaPosse) clearInterval(this.relogioDaPosse)
    this.relogioDaPosse = null
  }

  /** Termina o lote em curso, solta as partições e sai. */
  async parar(): Promise<void> {
    this.parando = true
    this.pararRelogio()
    await this.rodando
    await this.cuidando
    await this.soltarTudo()
    await this.cmd.zrem(this.fila.chaveWorkers, this.id)
  }

  /** Para sem soltar nada, como um processo que morreu (teste de assunção). */
  async morrer(): Promise<void> {
    this.parando = true
    this.pararRelogio()
    await this.rodando
    await this.cuidando
  }

  private async laco(): Promise<void> {
    while (!this.parando) {
      const agora = Date.now()
      const prontas = this.particoesDonas().filter((p) => this.donas.get(p)!.esperaAte <= agora)
      if (!prontas.length) {
        await dormir(Math.min(200, this.o.bloqueioMs))
        continue
      }
      const soNovas = prontas.every((p) => this.donas.get(p)!.modo === '>')
      const args: (string | number)[] = ['GROUP', GRUPO, CONSUMIDOR, 'COUNT', this.o.lote]
      if (soNovas) args.push('BLOCK', this.o.bloqueioMs)
      args.push('STREAMS', ...prontas.map((p) => this.fila.stream(p)), ...prontas.map((p) => this.donas.get(p)!.modo))
      const resp = (await (this.leitura as any).xreadgroup(...args)) as Array<[string, Array<[string, string[]]>]> | null
      if (!resp) continue
      for (const [stream, entradas] of resp) {
        const p = prontas.find((x) => this.fila.stream(x) === stream)!
        const est = this.donas.get(p)
        if (!est) continue
        // Leitura das pendentes que volta vazia: a partição está em dia.
        if (est.modo === '0' && entradas.length === 0) { est.modo = '>'; continue }
        for (const [id, campos] of entradas) {
          if (this.parando || !this.donas.has(p)) break
          if (!campos) { await this.cmd.xack(stream, GRUPO, id); continue } // apagada pelo teto da stream
          const ok = await this.processarUma(p, stream, id, campos)
          if (!ok) break
        }
      }
    }
  }

  private async processarUma(p: number, stream: string, id: string, campos: string[]): Promise<boolean> {
    const est = this.donas.get(p)!
    const entrega = Number((await this.cmd.hget(this.fila.chaveFalhas(p), id)) ?? 0) + 1
    let t: Trabalho
    try {
      t = JSON.parse(campos[campos.indexOf('j') + 1]) as Trabalho
    } catch {
      await this.enterrar(stream, id, campos, 'conteúdo ilegível', entrega)
      return true
    }
    try {
      await this.processar(t, { id, particao: p, entrega })
      await this.cmd.xack(stream, GRUPO, id)
      if (entrega > 1) await this.cmd.hdel(this.fila.chaveFalhas(p), id)
      est.falhas = 0
      return true
    } catch (e) {
      const motivo = (e as Error)?.message || String(e)
      if (entrega >= this.o.tentativas) {
        this.o.log?.error({ particao: p, id, motivo, entrega }, 'trabalho foi para mortas')
        await this.enterrar(stream, id, campos, motivo, entrega)
        await this.cmd.hdel(this.fila.chaveFalhas(p), id)
        est.falhas = 0
        return true
      }
      await this.cmd.hincrby(this.fila.chaveFalhas(p), id, 1)
      this.o.log?.warn({ particao: p, id, motivo, entrega }, 'trabalho falhou; vai tentar de novo')
      est.falhas++
      est.modo = '0'
      est.esperaAte = Date.now() + this.o.esperaBaseMs * 2 ** Math.min(est.falhas - 1, 6)
      return false
    }
  }

  private async enterrar(stream: string, id: string, campos: string[], motivo: string, entrega: number): Promise<void> {
    await this.cmd.xadd(this.fila.mortas, 'MAXLEN', '~', 10_000, '*', 'origem', stream, 'id', id, 'motivo', motivo.slice(0, 2000), 'entregas', String(entrega), ...campos)
    await this.cmd.xack(stream, GRUPO, id)
  }

  private async cuidarDaPosse(): Promise<void> {
    const agora = Date.now()
    await this.cmd.zadd(this.fila.chaveWorkers, agora, this.id)
    await this.cmd.zremrangebyscore(this.fila.chaveWorkers, '-inf', agora - this.o.posseMs)
    const vivos = Math.max(1, await this.cmd.zcard(this.fila.chaveWorkers))
    const teto = Math.ceil(this.fila.particoes / vivos)

    for (const p of this.particoesDonas()) {
      const ok = Number(await this.cmd.eval(RENOVAR, 1, this.fila.chaveDono(p), this.id, this.o.posseMs))
      if (!ok) this.donas.delete(p)
    }
    // Mais do que a parte justa: solta as de número mais alto.
    while (this.donas.size > teto) {
      const p = this.particoesDonas().pop()!
      await this.cmd.eval(SOLTAR, 1, this.fila.chaveDono(p), this.id)
      this.donas.delete(p)
    }
    for (let p = 0; p < this.fila.particoes && this.donas.size < teto; p++) {
      if (this.donas.has(p)) continue
      const ok = await this.cmd.set(this.fila.chaveDono(p), this.id, 'PX', this.o.posseMs, 'NX')
      // Partição nova para este worker: começa pelas pendentes de quem a tinha.
      if (ok) this.donas.set(p, { modo: '0', esperaAte: 0, falhas: 0 })
    }
  }

  private async soltarTudo(): Promise<void> {
    for (const p of this.particoesDonas()) await this.cmd.eval(SOLTAR, 1, this.fila.chaveDono(p), this.id)
    this.donas.clear()
  }
}

function dormir(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}
