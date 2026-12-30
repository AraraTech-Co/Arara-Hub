/**
 * O que os papéis `api` e `worker` abrem na subida e fecham na saída: o banco
 * próprio, a plataforma, o Redis e a fila.
 */
import { Redis } from 'ioredis'
import type { Config } from './config.js'
import { criarPool, type Pool } from './db/pool.js'
import { Fila } from './fila/fila.js'
import { PlataformaReal } from './plataforma/real.js'
import type { Base } from './nucleo/interno.js'

export type Ambiente = {
  pool: Pool
  plataforma: PlataformaReal
  redis: Redis
  fila: Fila
  base: (log: Base['log']) => Base
  fechar: () => Promise<void>
}

export async function abrirAmbiente(config: Config): Promise<Ambiente> {
  const pool = criarPool(config.waDatabaseUrl)
  const plataforma = await PlataformaReal.abrir(config.plataformaDatabaseUrl, config.appSlug)
  const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 3 })
  const fila = new Fila(redis, config.particoes)
  await fila.preparar()
  return {
    pool, plataforma, redis, fila,
    base: (log) => ({ pool, app: plataforma.app, plataforma: (ator) => plataforma.paraRequisicao(ator), rede: () => plataforma.rede(), log }),
    async fechar() {
      redis.disconnect()
      await pool.end()
      await plataforma.fechar()
    },
  }
}
