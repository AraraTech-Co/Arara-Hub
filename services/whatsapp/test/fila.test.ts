import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { Redis } from 'ioredis'
import { Fila, particaoDe, type Trabalho } from '../src/fila/fila.js'
import { Consumidor, type Processar } from '../src/fila/consumidor.js'

const URL = process.env.WA_TESTE_REDIS || 'redis://127.0.0.1:26379'
const conexoes: Redis[] = []
const nova = () => { const r = new Redis(URL, { maxRetriesPerRequest: 1 }); conexoes.push(r); return r }
const consumidores: Consumidor[] = []
after(async () => {
  // Teste que falha no meio não pode deixar worker vivo segurando o processo.
  for (const c of consumidores) await c.morrer()
  for (const r of conexoes) r.disconnect()
})

async function filaNova(particoes: number) {
  const prefixo = 'wat_' + Math.random().toString(36).slice(2, 8)
  const f = new Fila(nova(), particoes, prefixo)
  await f.preparar()
  return f
}
const consumidor = (f: Fila, p: Processar, o = {}) => {
  const c = new Consumidor(nova(), nova(), f, p, { posseMs: 600, bloqueioMs: 100, esperaBaseMs: 20, ...o })
  consumidores.push(c)
  return c
}
const t = (conversa: string, n: number): Trabalho => ({ tipo: 'teste', conversa, dados: { n }, recebidoEm: '2026-12-15T00:00:00Z' })
async function ate(cond: () => boolean, ms = 5000) {
  const fim = Date.now() + ms
  while (!cond()) { if (Date.now() > fim) throw new Error('tempo esgotado'); await new Promise((r) => setTimeout(r, 20)) }
}

test('a partição é estável e espalha as conversas', () => {
  assert.equal(particaoDe('default|5511', 8), particaoDe('default|5511', 8))
  const usadas = new Set(Array.from({ length: 200 }, (_, i) => particaoDe('c|' + i, 8)))
  assert.equal(usadas.size, 8)
})

test('mesmo id da Avisa só entra uma vez', async () => {
  const f = await filaNova(2)
  assert.equal(await f.enfileirar(t('a', 1), 'conta|3EB0'), 'enfileirada')
  assert.equal(await f.enfileirar(t('a', 2), 'conta|3EB0'), 'repetida')
  assert.equal(await f.enfileirar(t('a', 3), 'conta|3EB1'), 'enfileirada')
  assert.equal(await f.enfileirar(t('a', 4)), 'enfileirada')
  assert.deepEqual((await f.situacao()).pendentes.reduce((a, b) => a + b, 0), 3)
})

test('cada conversa é processada na ordem de chegada, por um worker de cada vez, com dois workers', async () => {
  const f = await filaNova(4)
  const visto: Record<string, number[]> = {}
  let emCurso = new Map<number, number>()
  let sobreposicao = false
  const proc: Processar = async (x, meta) => {
    emCurso.set(meta.particao, (emCurso.get(meta.particao) ?? 0) + 1)
    if (emCurso.get(meta.particao)! > 1) sobreposicao = true
    await new Promise((r) => setTimeout(r, Math.random() * 3))
    ;(visto[x.conversa] ??= []).push((x.dados as { n: number }).n)
    emCurso.set(meta.particao, emCurso.get(meta.particao)! - 1)
  }
  const a = consumidor(f, proc)
  const b = consumidor(f, proc)
  a.iniciar(); b.iniciar()
  await ate(() => a.particoesDonas().length + b.particoesDonas().length === 4)
  assert.equal(a.particoesDonas().length, 2)
  assert.equal(b.particoesDonas().length, 2)
  const conversas = Array.from({ length: 12 }, (_, i) => 'c' + i)
  for (let n = 0; n < 15; n++) for (const c of conversas) await f.enfileirar(t(c, n))
  await ate(() => conversas.every((c) => (visto[c] ?? []).length === 15))
  for (const c of conversas) assert.deepEqual(visto[c], Array.from({ length: 15 }, (_, i) => i))
  assert.equal(sobreposicao, false)
  await a.parar(); await b.parar()
})

test('falha: tenta de novo sem passar a próxima da conversa na frente; na 3ª tentativa vai para mortas', async () => {
  const f = await filaNova(1)
  const ordem: string[] = []
  let falhasDe2 = 0
  const c = consumidor(f, async (x, meta) => {
    const n = (x.dados as { n: number }).n
    if (n === 2 && falhasDe2 < 1) { falhasDe2++; throw new Error('Avisa fora') }
    if (n === 4) throw new Error('sempre falha')
    ordem.push(`${n}@${meta.entrega}`)
  }, { tentativas: 3 })
  for (let n = 1; n <= 5; n++) await f.enfileirar(t('x', n))
  c.iniciar()
  await ate(() => ordem.length === 4)
  assert.deepEqual(ordem, ['1@1', '2@2', '3@1', '5@1'])
  const mortas = await conexoes[0].xrange(f.mortas, '-', '+')
  assert.equal(mortas.length, 1)
  const campos = mortas[0][1]
  assert.equal(campos[campos.indexOf('motivo') + 1], 'sempre falha')
  assert.equal(campos[campos.indexOf('entregas') + 1], '3')
  assert.deepEqual((await f.situacao()).pendentes, [0])
  await c.parar()
})

test('worker que morre no meio: outro assume a partição e termina o que ficou pendente', async () => {
  const f = await filaNova(1)
  const feitos: number[] = []
  let travar = true
  const a = consumidor(f, async (x) => {
    const n = (x.dados as { n: number }).n
    // Sem await: morrer() espera o laço, que está aqui dentro.
    if (n === 3 && travar) { travar = false; void a.morrer(); throw new Error('morreu') }
    feitos.push(n)
  })
  for (let n = 1; n <= 5; n++) await f.enfileirar(t('y', n))
  a.iniciar()
  await ate(() => feitos.length === 2)
  await new Promise((r) => setTimeout(r, 100))
  const b = consumidor(f, async (x) => { feitos.push((x.dados as { n: number }).n) })
  b.iniciar()
  await ate(() => feitos.length === 5, 8000)
  assert.deepEqual(feitos, [1, 2, 3, 4, 5])
  await b.parar()
})
