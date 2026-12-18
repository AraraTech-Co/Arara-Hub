/**
 * Paridade, função a função, dos auxiliares de `src/conversas` que leem ou
 * gravam dados: última mensagem, token da conta, trava por id, identificação
 * do cliente, push, nome de grupo em segundo plano e a guarda dos avisos.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { T } from '../src/db/esquema.js'
import { avSoAdmin } from '../src/conversas/avisos.js'
import { barrarPorContaPorId, tokenDaConta } from '../src/conversas/conta.js'
import { buscarNomeEmSegundoPlano } from '../src/conversas/grupo.js'
import { resolverClientePorTelefone } from '../src/conversas/identificar.js'
import { ultimaGravadaDaConversa, ultimasPorConversa } from '../src/conversas/mensagens.js'
import { enfileirarPush } from '../src/conversas/push.js'
import { bancoDeTeste } from './_pg.js'
import { antigo, funcoesInternas, json, ladoAntigo, ladoNovo, semApelidos, semIdGerado, type Opcoes, type Rede } from './conversas-_apoio.js'
import { IDS_CONVERSAS, SEMENTE } from './conversas-_semente.js'
import { CHAMADORES } from './legado/pessoas.js'

let b: Awaited<ReturnType<typeof bancoDeTeste>>
before(async () => { b = await bancoDeTeste() })
after(async () => { await b.fechar() })

describe('lastMessagesByConv', () => {
  test('432 (a janela inteira) = ultimasPorConversa, objeto a objeto, com o anexo mascarado', async () => {
    const A = ladoAntigo(SEMENTE)
    const velho = await antigo('432 whatsapp GET /whatsapp (').lastMessagesByConv(A.ctx.models.WhatsAppMessage)
    await ladoNovo(b.pool, SEMENTE)
    const novo = await ultimasPorConversa(b.pool, [...IDS_CONVERSAS, 'wac_fantasma'])
    assert.deepEqual(semApelidos(json(novo)), semApelidos(json(velho)))
    assert.deepEqual(Object.keys(novo).sort(), ['wac_1', 'wac_2', 'wac_4', 'wac_6', 'wac_fantasma'])
    assert.equal(novo.wac_1.media_data, '1')
  })

  test('a 6ca70d8c (as 39 cópias sem chamador) dá a mesma escolha que a 432', async () => {
    const A = ladoAntigo(SEMENTE)
    const velho = await antigo('441 whatsapp GET /whatsapp/close-reasons (').lastMessagesByConv(A.ctx.models.WhatsAppMessage)
    await ladoNovo(b.pool, SEMENTE)
    const novo = await ultimasPorConversa(b.pool, [...IDS_CONVERSAS, 'wac_fantasma'])
    assert.deepEqual(Object.fromEntries(Object.entries(novo).map(([k, v]) => [k, v.id])), Object.fromEntries(Object.entries(velho as Record<string, any>).map(([k, v]) => [k, v.id])))
  })

  test('só lê as conversas pedidas', async () => {
    await ladoNovo(b.pool, SEMENTE)
    assert.deepEqual(Object.keys(await ultimasPorConversa(b.pool, ['wac_2'])), ['wac_2'])
    assert.deepEqual(await ultimasPorConversa(b.pool, []), {})
  })

  test('459 (limit 1: a última gravada) = ultimaGravadaDaConversa', async () => {
    for (const id of [...IDS_CONVERSAS, 'wac_fantasma', 'nada']) {
      const A = ladoAntigo(SEMENTE)
      const velho = await antigo('459 whatsapp PATCH /whatsapp/:id (').lastMessagesByConv(A.ctx.models.WhatsAppMessage, id)
      await ladoNovo(b.pool, SEMENTE)
      const novo = await ultimaGravadaDaConversa(b.pool, id)
      // O antigo não mascara aqui (lê o anexo inteiro); só a existência é usada.
      const sem = (o: any) => Object.fromEntries(Object.entries(semApelidos(json(o)) as Record<string, any>).map(([k, v]) => [k, { ...v, media_data: v.media_data ? '1' : v.media_data }]))
      assert.deepEqual(sem(novo), sem(velho), id)
    }
  })
})

describe('token e trava por conta', () => {
  test('_tokenDaConta = tokenDaConta (conta default, nomeada com e sem segredo próprio, cofre que falha)', async () => {
    const contas = [undefined, null, '', '  ', 'default', ' c2 ', 'c2', 'c3', 0]
    for (const op of [
      { segredos: { whatsapp_token: 'T0', whatsapp_token_c2: 'T2' } },
      { segredos: { whatsapp_token_c2: 'T2' } },
      { segredos: {} },
      { segredoLanca: true },
    ] as Opcoes[]) {
      const A = ladoAntigo(SEMENTE, op)
      const N = await ladoNovo(b.pool, {}, op)
      const c = antigo('432 whatsapp GET /whatsapp (')
      const c490n = antigo('490n whatsapp POST /whatsapp/conversa/nova (')
      for (const conta of contas) {
        const esperado = await c._tokenDaConta(A.ctx, conta)
        assert.equal(await c490n._tokenDaConta(A.ctx, conta), esperado)
        assert.equal(await tokenDaConta(N.ctx, conta), esperado, `${JSON.stringify(op)} ${String(conta)}`)
      }
    }
  })

  test('_barrarPorContaPorId (as duas variantes) = barrarPorContaPorId, com todos os chamadores', async () => {
    for (const marca of ['429 whatsapp DELETE /whatsapp/:id/tags (', '436 whatsapp GET /whatsapp/:id/stream (']) {
      for (const quem of [...CHAMADORES, { nome: 'grant da c2', user: { id: 'u_conta' } }]) {
        for (const id of ['', 'wac_1', 'wac_2', 'wac_4', 'nao_existe']) {
          const op = { user: quem.user, headers: quem.headers }
          const A = ladoAntigo(SEMENTE, op)
          const r = await antigo(marca)._barrarPorContaPorId(A.ctx, id)
          const velho = r ? { status: A.enviado.status, body: A.enviado.body } : null
          const N = await ladoNovo(b.pool, SEMENTE, op)
          const novo = await barrarPorContaPorId(N.ctx, id)
          assert.deepEqual(json(novo), json(velho), `${marca} ${quem.nome} ${id}`)
        }
      }
    }
  })
})

describe('resolveClientUserByPhone', () => {
  const TELEFONES = [
    '5511955554444', '11955554444', '+55 (11) 95555-4444', '5511955554444@s.whatsapp.net', '5511966665555',
    '5511999990001', '5511999990002', '11988887777', '5511977770000', '123', '', null,
    '123456789012345@lid', '123456789012345', '5511900001111',
  ]
  const variantes = [
    { nome: '433 (topo)', fn: () => antigo('433 whatsapp GET /whatsapp/:id (').resolveClientUserByPhone, op: { comLid: false } as const },
    { nome: '466 (interna)', fn: () => funcoesInternas('466 whatsapp POST /whatsapp/:id/identify (', ['phoneDigits', 'phoneTail', 'resolveClientUserByPhone']).resolveClientUserByPhone, op: { comLid: false } as const },
  ]
  for (const v of variantes) {
    test(`${v.nome} = resolverClientePorTelefone({ comLid: false })`, async () => {
      const fn = v.fn()
      for (const tel of TELEFONES) {
        const A = ladoAntigo(SEMENTE)
        const N = await ladoNovo(b.pool, SEMENTE)
        assert.deepEqual(json(await resolverClientePorTelefone(N.ctx, tel, v.op)), json(await fn(A.ctx, tel)), String(tel))
      }
    })
  }

  test('485 (interna, com LID) = resolverClientePorTelefone({ comLid: true, lid })', async () => {
    const fn = funcoesInternas('485 whatsapp POST /whatsapp/inbound (', ['phoneDigits', 'phoneTail', 'ehLidSalvo', 'resolveClientUserByPhone']).resolveClientUserByPhone
    const LIDS = [undefined, '', '123456789012345@lid', '999@lid']
    let identificados = 0
    for (const tel of TELEFONES) {
      for (const lid of LIDS) {
        const A = ladoAntigo(SEMENTE)
        const N = await ladoNovo(b.pool, SEMENTE)
        const velho = json(await fn(A.ctx, tel, lid))
        assert.deepEqual(json(await resolverClientePorTelefone(N.ctx, tel, { comLid: true, lid })), velho, `${tel} ${lid}`)
        if (velho.identified) identificados++
      }
    }
    assert.ok(identificados > 10)
  })

  test('as variantes divergem de fato com um LID no lugar do telefone (o parâmetro não é enfeite)', async () => {
    const N = await ladoNovo(b.pool, { ...SEMENTE, ClientUser: [{ id: 'cu_lid', whatsapp: '5556789012345' }] })
    const semLid = await resolverClientePorTelefone(N.ctx, '123456789012345', { comLid: false })
    const comLid = await resolverClientePorTelefone(N.ctx, '123456789012345', { comLid: true })
    assert.equal(semLid.client_user_id, 'cu_lid')
    assert.equal(comLid.client_user_id, null)
    assert.equal(comLid.company_contact_id, 'cc_lid')
  })
})

describe('_enfileirarPush', () => {
  test('= enfileirarPush (inscrito, desligado, sem preferência, sem inscrição, sem usuário)', async () => {
    const c = antigo('468 whatsapp POST /whatsapp/:id/reassign (')
    const casos: Array<[unknown, string]> = [['u_sup', 'nova_conversa'], ['u_adm', 'nova_conversa'], ['u_adm', 'transferencia'], ['u_adm', 'tipo_sem_preferencia'], ['u_dev', 'x'], ['u_usr', 'x'], [null, 'x'], [7, 'x']]
    let criados = 0
    for (const [quem, tipo] of casos) {
      const A = ladoAntigo(SEMENTE)
      await c._enfileirarPush(A.ctx, quem, tipo, 'T'.repeat(130), 'C'.repeat(310), null)
      const N = await ladoNovo(b.pool, SEMENTE)
      await enfileirarPush(N.ctx, quem, tipo, 'T'.repeat(130), 'C'.repeat(310), null)
      const velho = A.camada.linhas('PushNaFila')
      assert.deepEqual(semIdGerado(N.camada.linhas('PushNaFila')), semIdGerado(velho), `${quem} ${tipo}`)
      criados += velho.length
    }
    assert.equal(criados, 4)
  })
})

describe('nome do grupo em segundo plano (432)', () => {
  const resposta = (info: unknown, lista: unknown): Rede => (url) => ({
    status: 200,
    headers: {},
    body: url.endsWith('/group/info') ? (typeof info === 'string' ? info : JSON.stringify(info)) : JSON.stringify(lista),
  })
  const CASOS: Array<{ nome: string; conv: string; jid: string; conta: unknown; rede: Rede; segredos?: Record<string, string> }> = [
    { nome: 'info com assunto', conv: 'wac_2', jid: '120363000000000001@g.us', conta: 'c2', rede: resposta({ data: { participants: [{ Name: 'Pessoa' }], subject: 'Grupo X' } }, []) },
    { nome: 'info sem nome, lista com', conv: 'wac_2', jid: '120363000000000001@g.us', conta: 'c2', rede: resposta('<html>', { groups: [{ JID: '120363000000000001@g.us', GroupName: { Name: 'Da Lista' } }] }) },
    { nome: 'nenhum nome', conv: 'wac_2', jid: '120363000000000001@g.us', conta: 'c2', rede: resposta({}, { groups: [{ JID: '999@g.us', Name: 'Outro' }] }) },
    { nome: 'conversa já tem nome', conv: 'wac_1', jid: '1@g.us', conta: null, rede: resposta({ subject: 'Novo' }, []) },
    { nome: 'conversa inexistente', conv: 'nao', jid: '1@g.us', conta: null, rede: resposta({ subject: 'Novo' }, []) },
    { nome: 'sem token', conv: 'wac_2', jid: '1@g.us', conta: 'c2', rede: resposta({ subject: 'Novo' }, []), segredos: {} },
  ]
  for (const k of CASOS) {
    test(`_buscarNomeEmSegundoPlano = buscarNomeEmSegundoPlano — ${k.nome}`, async () => {
      const op: Opcoes = { rede: k.rede, segredos: k.segredos ?? { whatsapp_token: 'T0', whatsapp_token_c2: 'T2' } }
      const A = ladoAntigo(SEMENTE, op)
      const c = antigo('432 whatsapp GET /whatsapp (')
      await c._buscarNomeEmSegundoPlano(A.ctx, c.model(A.ctx), k.conv, k.jid, k.conta)
      const N = await ladoNovo(b.pool, SEMENTE, op)
      await buscarNomeEmSegundoPlano(N.ctx, k.conv, k.jid, k.conta)
      assert.deepEqual(N.chamadas, A.chamadas)
      const antes = A.camada.linhas('WhatsAppConversation').find((x) => x.id === k.conv)
      const depois = await T.conversas.porId(b.pool, k.conv)
      assert.equal(depois?.contact_name ?? null, antes?.contact_name ?? null)
      // Gravou só o nome: o updated_at continua o da semente.
      assert.equal(depois?.updated_at ?? null, antes?.updated_at ?? null)
    })
  }
})

describe('_avSoAdmin', () => {
  test('= avSoAdmin, com todos os chamadores', async () => {
    const c = antigo('490n whatsapp GET /whatsapp/avisos (')
    for (const quem of [...CHAMADORES, { nome: 'vendedor', user: { id: 'u_vend' } }]) {
      const op = { user: quem.user, headers: quem.headers }
      const semente = { ...SEMENTE, Profile: [...SEMENTE.Profile, { id: 'u_vend', role: 'vendedor' }] }
      const A = ladoAntigo(semente, op)
      const r = await c._avSoAdmin(A.ctx)
      const velho = r.resposta ? { resposta: { status: A.enviado.status, body: A.enviado.body } } : r
      const N = await ladoNovo(b.pool, semente, op)
      assert.deepEqual(json(await avSoAdmin(N.ctx)), json(velho), quem.nome)
    }
  })
})
