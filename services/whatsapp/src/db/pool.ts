import pg from 'pg'

/**
 * Pool do banco `whatsapp`. Datas `timestamptz` voltam como `Date` (padrão do
 * driver); `bigint`/`numeric` não são usados nas tabelas do serviço.
 *
 * O teto de conexões é baixo de propósito: o banco mora no cluster da
 * plataforma, e o pico do WhatsApp não pode esgotar as conexões dela.
 */
export function criarPool(url: string, max = Number(process.env.WA_DB_POOL_MAX || 5)): pg.Pool {
  return new pg.Pool({
    connectionString: url,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    application_name: 'whatsapp-service',
  })
}

export type Pool = pg.Pool
