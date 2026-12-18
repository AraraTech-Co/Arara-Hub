import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { Redis } from 'ioredis'
import { Agendador, type Tarefa } from '../src/agendador/agendador.js'
import type { Contexto } from '../src/nucleo/contexto.js'

const redis = new Redis(process.env.WA_TESTE_REDIS || 'redis://127.0.0.1:26379', { maxRetriesPerRequest: 1 })
after(() => redis.disconnect())
const log = { info() {}, warn() {}, error() {} }
const ctx = async () => ({ agendadorInterno: true }) as unknown as Contexto

test('dois agendadores no mesmo instante: cada tarefa roda uma vez; respeita o intervalo; uma falha não para as outras', async () => {
  const prefixo = 'wag_' + Math.random().toString(36).slice(2, 8)
  let agora = 1_000_000
  const rodou: string[] = []
  const tarefas: Tarefa[] = [
    { nome: 'quebra', intervaloMs: 60_000, executar: async () => { rodou.push('quebra'); throw new Error('x') } },
    { nome: 'minuto', intervaloMs: 60_000, executar: async () => { await new Promise((r) => setTimeout(r, 30)); rodou.push('minuto') } },
    { nome: 'hora', intervaloMs: 3_600_000, executar: async () => { rodou.push('hora') } },
  ]
  const a = new Agendador(redis, tarefas, ctx, log, prefixo, () => agora)
  const b = new Agendador(redis, tarefas, ctx, log, prefixo, () => agora)
  await Promise.all([a.tique(), b.tique()])
  assert.deepEqual(rodou.slice().sort(), ['hora', 'minuto', 'quebra'])
  agora += 61_000
  await Promise.all([a.tique(), b.tique()])
  assert.deepEqual(rodou.filter((x) => x === 'minuto').length, 2)
  assert.deepEqual(rodou.filter((x) => x === 'hora').length, 1)
  assert.deepEqual(rodou.filter((x) => x === 'quebra').length, 2)
  agora += 3_600_000
  await a.tique()
  assert.deepEqual(rodou.filter((x) => x === 'hora').length, 2)
})
