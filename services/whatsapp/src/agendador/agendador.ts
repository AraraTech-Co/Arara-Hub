/**
 * Agendador do serviço: as tarefas do WhatsApp que hoje rodam no agendador da
 * API (varredura do plantão e "sem resposta" a cada minuto; arquivamento a
 * cada hora). A API deixa de rodá-las quando `WA_SERVICO=1`.
 *
 * Uma execução por vez em todo o cluster: cada rodada toma a trava
 * `agendador:trava:<tarefa>` no Redis (SET NX PX). A última execução também
 * fica no Redis, então reiniciar o contêiner não antecipa a tarefa horária.
 * Cada tarefa no seu try: uma falhar não cancela as outras.
 */
import type { Redis } from 'ioredis'
import type { Contexto } from '../nucleo/contexto.js'

export type Tarefa = {
  nome: string
  intervaloMs: number
  executar: (ctx: Contexto) => Promise<unknown>
}

export class Agendador {
  private timer: NodeJS.Timeout | null = null
  private rodada: Promise<void> | null = null

  constructor(
    private readonly redis: Redis,
    private readonly tarefas: Tarefa[],
    private readonly fazerContexto: () => Promise<Contexto>,
    private readonly log: Contexto['log'],
    private readonly prefixo = 'wa',
    private readonly agora: () => number = Date.now,
  ) {}

  iniciar(passoMs = 60_000): void {
    if (this.timer) return
    this.timer = setInterval(() => { void this.tique() }, passoMs)
  }

  async parar(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    await this.rodada
  }

  /** Uma rodada: roda cada tarefa vencida. Rodada anterior ainda em curso: pula. */
  tique(): Promise<void> {
    if (this.rodada) return this.rodada
    this.rodada = this.rodar().finally(() => { this.rodada = null })
    return this.rodada
  }

  private async rodar(): Promise<void> {
    for (const t of this.tarefas) {
      const ultimaChave = `${this.prefixo}:agendador:ultima:${t.nome}`
      const travaChave = `${this.prefixo}:agendador:trava:${t.nome}`
      try {
        const ultima = await this.redis.get(ultimaChave)
        // Nunca rodou: roda já. Senão, espera o intervalo (1 s de folga para o tique).
        if (ultima !== null && this.agora() - Number(ultima) < t.intervaloMs - 1_000) continue
        // A trava dura no máximo 5 min: tarefa travada não segura as próximas para sempre.
        const ok = await this.redis.set(travaChave, '1', 'PX', Math.min(t.intervaloMs, 300_000), 'NX')
        if (!ok) continue
        // Carimbo ANTES de rodar: falha espera o próximo intervalo, em vez de repetir a cada tique.
        await this.redis.set(ultimaChave, String(this.agora()))
        try {
          const r = await t.executar(await this.fazerContexto())
          this.log.info({ tarefa: t.nome, resultado: resumo(r) }, '[agendador] tarefa rodou')
        } finally {
          await this.redis.del(travaChave)
        }
      } catch (err) {
        this.log.error({ err, tarefa: t.nome }, '[agendador] tarefa falhou')
      }
    }
  }
}

function resumo(r: unknown): unknown {
  const b = (r as { body?: { data?: unknown } })?.body
  return b && typeof b === 'object' && 'data' in b ? b.data : undefined
}
