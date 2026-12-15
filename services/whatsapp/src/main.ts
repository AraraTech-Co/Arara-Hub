/**
 * Ponto de entrada único da imagem. O papel vem do primeiro argumento:
 *
 *   api      servidor HTTP interno (repasse da API, entrada do webhook) e agendador
 *   worker   consome as filas por conversa
 *   migrate  aplica as migrations do banco `whatsapp` e sai
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { lerConfig, type Papel } from './config.js'
import { criarPool } from './db/pool.js'
import { migrar } from './db/migrar.js'

const AQUI = path.dirname(fileURLToPath(import.meta.url))

/** `db/migrations` fica ao lado de `src` na fonte e copiado para a imagem. */
export function pastaDasMigrations(): string {
  return process.env.WA_MIGRATIONS_DIR || path.resolve(AQUI, '../../../../services/whatsapp/db/migrations')
}

async function principal(): Promise<void> {
  const papel = (process.argv[2] ?? 'api') as Papel
  if (!['api', 'worker', 'migrate'].includes(papel)) {
    throw new Error(`Papel desconhecido: ${papel} (use api, worker ou migrate)`)
  }
  const config = lerConfig(process.env, papel)

  if (papel === 'migrate') {
    const pool = criarPool(config.waDatabaseUrl)
    try {
      const feitas = await migrar(pool, pastaDasMigrations())
      console.log(feitas.length ? `Migrations aplicadas: ${feitas.join(', ')}` : 'Banco já estava em dia')
    } finally {
      await pool.end()
    }
    return
  }

  if (papel === 'api') {
    const { subirApi } = await import('./http/subir.js')
    await subirApi(config)
    return
  }

  const { subirWorker } = await import('./fila/subir-worker.js')
  await subirWorker(config)
}

principal().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
