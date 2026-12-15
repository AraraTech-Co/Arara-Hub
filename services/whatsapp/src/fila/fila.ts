/**
 * Fila por conversa, em Redis Streams.
 *
 * - N partições (`WA_PARTICOES`), uma stream cada. A partição é o hash da
 *   chave da conversa (conta + número): tudo de uma conversa cai na mesma
 *   stream e é processado em ordem, por um worker de cada vez.
 * - Mensagem repetida da Avisa (mesmo id) é descartada na entrada: a marca
 *   `visto` vale 7 dias e é gravada junto com o XADD, num script só — não
 *   existe "marcou mas não enfileirou".
 * - O que falha volta a ser tentado; depois de `tentativas` vai para a
 *   stream `mortas`, com o motivo, e a conversa segue.
 */
import type { Redis } from 'ioredis'

export type Trabalho = {
  tipo: string
  /** Chave da conversa (ex.: `default|5511999990000`): decide a partição. */
  conversa: string
  dados: unknown
  recebidoEm: string
}

export const GRUPO = 'workers'
/** Um nome só: quem detém a partição lê as pendentes dela (ver consumidor.ts). */
export const CONSUMIDOR = 'dono'
const SETE_DIAS_S = 7 * 24 * 3600
const TETO_DA_STREAM = 200_000

// KEYS[1] = visto, KEYS[2] = stream; ARGV[1] = ttl, ARGV[2] = teto, ARGV[3] = json
const ENFILEIRAR_UMA_VEZ = `
if KEYS[1] ~= '' then
  if redis.call('SET', KEYS[1], '1', 'EX', ARGV[1], 'NX') == false then return 0 end
end
redis.call('XADD', KEYS[2], 'MAXLEN', '~', ARGV[2], '*', 'j', ARGV[3])
return 1
`

/** FNV-1a de 32 bits: estável entre processos e versões do Node. */
export function particaoDe(chave: string, particoes: number): number {
  let h = 0x811c9dc5
  for (let i = 0; i < chave.length; i++) {
    h ^= chave.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0) % particoes
}

export class Fila {
  constructor(
    private readonly redis: Redis,
    readonly particoes: number,
    readonly prefixo = 'wa',
  ) {}

  stream(p: number): string { return `${this.prefixo}:fila:${p}` }
  get mortas(): string { return `${this.prefixo}:mortas` }
  chaveVisto(id: string): string { return `${this.prefixo}:visto:${id}` }
  chaveDono(p: number): string { return `${this.prefixo}:dono:${p}` }
  get chaveWorkers(): string { return `${this.prefixo}:workers` }
  /** Falhas de verdade por entrada (não a contagem de entregas do Redis, que sobe para o lote inteiro). */
  chaveFalhas(p: number): string { return `${this.prefixo}:falhas:${p}` }

  /** Cria as streams e o grupo (idempotente). Lê desde o começo: nada enfileirado antes se perde. */
  async preparar(): Promise<void> {
    for (let p = 0; p < this.particoes; p++) {
      try {
        await this.redis.xgroup('CREATE', this.stream(p), GRUPO, '0', 'MKSTREAM')
      } catch (e) {
        if (!String((e as Error).message).includes('BUSYGROUP')) throw e
      }
    }
  }

  /**
   * Enfileira. Com `idUnico` (o id da mensagem na Avisa), a segunda chegada
   * do mesmo id em 7 dias devolve `repetida` e não enfileira.
   */
  async enfileirar(t: Trabalho, idUnico?: string): Promise<'enfileirada' | 'repetida'> {
    const p = particaoDe(t.conversa, this.particoes)
    const visto = idUnico ? this.chaveVisto(idUnico) : ''
    const r = await this.redis.eval(ENFILEIRAR_UMA_VEZ, 2, visto, this.stream(p), SETE_DIAS_S, TETO_DA_STREAM, JSON.stringify(t))
    return Number(r) === 1 ? 'enfileirada' : 'repetida'
  }

  /** Quantas entradas ainda não confirmadas, por partição, e quantas mortas. */
  async situacao(): Promise<{ pendentes: number[]; mortas: number }> {
    const pendentes: number[] = []
    for (let p = 0; p < this.particoes; p++) {
      try {
        const info = (await this.redis.xinfo('GROUPS', this.stream(p))) as unknown[][]
        const g = info.map((l) => Object.fromEntries(chunk(l))).find((x) => x.name === GRUPO)
        pendentes.push(Number(g?.lag ?? 0) + Number(g?.pending ?? 0))
      } catch {
        pendentes.push(0)
      }
    }
    return { pendentes, mortas: await this.redis.xlen(this.mortas) }
  }
}

function chunk(l: unknown[]): Array<[string, unknown]> {
  const out: Array<[string, unknown]> = []
  for (let i = 0; i + 1 < l.length; i += 2) out.push([String(l[i]), l[i + 1]])
  return out
}
