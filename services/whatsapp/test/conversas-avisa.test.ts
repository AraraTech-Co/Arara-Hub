/**
 * Paridade do cliente da Avisa: cada chamada que um handler de hoje faz por
 * `ctx.fetch` (URL, método, cabeçalhos — com a ordem das chaves — e o corpo
 * CRU, byte a byte) sai igual do `ClienteAvisa`.
 *
 * Dois jeitos de obter as chamadas antigas:
 *   - funções de topo, chamadas direto (464 `entregarNoWhatsApp` e
 *     `entregarArquivoNoWhatsApp`, 434 `_marcarLidaNoWhatsApp`, 432
 *     `_nomeDoGrupoAvisa`), com o lado novo recomposto em cima do cliente;
 *   - handlers inteiros (443, 449, 476, 481, 490i), rodados com guarda e
 *     tudo; o lado novo repete cada chamada gravada pelo método do cliente que
 *     corresponde ao endpoint, com os argumentos tirados do corpo gravado.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { AVISA_BASE, ClienteAvisa, formasDoNumero } from '../src/avisa/cliente.js'
import { nomeDoGrupoAvisa } from '../src/conversas/grupo.js'
import type { Contexto, FetchResposta } from '../src/nucleo/contexto.js'
import { bancoDeTeste } from './_pg.js'
import { AGORA, antigo, ladoAntigo, ladoNovo, type Chamada, type Opcoes, type Rede } from './conversas-_apoio.js'
import { SEMENTE } from './conversas-_semente.js'
import { carregarAntigo, dataFixa } from './legado/carregar.js'

let b: Awaited<ReturnType<typeof bancoDeTeste>>
before(async () => { b = await bancoDeTeste() })
after(async () => { await b.fechar() })

const SEGREDOS = { whatsapp_token: 'T0', whatsapp_token_c2: 'T2' }
const sucesso = (r: FetchResposta | null) => !!r && r.status >= 200 && r.status < 300

/** Rede que recusa as `n` primeiras chamadas (500) e aceita as outras. */
function recusa(n: number): Rede {
  let i = 0
  return () => (i++ < n ? { status: 500, headers: {}, body: '<html>erro' } : { status: 200, headers: {}, body: '{"ok":true}' })
}

/** O `entregarNoWhatsApp` de 464 recomposto sobre o cliente (o que a rota nova fará). */
async function entregarTexto(ctx: Contexto, numero: string, texto: string, citar: unknown, conta: unknown) {
  const avisa = await ClienteAvisa.daConta(ctx, conta)
  if (!avisa) return
  let formas = formasDoNumero(numero)
  if (/@g\.us$/i.test(numero)) {
    if (sucesso(await avisa.enviarTextoGrupo(numero, texto))) return
    formas = []
  }
  for (const f of formas) if (sucesso(await avisa.enviarTexto(f, texto, citar as any))) return
}

/** O `entregarArquivoNoWhatsApp` de 464 recomposto sobre o cliente. */
async function entregarArquivo(ctx: Contexto, numero: string, anexo: { mime: string; base64: string; dataUri: string; nome: string }, conta: unknown) {
  const avisa = await ClienteAvisa.daConta(ctx, conta)
  if (!avisa) return
  if (anexo.mime.indexOf('image/') === 0) await avisa.enviarImagem(numero, anexo.dataUri)
  else if (anexo.mime.indexOf('audio/') === 0 && anexo.mime.indexOf('ogg') >= 0) await avisa.enviarAudio(numero, anexo.base64)
  else await avisa.enviarDocumento(numero, anexo.dataUri, anexo.nome)
}

/** Repete uma chamada gravada pelo método do cliente que corresponde ao endpoint. */
async function repetir(avisa: ClienteAvisa, c: Chamada): Promise<void> {
  assert.ok(c.url.startsWith(AVISA_BASE + '/'), c.url)
  const caminho = c.url.slice(AVISA_BASE.length)
  const x = c.body === undefined ? undefined : JSON.parse(c.body)
  switch (`${c.method} ${caminho}`) {
    case 'POST /actions/sendMessage':
      await avisa.enviarTexto(x.number, x.message, x.contextInfo ? { stanzaId: x.contextInfo.StanzaId, participant: x.contextInfo.Participant } : null)
      return
    case 'POST /actions/sendMessageGroup': await avisa.enviarTextoGrupo(x.groupId, x.message); return
    case 'POST /actions/markreadMessage': await avisa.marcarLida(x.sender, x.chat, x.id); return
    case 'POST /actions/reactMessage': await avisa.reagir(x); return
    case 'POST /actions/editMessage': await avisa.editar(x.number, x.id, x.message); return
    case 'POST /actions/deleteMessage': await avisa.apagar(x.number, x.id); return
    case 'GET /instance/status': await avisa.statusDaInstancia(); return
    case 'GET /webhook': await avisa.lerWebhook(); return
    case 'POST /webhook': await avisa.gravarWebhook(x.webhook); return
    case 'POST /group/info': await avisa.grupoInfo(x.groupId); return
    case 'GET /group/list': await avisa.grupoLista(); return
    default: throw new Error('endpoint sem método no cliente: ' + c.method + ' ' + caminho)
  }
}

describe('envio de texto (464 entregarNoWhatsApp)', () => {
  const CASOS: Array<{ nome: string; numero: string; citar?: unknown; conta: unknown; recusas: number }> = [
    { nome: '13 dígitos, primeira aceita', numero: '5511988887777', conta: null, recusas: 0 },
    { nome: '13 dígitos, cai para 12', numero: '5511988887777', conta: null, recusas: 1 },
    { nome: '12 dígitos, cai para 13, conta c2', numero: '551188887777', conta: 'c2', recusas: 1 },
    { nome: 'nenhuma aceita', numero: '551188887777', conta: 'c3', recusas: 9 },
    { nome: 'citando', numero: '5511988887777', citar: { stanzaId: 'ABC', participant: '5511999990001@s.whatsapp.net' }, conta: null, recusas: 0 },
    { nome: 'citação sem stanzaId não vai', numero: '5511988887777', citar: { participant: 'p' }, conta: null, recusas: 0 },
    { nome: 'grupo aceito', numero: '120363000000000001@g.us', conta: 'c2', recusas: 0 },
    { nome: 'grupo recusado não tenta número', numero: '120363000000000001@g.us', conta: null, recusas: 1 },
    { nome: 'outro tamanho: uma forma só', numero: '5511999', conta: null, recusas: 1 },
  ]
  for (const k of CASOS) {
    test(k.nome, async () => {
      const A = ladoAntigo({}, { segredos: SEGREDOS, rede: recusa(k.recusas) })
      await antigo('464 whatsapp POST /whatsapp (').entregarNoWhatsApp(A.ctx, k.numero, 'olá\nmundo "aspas" ✓', k.citar ?? null, k.conta)
      const N = await ladoNovo(b.pool, {}, { segredos: SEGREDOS, rede: recusa(k.recusas) })
      await entregarTexto(N.ctx, k.numero, 'olá\nmundo "aspas" ✓', k.citar ?? null, k.conta)
      assert.ok(A.chamadas.length > 0)
      assert.deepEqual(N.chamadas, A.chamadas)
    })
  }
})

describe('envio de arquivo (464 entregarArquivoNoWhatsApp)', () => {
  for (const mime of ['image/png', 'audio/ogg', 'audio/mpeg', 'application/pdf']) {
    test(mime, async () => {
      const anexo = { mime, base64: 'QUJD', dataUri: `data:${mime};base64,QUJD`, nome: 'arq.bin' }
      const A = ladoAntigo({}, { segredos: SEGREDOS })
      await antigo('464 whatsapp POST /whatsapp (').entregarArquivoNoWhatsApp(A.ctx, '5511988887777', anexo, 'c2')
      const N = await ladoNovo(b.pool, {}, { segredos: SEGREDOS })
      await entregarArquivo(N.ctx, '5511988887777', anexo, 'c2')
      assert.equal(A.chamadas.length, 1)
      assert.deepEqual(N.chamadas, A.chamadas)
    })
  }
})

describe('marcar como lida (434 _marcarLidaNoWhatsApp) e nome do grupo (432 _nomeDoGrupoAvisa)', () => {
  test('marcarLida repete as chamadas de 434 (vários remetentes, chat sem @)', async () => {
    const conv = { id: 'wac_g', remote_jid: '120363000000000001@g.us', conta_id: 'c2' }
    const todas = [
      { conversation_id: 'wac_g', message_id: 'M1', sender_jid: '5511911111111@s.whatsapp.net', timestamp: '2026-12-15T10:00:00.000Z' },
      { conversation_id: 'wac_g', message_id: 'M2', sender_jid: '5511922222222@s.whatsapp.net', timestamp: '2026-12-15T10:01:00.000Z' },
      { conversation_id: 'wac_g', message_id: 'M3', sender_jid: '5511911111111@s.whatsapp.net', timestamp: '2026-12-15T10:02:00.000Z' },
      { conversation_id: 'wac_g', message_id: 'local_1', timestamp: '2026-12-15T10:03:00.000Z' },
    ]
    for (const c of [conv, { ...conv, remote_jid: '5511933333333', conta_id: null }]) {
      const A = ladoAntigo({}, { segredos: SEGREDOS })
      await antigo('434 whatsapp GET /whatsapp/:id/messages (')._marcarLidaNoWhatsApp(A.ctx, c, todas, 'wac_g')
      assert.ok(A.chamadas.length >= 1)
      const N = await ladoNovo(b.pool, {}, { segredos: SEGREDOS })
      const avisa = await ClienteAvisa.daConta(N.ctx, c.conta_id)
      for (const ch of A.chamadas) await repetir(avisa!, ch)
      assert.deepEqual(N.chamadas, A.chamadas)
    }
  })

  test('nomeDoGrupoAvisa = _nomeDoGrupoAvisa (info sem nome → lista; GET com Content-Type)', async () => {
    const rede: Rede = (url) => ({ status: 200, headers: {}, body: url.endsWith('/group/list') ? JSON.stringify([{ JID: '120363000000000001@g.us', Name: 'L' }]) : 'não é json' })
    const A = ladoAntigo({}, { segredos: SEGREDOS, rede })
    const velho = await antigo('432 whatsapp GET /whatsapp (')._nomeDoGrupoAvisa(A.ctx, '120363000000000001@g.us', 'c2')
    const N = await ladoNovo(b.pool, {}, { segredos: SEGREDOS, rede })
    assert.equal(await nomeDoGrupoAvisa(N.ctx, '120363000000000001@g.us', 'c2'), velho)
    assert.equal(velho, 'L')
    assert.deepEqual(N.chamadas, A.chamadas)
    assert.equal(A.chamadas.length, 2)
  })
})

/** Roda um handler antigo INTEIRO (com as guardas) e devolve as chamadas que ele fez. */
async function rodarHandler(marca: string, semente: Record<string, any[]>, req: { params?: any; body?: any; user?: any; method?: string }, op: Opcoes) {
  const A = ladoAntigo(semente, { ...op, user: req.user })
  A.ctx.params = req.params ?? {}
  A.ctx.body = req.body ?? null
  A.ctx.method = req.method ?? 'POST'
  const { handler } = carregarAntigo(marca, { Date: dataFixa(AGORA) })
  await handler(A.ctx)
  return A
}

describe('handlers inteiros: cada chamada sai igual do cliente', () => {
  const ADM = { id: 'u_adm' }
  const CASOS: Array<{ marca: string; req: any; fabrica: (ctx: Contexto) => Promise<ClienteAvisa | null>; semente?: Record<string, any[]>; esperado: number }> = [
    { marca: '443 whatsapp GET /whatsapp/diagnostico (', req: { user: ADM, method: 'GET' }, fabrica: ClienteAvisa.padrao, esperado: 1 },
    { marca: '449 whatsapp GET /whatsapp/diagnostico/webhook (', req: { user: ADM, method: 'GET' }, fabrica: ClienteAvisa.padrao, esperado: 1 },
    { marca: '476 whatsapp POST /whatsapp/diagnostico/enviar (', req: { user: ADM, body: { number: '(11) 98888-7777', message: 'teste ✓' } }, fabrica: ClienteAvisa.padrao, esperado: 1 },
    { marca: '481 whatsapp POST /whatsapp/diagnostico/webhook (', req: { user: ADM, body: { webhook: 'https://api.arara-tech.com/x?y=1' } }, fabrica: ClienteAvisa.padrao, esperado: 1 },
  ]
  const MSG = (extra: Record<string, unknown>) => ({
    ...SEMENTE,
    WhatsAppConversation: [{ id: 'wac_g', remote_jid: '120363000000000001@g.us', conta_id: 'c2', status: 'open' }, { id: 'wac_p', remote_jid: '5511988887777:3@s.whatsapp.net', status: 'open' }],
    WhatsAppMessage: [
      { id: 'wam_g', conversation_id: 'wac_g', message_id: 'ABC', from_me: true, body: '*Ana — Suporte*\nantigo', sender_jid: '5511911111111@s.whatsapp.net', timestamp: '2026-12-15T12:55:00.000Z' },
      { id: 'wam_p', conversation_id: 'wac_p', message_id: 'DEF', from_me: false, body: 'do cliente', timestamp: '2026-12-15T12:58:00.000Z' },
      ...(extra.msgs as any[] ?? []),
    ],
  })
  for (const [nome, params, body] of [
    ['reagir em grupo', { id: 'wam_g' }, { acao: 'reagir', emoji: '👍' }],
    ['reagir sem emoji (tirar)', { id: 'wam_p' }, { acao: 'reagir', emoji: '' }],
    ['editar mantendo a assinatura', { id: 'wam_g' }, { acao: 'editar', message: 'novo "texto"' }],
    ['apagar', { id: 'wam_g' }, { acao: 'apagar' }],
  ] as const) {
    CASOS.push({
      marca: '490i whatsapp POST /whatsapp/mensagem/:id/acao (',
      req: { user: ADM, params, body },
      semente: MSG({}),
      fabrica: (ctx) => ClienteAvisa.daConta(ctx, params.id === 'wam_g' ? 'c2' : null),
      esperado: 1,
    })
    void nome
  }
  for (const k of CASOS) {
    test(`${k.marca} ${JSON.stringify(k.req.body ?? {})}`, async () => {
      const A = await rodarHandler(k.marca, k.semente ?? SEMENTE, k.req, { segredos: SEGREDOS })
      assert.equal(A.chamadas.length, k.esperado, JSON.stringify(A.enviado))
      const N = await ladoNovo(b.pool, {}, { segredos: SEGREDOS })
      const avisa = await k.fabrica(N.ctx)
      for (const ch of A.chamadas) await repetir(avisa!, ch)
      assert.deepEqual(N.chamadas, A.chamadas)
    })
  }

  test('sendList (485, dentro do handler da entrada): corpo na ordem number, desc, buttontext, list', async () => {
    const N = await ladoNovo(b.pool, {}, { segredos: SEGREDOS })
    const avisa = (await ClienteAvisa.daConta(N.ctx, null))!
    const list = [{ title: 'Opções', rows: [{ title: 'A', description: 'A', rowId: '1' }] }]
    await avisa.enviarLista('5511988887777', 'Escolha', 'Ver opções', list)
    // O literal de 485 (`_dizerLista`), montado aqui igual ao handler.
    assert.deepEqual(N.chamadas, [{
      url: 'https://www.avisaapi.com.br/api/actions/sendList',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer T0' },
      body: JSON.stringify({ number: '5511988887777', desc: 'Escolha', buttontext: 'Ver opções', list }),
    }])
  })

  test('o token vem da conta, com reserva no token único, e padrao() não engole erro do cofre', async () => {
    const N = await ladoNovo(b.pool, {}, { segredos: { whatsapp_token: 'T0' } })
    assert.equal((await ClienteAvisa.daConta(N.ctx, 'c2'))!.token, 'T0')
    const S = await ladoNovo(b.pool, {}, { segredos: {} })
    assert.equal(await ClienteAvisa.daConta(S.ctx, 'c2'), null)
    assert.equal(await ClienteAvisa.padrao(S.ctx), null)
    const L = await ladoNovo(b.pool, {}, { segredoLanca: true })
    assert.equal(await ClienteAvisa.daConta(L.ctx, null), null)
    await assert.rejects(ClienteAvisa.padrao(L.ctx))
  })
})
