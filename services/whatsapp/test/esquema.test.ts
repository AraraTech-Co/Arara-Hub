import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { T } from '../src/db/esquema.js'
import { bancoDeTeste } from './_pg.js'

let b: Awaited<ReturnType<typeof bancoDeTeste>>
before(async () => { b = await bancoDeTeste() })
after(async () => { await b.fechar() })

const TIPO: Record<string, string> = { text: 'text', boolean: 'bool', integer: 'int', 'timestamp with time zone': 'ts', jsonb: 'json' }

test('cada tabela do código tem exatamente as colunas e os tipos da migration', async () => {
  const r = await b.pool.query(`SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name <> 'wa_migracoes'`)
  const banco: Record<string, Record<string, string>> = {}
  for (const l of r.rows) {
    if (l.column_name === 'extras' || l.column_name === 'seq') continue
    ;(banco[l.table_name] ??= {})[l.column_name] = TIPO[l.data_type] ?? l.data_type
  }
  const codigo: Record<string, Record<string, string>> = {}
  for (const t of Object.values(T)) codigo[t.nome] = { ...t.colunas }
  assert.deepEqual(codigo, banco)
})
