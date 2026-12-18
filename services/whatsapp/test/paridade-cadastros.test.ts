/**
 * Paridade dos cadastros: cada rota nova contra o handler de hoje, com os
 * mesmos chamadores, a mesma semente e o mesmo relógio.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { rotasDeCadastros } from '../src/rotas/cadastros.js'
import { bancoDeTeste } from './_pg.js'
import { idsDe, normalizar, rodarOsDois, type Cenario, type Linha } from './legado/bancada.js'
import { CHAMADORES, SEMENTE_PESSOAS } from './legado/pessoas.js'

let b: Awaited<ReturnType<typeof bancoDeTeste>>
before(async () => { b = await bancoDeTeste() })
after(async () => { await b.fechar() })

const rota = (marca: string) => {
  const r = rotasDeCadastros.find((x) => x.marca === marca)
  if (!r) throw new Error('rota não registrada: ' + marca)
  return r
}

const SEMENTE: Record<string, Linha[]> = {
  ...SEMENTE_PESSOAS,
  WaCloseReasons: [
    { id: 'wcr_b', name: 'Resolvido', active: true, position: 1, created_at: '2026-01-02T00:00:00.000Z', updated_at: '2026-01-02T00:00:00.000Z' },
    { id: 'wcr_a', name: 'Sem resposta', active: true, position: 0, created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z' },
    { id: 'wcr_c', name: 'Antigo', active: false, position: 2, created_at: '2026-01-03T00:00:00.000Z' },
    { id: 'wcr_d', name: 'Sem posição', created_at: '2026-01-04T00:00:00.000Z' },
  ],
  WaTags: [
    { id: 'wat_1', name: 'VIP', color: '#ff0000', active: true, created_at: '2026-01-01T00:00:00.000Z' },
    { id: 'wat_2', name: 'Sem cor', created_at: '2026-01-02T00:00:00.000Z' },
    { id: 'wat_3', name: 'Inativa', active: false, created_at: '2026-01-03T00:00:00.000Z' },
  ],
  WaDepartments: [
    { id: 'wad_1', name: 'Financeiro', slug: 'financeiro', menu_key: '1', color: '#00f', active: true, created_at: '2026-01-01T00:00:00.000Z' },
    { id: 'wad_2', name: 'Suporte', slug: 'suporte', menuKey: '2', created_at: '2026-01-02T00:00:00.000Z' },
  ],
  WaAutomationRules: [
    { id: 'waa_1', name: 'Avisar fila', trigger: 'entered_queue', action: 'notify_agents', conditions: null, action_params: { x: 1 }, active: true, created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z' },
  ],
  WaQuickReplies: [
    { id: 'waq_1', shortcut: '/oi', text: 'Olá!', active: true, created_at: '2026-01-01T00:00:00.000Z' },
    { id: 'waq_2', shortcut: '/x', text: 'Desligada', active: false, created_at: '2026-01-02T00:00:00.000Z' },
  ],
}

async function conferir(c: Cenario) {
  const { antigo, novo } = await rodarOsDois(c, b.pool)
  const ids = idsDe(c.semente)
  assert.deepEqual(normalizar(novo, ids), normalizar(antigo, ids))
  return antigo
}

type Pedido = Cenario['req']
const CASOS: Array<{ marca: string; pedidos: Pedido[] }> = [
  { marca: '441 whatsapp GET /whatsapp/close-reasons (', pedidos: [{ method: 'GET' }] },
  { marca: '474 whatsapp POST /whatsapp/close-reasons (', pedidos: [
    { method: 'POST', body: { name: '  Duplicado  ' } }, { method: 'POST', body: { name: '   ' } }, { method: 'POST' },
  ] },
  { marca: '461 whatsapp PATCH /whatsapp/close-reasons/:id (', pedidos: [
    { method: 'PATCH', params: { id: 'wcr_a' }, body: { name: ' Novo ', active: 0, position: '7' } },
    { method: 'PATCH', params: { id: 'wcr_a' }, body: {} },
    { method: 'PATCH', params: { id: 'nao_existe' }, body: { name: 'x' } },
  ] },
  { marca: '430 whatsapp DELETE /whatsapp/close-reasons/:id (', pedidos: [
    { method: 'DELETE', params: { id: 'wcr_b' } }, { method: 'DELETE', params: { id: 'nao_existe' } },
  ] },
  { marca: '458 whatsapp GET /whatsapp/tags (', pedidos: [{ method: 'GET' }] },
  { marca: '487 whatsapp POST /whatsapp/tags (', pedidos: [
    { method: 'POST', body: { name: 'Nova', color: '#123456' } }, { method: 'POST', body: { name: 'Sem cor' } }, { method: 'POST', body: {} },
  ] },
  { marca: '442 whatsapp GET /whatsapp/departments (', pedidos: [{ method: 'GET' }] },
  { marca: '475 whatsapp POST /whatsapp/departments (', pedidos: [
    { method: 'POST', body: { name: 'Vendas', slug: 'vendas', menuKey: '3', color: '#0f0' } },
    { method: 'POST', body: { name: 'Vendas' } },
  ] },
  { marca: '440 whatsapp GET /whatsapp/automations (', pedidos: [{ method: 'GET' }] },
  { marca: '473 whatsapp POST /whatsapp/automations (', pedidos: [
    { method: 'POST', body: { name: ' R ', conditions: { a: 1 }, actionParams: { b: 2 } } }, { method: 'POST', body: {} },
  ] },
  { marca: '460 whatsapp PATCH /whatsapp/automations/:id (', pedidos: [
    { method: 'PATCH', params: { id: 'waa_1' }, body: { active: false, name: 'X' } },
    { method: 'PATCH', params: { id: 'waa_x' }, body: {} },
  ] },
  { marca: '456 whatsapp GET /whatsapp/quick-replies (', pedidos: [{ method: 'GET' }] },
]

describe('paridade dos cadastros', () => {
  for (const caso of CASOS) {
    test(`${caso.marca} — guardas, com todos os chamadores`, async () => {
      for (const quem of CHAMADORES) {
        await conferir({ marca: caso.marca, rota: rota(caso.marca), semente: SEMENTE, req: { ...caso.pedidos[0], user: quem.user, headers: quem.headers } })
          .catch((e) => { throw new Error(`chamador "${quem.nome}": ${e.message}`) })
      }
    })
    test(`${caso.marca} — comportamento`, async () => {
      for (const p of caso.pedidos) {
        const a = await conferir({ marca: caso.marca, rota: rota(caso.marca), semente: SEMENTE, req: { ...p, user: { id: 'u_adm' } } })
        assert.ok(a.status > 0)
      }
    })
  }

  test('a bancada pega diferença (controle: a rota nova adulterada tem de reprovar)', async () => {
    const original = rota('441 whatsapp GET /whatsapp/close-reasons (')
    const adulterada = { ...original, executar: async () => ({ status: 200, body: { success: true, data: [] } }) }
    await assert.rejects(conferir({ marca: original.marca, rota: adulterada, semente: SEMENTE, req: { method: 'GET', user: { id: 'u_adm' } } }))
    const semGuarda = { ...original, guardas: [] }
    await assert.rejects(conferir({ marca: original.marca, rota: semGuarda, semente: SEMENTE, req: { method: 'GET', user: { id: 'u_usr' } } }))
  })
})
