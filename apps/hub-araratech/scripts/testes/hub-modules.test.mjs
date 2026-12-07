// Grade do Hub: o card Faturamento aparece só para quem tem membership em `faturamento`,
// abre por https, e os outros cards ficam exatamente como no master.
//   node --test scripts/testes/hub-modules.test.mjs   (de apps/hub-araratech; Node com type stripping)
//   Exige BASE=<arquivo hub-modules.ts do master>; sem ele, reprova:
//   git show <master>:apps/hub-araratech/config/hub-modules.ts > /tmp/base.ts && BASE=/tmp/base.ts node --test …
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const { getHubModules } = await import(pathToFileURL(path.join(AQUI, '..', '..', 'config', 'hub-modules.ts')).href)

const m = (slug, role = 'user', name = slug) => ({ role, app: { slug, name } })
const OUTROS = ['portal-suporte', 'portal-crm', 'time-management', 'portal-cursos', 'central-gestao', 'portal-araratech']

test('membership em faturamento vira o card Faturamento, com o papel da membership', () => {
  const [card] = getHubModules([m('faturamento', 'admin', 'Faturamento')])
  assert.deepEqual(card, {
    id: 'faturamento',
    slug: 'faturamento',
    label: 'Faturamento',
    description: 'Faturas, orçamentos e cobrança',
    icon: '🧾',
    color: '#2A7F45',
    url: 'https://faturamento.arara-tech.com',
    role: 'admin',
    available: true,
  })
})

test('sem membership em faturamento, nenhum card Faturamento', () => {
  const grade = getHubModules(OUTROS.map((s) => m(s)))
  assert.equal(grade.length, OUTROS.length)
  assert.ok(!grade.some((c) => c.slug === 'faturamento' || c.label === 'Faturamento'))
  assert.deepEqual(getHubModules([]), [])
})

test('posição: depois da Central de Gestão e antes do AraraTech', () => {
  const ordem = getHubModules([...OUTROS, 'faturamento'].reverse().map((s) => m(s))).map((c) => c.slug)
  assert.deepEqual(ordem, ['portal-suporte', 'portal-crm', 'time-management', 'portal-cursos', 'central-gestao', 'faturamento', 'portal-araratech'])
})

test('todo card com destino abre por https (o código do handoff vai na URL)', () => {
  for (const c of getHubModules([...OUTROS, 'faturamento'].map((s) => m(s)))) {
    assert.ok(c.url && new URL(c.url).protocol === 'https:', `${c.slug}: ${c.url}`)
  }
})

test('os outros cards ficam idênticos aos do master', async () => {
  // Sem a base não há com o que comparar: reprova, em vez de pular com exit 0.
  assert.ok(process.env.BASE, 'BASE não informado: BASE=<hub-modules.ts do master> node --test …')
  const base = await import(pathToFileURL(process.env.BASE).href)
  const ms = OUTROS.map((s, i) => m(s, i % 2 ? 'admin' : 'user'))
  assert.deepEqual(getHubModules(ms), base.getHubModules(ms))
  assert.deepEqual(getHubModules([...ms, m('faturamento')]).filter((c) => c.slug !== 'faturamento'), base.getHubModules(ms))
})

test('sentinela: o arquivo chegou ao fim', () => {
  assert.ok(true)
})
