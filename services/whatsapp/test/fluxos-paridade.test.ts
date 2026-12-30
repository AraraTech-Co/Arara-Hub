/**
 * Paridade do editor de fluxo (450, 451, 482, 462, 463, 483, 431) e do
 * simulador (490k): cada rota nova contra o handler de hoje, com os mesmos
 * chamadores, a mesma semente e o mesmo relógio.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { rotasDeFluxos } from '../src/rotas/fluxos.js'
import { bancoDeTeste } from './_pg.js'
import { idsDe, normalizar, rodarOsDois, type Cenario, type Linha } from './legado/bancada.js'
import { CHAMADORES, SEMENTE_PESSOAS } from './legado/pessoas.js'

let b: Awaited<ReturnType<typeof bancoDeTeste>>
before(async () => { b = await bancoDeTeste() })
after(async () => { await b.fechar() })

const rota = (marca: string) => {
  const r = rotasDeFluxos.find((x) => x.marca === marca)
  if (!r) throw new Error('rota não registrada: ' + marca)
  return r
}

const BOM = {
  root: 'm',
  nodes: [
    { id: 'm', type: 'menu', data: { label: 'Início', text: 'Olá {{nome}}', semRespostaMin: 15, options: [{ id: 'a', label: 'Atendente' }, { id: 'h', label: 'Horário' }, { id: 'q', label: 'Pergunta' }, { id: 's', label: 'Solta' }] } },
    { id: 'hd', type: 'handoff', data: { label: 'Pessoa', text: '' } },
    { id: 'c', type: 'condition', data: { check: 'businessHours' } },
    { id: 'aberto', type: 'content', data: { text: 'Estamos abertos, {{nome}}.', umaVezPorJanela: true } },
    { id: 'fechado', type: 'content', data: { text: 'Abrimos {{proxima_abertura}}.' } },
    { id: 'pq', type: 'question', data: { text: 'Seu e-mail?', validacao: 'email', tentativas: 2 } },
    { id: 'tg', type: 'tag', data: { tagsAplicar: ['VIP'], tagsRemover: ['Novo'] } },
    { id: 'dl', type: 'delay', data: { seconds: 5 } },
    { id: 'dl2', type: 'delay', data: { seconds: 2 } },
    { id: 'ia', type: 'assistant', data: { text: 'IA' } },
    { id: 'lembrete', type: 'content', data: { label: 'Lembrete', text: 'Ainda aí?' } },
    { id: 'solto', type: 'content', data: { text: 'ninguém chega aqui' } },
  ],
  edges: [
    { source: 'm', target: 'hd', sourceHandle: 'opt:a' },
    { source: 'm', target: 'c', sourceHandle: 'opt:h' },
    { source: 'm', target: 'pq', sourceHandle: 'opt:q' },
    { source: 'c', target: 'aberto', sourceHandle: 'true' },
    { source: 'c', target: 'fechado', sourceHandle: 'false' },
    { source: 'pq', target: 'tg' },
    { source: 'tg', target: 'dl' },
    { source: 'dl', target: 'dl2' },
    { source: 'dl2', target: 'dl' },
    { source: 'm', target: 'lembrete', sourceHandle: 'timeout' },
    { source: 'fechado', target: 'ia' },
  ],
}
const RUIM = {
  root: 'nao_existe',
  nodes: [
    { id: 'm', type: 'menu', data: { text: '', options: [{ id: 'x', label: '' }, { id: 'x', label: 'Dup' }, {}] } },
    { id: 'm', type: 'menu', data: {} },
    { id: 'z', type: 'inventado', data: {} },
    { id: 'q', type: 'question', data: { text: '', tentativas: 0, semRespostaMin: 2.5 } },
    { type: 'content' },
    'texto',
    { id: 'semdata', type: 'content' },
  ],
  edges: [{ source: 'fantasma', target: 'm' }, { source: 'm', target: 'fantasma' }],
}

const SEMENTE: Record<string, Linha[]> = {
  ...SEMENTE_PESSOAS,
  SystemSettings: [{ id: 'ss1', wa_avisos: JSON.stringify({ prazo_min: 12.4 }), waHorario: { fuso: 'America/Sao_Paulo', atendimento: { 2: [['08:00', '18:00']] } } }],
  WaFlows: [
    { id: 'waf_b', name: 'Segundo', enabled: true, priority: 1, draft: BOM, published: BOM, version: 2, created_at: '2026-01-02T00:00:00.000Z', updated_at: '2026-01-05T00:00:00.000Z' },
    { id: 'waf_a', name: 'Primeiro', enabled: false, priority: 1, draft: RUIM, published: BOM, version: 4, created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-04T00:00:00.000Z' },
    { id: 'waf_c', name: 'Sem publicar', priority: 0, draft: JSON.stringify(BOM), published: null, created_at: '2026-01-03T00:00:00.000Z', updated_at: '2026-01-03T00:00:00.000Z' },
    { id: 'waf_d', name: 'Vazio', enabled: true, priority: -1, draft: null, published: null, version: 0, created_at: '2026-01-03T00:00:00.000Z', updated_at: '2026-01-03T00:00:00.000Z' },
    { id: 'waf_e', name: 'Rascunho inválido', enabled: true, priority: 3, draft: '{nao e json', published: null, version: 0, created_at: '2026-01-06T00:00:00.000Z', updated_at: '2026-01-06T00:00:00.000Z' },
  ],
}

async function conferir(c: Cenario) {
  const { antigo, novo } = await rodarOsDois(c, b.pool)
  const ids = idsDe(c.semente)
  assert.deepEqual(normalizar(novo, ids), normalizar(antigo, ids))
  return antigo
}

type Pedido = Cenario['req']
const SIM = '490k whatsapp POST /whatsapp/flows/:id/simular ('
const simula = (body: unknown, id = 'waf_b'): Pedido => ({ method: 'POST', params: { id }, body })
const CASOS: Array<{ marca: string; pedidos: Pedido[]; semente?: Record<string, Linha[]>; agora?: number }> = [
  { marca: '450 whatsapp GET /whatsapp/flows (', pedidos: [{ method: 'GET' }] },
  { marca: '451 whatsapp GET /whatsapp/flows/:id (', pedidos: [
    { method: 'GET', params: { id: 'waf_a' } }, { method: 'GET', params: { id: 'waf_c' } }, { method: 'GET', params: { id: 'waf_d' } },
    { method: 'GET', params: { id: 'nao_existe' } },
  ] },
  { marca: '482 whatsapp POST /whatsapp/flows (', pedidos: [
    { method: 'POST', body: { name: '  Novo fluxo ' } }, { method: 'POST', body: { name: '   ' } }, { method: 'POST' },
  ] },
  { marca: '462 whatsapp PATCH /whatsapp/flows/:id (', pedidos: [
    { method: 'PATCH', params: { id: 'waf_a' }, body: { graph: BOM } },
    { method: 'PATCH', params: { id: 'waf_a' }, body: { graph: RUIM } },
    { method: 'PATCH', params: { id: 'waf_a' }, body: { graph: { nodes: [] } } },
    { method: 'PATCH', params: { id: 'waf_a' }, body: { graph: [1] } },
    { method: 'PATCH', params: { id: 'waf_a' }, body: { graph: { nodes: [{ id: 'a', type: 'content', data: {} }], edges: 'x' } } },
    { method: 'PATCH', params: { id: 'waf_a' }, body: { graph: { nodes: [{ id: 'constructor', type: 'handoff', data: { text: 'x' } }] } } },
    { method: 'PATCH', params: { id: 'waf_a' }, body: {} },
    { method: 'PATCH', params: { id: 'nao_existe' }, body: { graph: BOM } },
  ] },
  { marca: '463 whatsapp PATCH /whatsapp/flows/:id/settings (', pedidos: [
    { method: 'PATCH', params: { id: 'waf_a' }, body: { name: '  Renomeado ', enabled: 1, priority: '5' } },
    { method: 'PATCH', params: { id: 'waf_b' }, body: { priority: '2.5', enabled: '' } },
    { method: 'PATCH', params: { id: 'waf_b' }, body: {} },
    { method: 'PATCH', params: { id: 'nao_existe' }, body: { name: 'x' } },
  ] },
  { marca: '483 whatsapp POST /whatsapp/flows/:id/publish (', pedidos: [
    { method: 'POST', params: { id: 'waf_b' } }, { method: 'POST', params: { id: 'waf_c' } }, { method: 'POST', params: { id: 'waf_a' } },
    { method: 'POST', params: { id: 'waf_d' } }, { method: 'POST', params: { id: 'waf_e' } }, { method: 'POST', params: { id: 'nao_existe' } },
  ] },
  { marca: '431 whatsapp DELETE /whatsapp/flows/:id (', pedidos: [
    { method: 'DELETE', params: { id: 'waf_b' } }, { method: 'DELETE', params: { id: 'nao_existe' } },
  ] },
  { marca: SIM, pedidos: [
    simula({}),
    simula({ mensagens: ['oi'] }, 'waf_c'),
    simula({ mensagens: ['oi', 'nada', '1', 'mais'] }),
    simula({ mensagens: ['2'], agora: '2026-12-15T13:00:00.000Z' }),
    simula({ mensagens: ['2', '2'], estado: { menu_node: 'm', ausencia_avisada: true }, agora: '2026-12-15T23:00:00.000Z' }),
    simula({ mensagem: 'Horário', horario: { atendimento: {}, excecoes: { '2026-12-15': [['00:00', '23:59']] } } }),
    simula({ mensagens: ['oi', '3', 'x', 'y'], estado: { nome: 'Ana' } }),
    simula({ mensagens: ['oi', '3', 'ana@ex.com.br'] }),
    simula({ mensagens: ['oi', '4'] }),
    simula({ mensagens: [{ semResposta: true }] }),
    simula({ mensagens: ['oi', { semResposta: true }, { semResposta: true }] }),
    simula({ graph: { nodes: [{ id: 'p', type: 'question', data: { text: 'Q', validacao: 'cnpj', tentativas: 1 } }], edges: [{ source: 'p', target: 'p', sourceHandle: 'fail' }] }, mensagens: ['a', 'b'] }),
    simula({ graph: { nodes: [{ id: 'p', type: 'question', data: { text: 'Q', validacao: 'constructor' } }] }, mensagens: ['x', 'y'] }),
    simula({ graph: { nodes: [{ id: 'p', type: 'question', data: { text: 'Q', validacao: 'telefone' } }] }, mensagens: ['x', '11 99999-0000'] }),
    simula({ graph: { nodes: [{ id: 'p', type: 'menu', data: { text: 'M', options: [{ id: 'o', label: 'Op' }] } }] }, mensagens: ['x', { semResposta: true }] }),
    simula({ graph: JSON.stringify({ nodes: [{ id: 'k', type: 'content' }] }) }),
    simula({ graph: '{ruim' }),
    simula({ graph: { nodes: [] } }, 'nao_existe'),
    simula({}, 'waf_d'),
    simula({ mensagens: [null, 0, 'Atendente'] }),
  ] },
]

describe('paridade do editor de fluxo', () => {
  for (const caso of CASOS) {
    test(`${caso.marca} — guardas, com todos os chamadores`, async () => {
      for (const quem of CHAMADORES) {
        await conferir({ marca: caso.marca, rota: rota(caso.marca), semente: SEMENTE, req: { ...caso.pedidos[0], user: quem.user, headers: quem.headers } })
          .catch((e) => { throw new Error(`chamador "${quem.nome}": ${e.message}`) })
      }
    })
    test(`${caso.marca} — comportamento`, async () => {
      for (const [i, p] of caso.pedidos.entries()) {
        const a = await conferir({ marca: caso.marca, rota: rota(caso.marca), semente: SEMENTE, req: { ...p, user: { id: 'u_adm' } } })
          .catch((e) => { throw new Error(`pedido ${i}: ${e.message}`) })
        assert.ok(a.status > 0)
      }
    })
  }

  test('463 com prioridade que não é número: o estado só difere no NaN, que o banco de lá também gravaria como null', async () => {
    const marca = '463 whatsapp PATCH /whatsapp/flows/:id/settings ('
    const c: Cenario = { marca, rota: rota(marca), semente: SEMENTE, req: { method: 'PATCH', params: { id: 'waf_b' }, body: { priority: 'abc' }, user: { id: 'u_adm' } } }
    const { antigo, novo } = await rodarOsDois(c, b.pool)
    const ids = idsDe(c.semente)
    // A camada de teste guarda o objeto em memória (NaN); a plataforma grava
    // JSON, onde NaN vira null — o mesmo que o novo devolve.
    const comoJson = JSON.parse(JSON.stringify(normalizar(antigo, ids)))
    assert.deepEqual(normalizar(novo, ids), comoJson)
    assert.ok(Number.isNaN(antigo.estado.WaFlows.find((f) => f.id === 'waf_b')!.priority))
  })

  test('450 sem fluxo nenhum semeia o padrão (no ar)', async () => {
    const a = await conferir({ marca: '450 whatsapp GET /whatsapp/flows (', rota: rota('450 whatsapp GET /whatsapp/flows ('), semente: SEMENTE_PESSOAS, req: { method: 'GET', user: { id: 'u_sup' } } })
    assert.equal(a.estado.WaFlows.length, 1)
  })

  test('490k: perfil sem nível e leitura do perfil que falha', async () => {
    const semFluxo = { ...SEMENTE_PESSOAS, Profile: [...SEMENTE_PESSOAS.Profile, { id: 'u_sem', active: true }] }
    const a = await conferir({ marca: SIM, rota: rota(SIM), semente: semFluxo, req: { ...simula({}), user: { id: 'u_sem' } } })
    assert.equal(a.status, 403)
  })

  test('as respostas variam (o simulador não devolve sempre a mesma coisa)', async () => {
    const vistos = new Set<string>()
    for (const p of CASOS.find((c) => c.marca === SIM)!.pedidos) {
      const a = await conferir({ marca: SIM, rota: rota(SIM), semente: SEMENTE, req: { ...p, user: { id: 'u_sup' } } })
      vistos.add(JSON.stringify(a.body))
    }
    assert.ok(vistos.size >= 15, 'só ' + vistos.size + ' respostas distintas')
  })

  test('a bancada pega diferença (controle: a rota nova adulterada tem de reprovar)', async () => {
    const original = rota(SIM)
    const adulterada = { ...original, executar: async () => ({ status: 200, body: { success: true, data: {} } }) }
    await assert.rejects(conferir({ marca: SIM, rota: adulterada, semente: SEMENTE, req: { ...simula({}), user: { id: 'u_adm' } } }))
    const semGuarda = { ...rota('482 whatsapp POST /whatsapp/flows ('), guardas: [] }
    await assert.rejects(conferir({ marca: semGuarda.marca, rota: semGuarda, semente: SEMENTE, req: { method: 'POST', body: { name: 'x' }, user: { id: 'u_sup' } } }))
  })
})
