/**
 * Banco descartável para os testes: cria um database novo no Postgres de
 * test/compose.yml, aplica as migrations e apaga no fim.
 *
 *   docker compose -f test/compose.yml up -d
 */
import path from 'node:path'
import pg from 'pg'
import { migrar } from '../src/db/migrar.js'

const ADMIN = process.env.WA_TESTE_PG_ADMIN || 'postgres://postgres:teste@127.0.0.1:25432/postgres'

export async function bancoDeTeste(): Promise<{ pool: pg.Pool; url: string; fechar: () => Promise<void> }> {
  const nome = 'wa_t_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
  const admin = new pg.Client({ connectionString: ADMIN })
  await admin.connect()
  await admin.query(`CREATE DATABASE ${nome}`)
  await admin.end()
  const url = ADMIN.replace(/\/[^/]*$/, '/' + nome)
  const pool = new pg.Pool({ connectionString: url, max: 5 })
  await migrar(pool, path.resolve(import.meta.dirname, '../db/migrations'))
  return {
    pool,
    url,
    async fechar() {
      await pool.end()
      const a = new pg.Client({ connectionString: ADMIN })
      await a.connect()
      await a.query(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`)
      await a.end()
    },
  }
}
