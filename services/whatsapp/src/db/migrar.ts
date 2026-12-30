/**
 * Aplica as migrations de `db/migrations/*.sql` em ordem, uma vez cada.
 *
 * - Trava consultiva do Postgres: dois contêineres subindo juntos não aplicam
 *   a mesma migration duas vezes.
 * - Cada arquivo roda numa transação com o registro em `wa_migracoes`; falhou,
 *   nada daquele arquivo fica.
 * - Arquivo já aplicado com conteúdo diferente derruba a subida: migration
 *   aplicada não se edita (a correção é uma nova).
 */
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Pool } from 'pg'

const TRAVA = 7_310_042_015 // número fixo e arbitrário da trava consultiva

export async function migrar(pool: Pool, pasta: string): Promise<string[]> {
  const arquivos = (await readdir(pasta)).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort()
  const aplicadas: string[] = []
  const cli = await pool.connect()
  try {
    await cli.query('SELECT pg_advisory_lock($1)', [TRAVA])
    await cli.query(`CREATE TABLE IF NOT EXISTS wa_migracoes (
      nome text PRIMARY KEY,
      hash text NOT NULL,
      aplicada_em timestamptz NOT NULL DEFAULT now()
    )`)
    const { rows } = await cli.query<{ nome: string; hash: string }>('SELECT nome, hash FROM wa_migracoes')
    const feitas = new Map(rows.map((r) => [r.nome, r.hash]))
    for (const nome of arquivos) {
      const sql = await readFile(path.join(pasta, nome), 'utf8')
      const hash = createHash('sha256').update(sql).digest('hex')
      const anterior = feitas.get(nome)
      if (anterior) {
        if (anterior !== hash) {
          throw new Error(`Migration ${nome} já aplicada com outro conteúdo: crie uma nova em vez de editar`)
        }
        continue
      }
      await cli.query('BEGIN')
      try {
        await cli.query(sql)
        await cli.query('INSERT INTO wa_migracoes (nome, hash) VALUES ($1, $2)', [nome, hash])
        await cli.query('COMMIT')
      } catch (err) {
        await cli.query('ROLLBACK')
        throw new Error(`Migration ${nome} falhou: ${(err as Error).message}`)
      }
      aplicadas.push(nome)
    }
    return aplicadas
  } finally {
    await cli.query('SELECT pg_advisory_unlock($1)', [TRAVA]).catch(() => {})
    cli.release()
  }
}
