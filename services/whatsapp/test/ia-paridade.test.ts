/**
 * Paridade do painel da IA (453, 488, 484): cada rota nova contra o handler
 * de hoje, com os mesmos chamadores, a mesma semente e o mesmo relógio.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { rotasDaIa } from '../src/rotas/ia.js'
import { bancoDeTeste } from './_pg.js'
import { idsDe, normalizar, rodarOsDois, type Cenario, type Linha } from './legado/bancada.js'
import { CHAMADORES, SEMENTE_PESSOAS } from './legado/pessoas.js'

let b: Awaited<ReturnType<typeof bancoDeTeste>>
before(async () => { b = await bancoDeTeste() })
after(async () => { await b.fechar() })

const rota = (marca: string) => {
  const r = rotasDaIa.find((x) => x.marca === marca)
  if (!r) throw new Error('rota não registrada: ' + marca)
  return r
}
const GET = '453 whatsapp GET /whatsapp/ia ('
const PUT = '488 whatsapp PUT /whatsapp/ia ('
const SIM = '484 whatsapp POST /whatsapp/ia/simular ('

const GUARDADA = { identidade: 'Robô', modelo: 'z-ai/glm-5.2:free', nivel: 'inexistente', versao: 3, assinatura: '— Equipe', nuncaFazer: ['prazo', 'inexistente'], tom: null }
const SEMENTES: Record<string, Record<string, Linha[]>> = {
  guardada: { ...SEMENTE_PESSOAS, SystemSettings: [{ id: 'ss1', wa_ia: GUARDADA }] },
  texto: { ...SEMENTE_PESSOAS, SystemSettings: [{ id: 'ss1', wa_ia: JSON.stringify({ ...GUARDADA, modelo: 'inventado', nivel: 'constructor', promptMontado: 'PROMPT GRAVADO' }) }] },
  quebrada: { ...SEMENTE_PESSOAS, SystemSettings: [{ id: 'ss1', wa_ia: '{nao json' }] },
  sem: { ...SEMENTE_PESSOAS },
}
const OPENROUTER_OK = () => ({ status: 200, headers: {}, body: JSON.stringify({ choices: [{ message: { content: 'Olá, tudo bem?' } }] }) })

async function conferir(c: Cenario) {
  const { antigo, novo } = await rodarOsDois(c, b.pool)
  const ids = idsDe(c.semente)
  assert.deepEqual(normalizar(novo, ids), normalizar(antigo, ids))
  return antigo
}

type Caso = { nome: string; marca: string; semente: Record<string, Linha[]>; req: Cenario['req']; rede?: Cenario['rede']; segredos?: Record<string, string> }
const CASOS: Caso[] = [
  { nome: 'GET guardada, chave e host ok', marca: GET, semente: SEMENTES.guardada, req: { method: 'GET' }, segredos: { ia_api_key: 'sk' }, rede: () => ({ status: 401, headers: {}, body: '' }) },
  { nome: 'GET texto, sem chave, host bloqueado', marca: GET, semente: SEMENTES.texto, req: { method: 'GET' }, rede: () => { throw new Error('host not allowed: openrouter.ai '.repeat(10)) } },
  { nome: 'GET quebrada', marca: GET, semente: SEMENTES.quebrada, req: { method: 'GET' } },
  { nome: 'GET sem linha', marca: GET, semente: SEMENTES.sem, req: { method: 'GET' } },
  { nome: 'PUT completo', marca: PUT, semente: SEMENTES.guardada, req: { method: 'PUT', body: {
    identidade: 'X'.repeat(2100), tom: 'seco', contexto: 'ctx', nuncaFazerExtra: 'nunca isso', assinatura: '', nuncaFazer: ['preco', 'x', 'constructor'],
    chamarHumano: ['pediu', 'y'], modelo: 'nvidia/nemotron-3.5-lightning:free', nivel: 'equilibrada', tamanhoMax: '333.6' } } },
  { nome: 'PUT inválidos', marca: PUT, semente: SEMENTES.texto, req: { method: 'PUT', body: { modelo: 'nao', nivel: 'nao', tamanhoMax: 5000, identidade: 7, nuncaFazer: 'prazo' } } },
  { nome: 'PUT sem linha cria', marca: PUT, semente: SEMENTES.sem, req: { method: 'PUT', body: { tamanhoMax: 200 } } },
  { nome: 'PUT corpo vazio', marca: PUT, semente: SEMENTES.quebrada, req: { method: 'PUT' } },
  { nome: 'SIM ok', marca: SIM, semente: SEMENTES.guardada, req: { method: 'POST', body: { mensagem: '  meu PDV travou ' } }, segredos: { ia_api_key: 'sk' }, rede: OPENROUTER_OK },
  { nome: 'SIM prompt gravado e resposta vazia', marca: SIM, semente: SEMENTES.texto, req: { method: 'POST', body: { mensagem: 'oi' } }, segredos: { ia_api_key: 'sk' }, rede: () => ({ status: 200, headers: {}, body: '{"choices":[]}' }) },
  { nome: 'SIM recusado', marca: SIM, semente: SEMENTES.guardada, req: { method: 'POST', body: { mensagem: 'oi' } }, segredos: { ia_api_key: 'sk' }, rede: () => ({ status: 429, headers: {}, body: JSON.stringify({ error: { message: 'limite '.repeat(50) } }) }) },
  { nome: 'SIM recusado sem json', marca: SIM, semente: SEMENTES.guardada, req: { method: 'POST', body: { mensagem: 'oi' } }, segredos: { ia_api_key: 'sk' }, rede: () => ({ status: 500, headers: {}, body: 'erro' }) },
  { nome: 'SIM timeout', marca: SIM, semente: SEMENTES.guardada, req: { method: 'POST', body: { mensagem: 'oi' } }, segredos: { ia_api_key: 'sk' }, rede: () => { throw new Error('The operation was aborted due to timeout') } },
  { nome: 'SIM host', marca: SIM, semente: SEMENTES.guardada, req: { method: 'POST', body: { mensagem: 'oi' } }, segredos: { ia_api_key: 'sk' }, rede: () => { throw new Error('getaddrinfo ENOTFOUND') } },
  { nome: 'SIM sem chave', marca: SIM, semente: SEMENTES.guardada, req: { method: 'POST', body: { mensagem: 'oi' } } },
  { nome: 'SIM sem mensagem', marca: SIM, semente: SEMENTES.guardada, req: { method: 'POST', body: { mensagem: '   ' } }, segredos: { ia_api_key: 'sk' } },
]

describe('paridade do painel da IA', () => {
  for (const marca of [GET, PUT, SIM]) {
    test(`${marca} — guardas, com todos os chamadores`, async () => {
      const base = CASOS.find((c) => c.marca === marca)!
      for (const quem of CHAMADORES) {
        await conferir({ marca, rota: rota(marca), semente: base.semente, rede: base.rede, segredos: base.segredos, req: { ...base.req, user: quem.user, headers: quem.headers } })
          .catch((e) => { throw new Error(`chamador "${quem.nome}": ${e.message}`) })
      }
    })
  }
  for (const c of CASOS) {
    test(`${c.marca} — ${c.nome}`, async () => {
      const a = await conferir({ marca: c.marca, rota: rota(c.marca), semente: c.semente, rede: c.rede, segredos: c.segredos, req: { ...c.req, user: { id: 'u_adm' } } })
      assert.ok(a.status > 0)
    })
  }

  test('os casos chegam a desfechos diferentes (não é tudo 403)', async () => {
    const status = new Set<number>()
    for (const c of CASOS) {
      const a = await conferir({ marca: c.marca, rota: rota(c.marca), semente: c.semente, rede: c.rede, segredos: c.segredos, req: { ...c.req, user: { id: 'u_adm' } } })
      status.add(a.status)
    }
    assert.deepEqual([...status].sort(), [200, 400, 502, 503])
  })

  test('a bancada pega diferença (controle: a rota nova adulterada tem de reprovar)', async () => {
    const original = rota(PUT)
    const adulterada = { ...original, executar: async () => ({ status: 200, body: { success: true, data: {} } }) }
    await assert.rejects(conferir({ marca: PUT, rota: adulterada, semente: SEMENTES.guardada, req: { method: 'PUT', body: {}, user: { id: 'u_adm' } } }))
  })
})
