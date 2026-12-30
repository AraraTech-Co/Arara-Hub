/**
 * Papel `worker`: consome as partições da fila (ver consumidor.ts) e entrega
 * cada trabalho ao processador do seu tipo. Tipo desconhecido falha — e,
 * depois das tentativas, vai para `mortas` com o motivo, em vez de sumir.
 */
import { Redis } from 'ioredis'
import pino from 'pino'
import type { Config } from '../config.js'
import { abrirAmbiente } from '../ambiente.js'
import { contextoInterno } from '../nucleo/interno.js'
import { Consumidor } from './consumidor.js'
import { processadores } from './processadores.js'

export async function subirWorker(config: Config): Promise<void> {
  const log = pino({ level: process.env.WA_LOG_LEVEL || 'info', name: 'wa-worker' })
  const amb = await abrirAmbiente(config)
  const base = amb.base(log)
  const proc = processadores()
  const leitura = new Redis(config.redisUrl, { maxRetriesPerRequest: null })
  const consumidor = new Consumidor(leitura, amb.redis, amb.fila, async (t, meta) => {
    const p = proc[t.tipo]
    if (!p) throw new Error(`Tipo de trabalho desconhecido: ${t.tipo}`)
    await p(await contextoInterno(base, t.dados), t.dados, meta)
  }, { log })
  consumidor.iniciar()
  log.info({ id: consumidor.id, particoes: config.particoes }, 'worker no ar')

  const sair = async () => {
    log.info('worker saindo: termina o lote e solta as partições')
    await consumidor.parar()
    leitura.disconnect()
    await amb.fechar()
    process.exit(0)
  }
  process.once('SIGTERM', () => { void sair() })
  process.once('SIGINT', () => { void sair() })
}
