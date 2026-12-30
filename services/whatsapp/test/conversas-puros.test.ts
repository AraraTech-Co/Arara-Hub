/**
 * Paridade das funções puras de `src/conversas` com as do handler de origem,
 * sobre uma lista de entradas que cobre os ramos de cada uma.
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import * as AV from '../src/conversas/avisos.js'
import { contaDoToken, contaOuDefault } from '../src/conversas/conta.js'
import { achaGrupoNaLista, nomeDeObjeto, nomeDoGrupoEmQualquerLugar, podeTentarNome } from '../src/conversas/grupo.js'
import { comNomes, temMencao } from '../src/conversas/mensagens.js'
import { digitos, ehLidSalvo, finalDoTelefone, numeroCanonico, telefoneDoPerfil } from '../src/conversas/telefone.js'
import { indexarPorId, juntarPorRecencia, MSG_PRIORIDADE, normPrioridade, pick } from '../src/conversas/util.js'
import { AGORA, antigo, funcoesInternas, json } from './conversas-_apoio.js'

const M432 = '432 whatsapp GET /whatsapp ('

const TEXTOS: unknown[] = [
  undefined, null, '', 0, 7, false, true, '  ', '5511999990001', '5511999990001@s.whatsapp.net',
  '5511999990001:12@s.whatsapp.net', '123456789012345@lid', '123@lid2', '+55 (11) 98888-7777', '(11) 3333-4444',
  '11988887777', '1198888777', '119888877', '120363000000000001@g.us', 'abc', '55 11 9 8888 7777 ramal 3',
]

/** Compara uma função nova com a antiga em todas as entradas (resultado em JSON). */
function mesma(nova: (...a: any[]) => unknown, velha: (...a: any[]) => unknown, entradas: unknown[][]) {
  for (const a of entradas) assert.deepEqual(json(nova(...a)), json(velha(...a)), JSON.stringify(a))
}

describe('telefone e dígitos', () => {
  test('digitos: os três cortes = 490c, 490f e 490i/432', () => {
    const c490c = antigo('490c whatsapp POST /whatsapp/:id/contato (')
    const c490f = antigo('490f whatsapp POST /whatsapp/manutencao/unir-duplicatas (')
    const c490i = antigo('490i whatsapp POST /whatsapp/mensagem/:id/acao (')
    const c432 = antigo(M432)
    const e = TEXTOS.map((t) => [t])
    mesma((v) => digitos(v, 'nenhum'), c490c.digitos, e)
    mesma((v) => digitos(v, 'arroba'), c490f.digitos, e)
    mesma((v) => digitos(v, 'dispositivo'), c490i.digitos, e)
    mesma((v) => digitos(v, 'dispositivo'), c432._dig, e)
    // Os cortes divergem de fato:
    assert.notEqual(digitos('5511999990001:12@s', 'arroba'), digitos('5511999990001:12@s', 'dispositivo'))
    assert.notEqual(digitos('123@lid2', 'nenhum'), digitos('123@lid2', 'arroba'))
  })

  test('phoneTail (433), numeroCanonico (464), _telefoneDe (490l), ehLidSalvo (485)', () => {
    const e = TEXTOS.map((t) => [t])
    mesma(finalDoTelefone, antigo('433 whatsapp GET /whatsapp/:id (').phoneTail, e)
    mesma(numeroCanonico, antigo('464 whatsapp POST /whatsapp (').numeroCanonico, e)
    mesma(numeroCanonico, antigo('476 whatsapp POST /whatsapp/diagnostico/enviar (').numeroCanonico, e)
    const perfis = [[null], [{}], ...TEXTOS.map((t) => [{ phone: t }]), ...TEXTOS.map((t) => [{ telefone: t }]), [{ phone: '', telefone: '11988887777' }]]
    mesma(telefoneDoPerfil, antigo('490l whatsapp POST /whatsapp/:id/backup (')._telefoneDe, perfis)
    mesma(telefoneDoPerfil, antigo('490m whatsapp POST /whatsapp/plantao/varrer (')._telefoneDe, perfis)
    mesma(ehLidSalvo, funcoesInternas('485 whatsapp POST /whatsapp/inbound (', ['phoneDigits', 'ehLidSalvo']).ehLidSalvo, e)
  })
})

describe('conta', () => {
  test('_contaOuDefault e _contaDaConversa = contaOuDefault e contaDoToken', () => {
    const c = antigo(M432)
    const crus = [...TEXTOS, ' c2 ', 'default']
    mesma(contaOuDefault, c._contaOuDefault, crus.map((t) => [t]))
    mesma(contaOuDefault, antigo('490n whatsapp POST /whatsapp/conversa/nova (')._contaOuDefault, crus.map((t) => [t]))
    const convs = [[null], [undefined], [{}], ...crus.map((t) => [{ conta_id: t }]), ...crus.map((t) => [{ contaId: t }]), [{ conta_id: '', contaId: 'c3' }]]
    mesma(contaDoToken, c._contaDaConversa, convs)
    // A diferença documentada para a trava (`_contaDaConversaAcesso`): valor falso que não é null.
    assert.equal(contaDoToken({ conta_id: false, contaId: false }), 'false')
    assert.equal(c._contaDaConversa({ conta_id: false, contaId: false }), 'false')
    assert.equal(c._contaDaConversaAcesso({ conta_id: false, contaId: false }), 'default')
  })
})

describe('auxiliares de handler', () => {
  test('pick, indexById, _juntarPorRecencia', async () => {
    const c = antigo('433 whatsapp GET /whatsapp/:id (')
    mesma(pick, c.pick, [[null, ['a']], [{ a: 1, b: undefined, c: null }, ['a', 'b', 'c', 'd']], [{ a: 0 }, []]])
    const rows = [{ id: 'a', v: 1 }, { id: 'b' }, { id: 'a', v: 2 }]
    assert.deepEqual(json(indexarPorId(rows)), json(await c.indexById(rows)))
    assert.deepEqual(json(indexarPorId(null)), json(await c.indexById(null)))
    const d = (s: string) => new Date(s)
    const A = [{ id: '1', createdAt: d('2026-01-02') }, { id: '2', createdAt: d('2026-01-01') }]
    const B = [{ id: '3', createdAt: d('2026-01-03') }, { id: '1', createdAt: d('2026-01-09') }, { id: '4', createdAt: d('2026-01-01') }]
    mesma(juntarPorRecencia, c._juntarPorRecencia, [[A, B], [A, []], [[], B], [null, null], [A, null], [null, B]])
  })

  test('_normPrioridade (459): chaves, apelidos, acentos e lixo', () => {
    const c = antigo('459 whatsapp PATCH /whatsapp/:id (')
    const v = ['very_low', 'Muito baixa', 'muito-baixa', ' BAIXA ', 'low', 'Média', 'media', 'medium', 'Alta', 'high', 'urgent', 'Urgente',
      'crítica', 'critical', 'Muito Alta', 'muito  alta', 'x', '', null, undefined, 3, 'altíssima']
    mesma(normPrioridade, c._normPrioridade, v.map((x) => [x]))
    assert.equal(MSG_PRIORIDADE, c._MSG_PRIORIDADE)
    // Divergência intencional e documentada: nome de propriedade do Object.prototype.
    assert.equal(normPrioridade('constructor'), null)
    assert.equal(typeof c._normPrioridade('constructor'), 'function')
  })
})

describe('menções e grupo (432)', () => {
  test('_temMencao e _comNomes', () => {
    const c = antigo(M432)
    const msgs = [[[]], [null], [[null, { body: 'oi' }]], [[{ body: 'oi @1234567' }]], [[{ body: 'oi @12345678' }]], [[{}, { body: 'x @5511999990001 y' }]]]
    mesma(temMencao, c._temMencao, msgs)
    const nomes = { '5511999990001': 'Maria', '11988887777': 'Curto', '123456789012345': 'LID' }
    c._nomesPorJid = nomes
    const textos = [null, '', 'sem', '@5511999990001!', '@5511988887777', '@11988887777', '@123456789012345', '@9123456789012345',
      '@55119888877771', 'a@5511999990001b', '@5511999990001 e @5511999990001', '@1234567']
    mesma((t) => comNomes(t, nomes), c._comNomes, textos.map((t) => [t]))
  })

  test('_nomeDeObjeto, _achaGrupoNaLista, _nomeDoGrupoEmQualquerLugar, _podeTentarNome', () => {
    for (const marca of [M432]) {
      const c = antigo(marca)
      const objs = [null, 'x', [], {}, { GroupName: { Name: 'G' } }, { GroupName: 'Direto' }, { Name: '  ' }, { name: ' n ' }, { subject: 'S' }, { Topic: 'T' }, { title: 5 }]
      mesma(nomeDeObjeto, c._nomeDeObjeto, objs.map((o) => [o]))
      const respostas = [
        null, {}, { data: { participants: [{ Name: 'Pessoa' }], subject: 'Grupo' } }, { participants: [{ Name: 'Só pessoa' }] },
        { groups: [{ JID: '120363000000000001@g.us', GroupName: { Name: 'Da Lista' } }, { JID: '9@g.us', Name: 'Outro' }] },
        [{ id: '120363000000000001', name: 'Por id' }], { a: { b: { c: [{ jid: '120363000000000001@g.us' }, { groupId: '120363000000000001', subject: 'Fundo' }] } } },
        Array.from({ length: 80 }, (_, i) => ({ Id: String(i), Name: 'N' + i })),
      ]
      mesma(nomeDoGrupoEmQualquerLugar, c._nomeDoGrupoEmQualquerLugar, respostas.map((r) => [r]))
      mesma(achaGrupoNaLista, c._achaGrupoNaLista, respostas.map((r) => [r, '120363000000000001@g.us']))
      mesma(achaGrupoNaLista, c._achaGrupoNaLista, respostas.map((r) => [r, '79']))
      const convs = [{}, { nome_tentado_em: '2026-09-01T00:00:00.000Z' }, { nomeTentadoEm: '2026-12-15T12:40:00.000Z' },
        { nome_tentado_em: '2026-12-15T12:20:00.000Z' }, { nome_tentado_em: 'lixo' }, { nome_tentado_em: '2026-12-15T12:30:00.000Z' }]
      mesma(podeTentarNome, c._podeTentarNome, convs.map((x) => [x, AGORA]))
    }
    const c485 = antigo('485 whatsapp POST /whatsapp/inbound (')
    assert.equal(c485._podeTentarNome({ nome_tentado_em: '2026-12-15T12:40:00.000Z' }, AGORA), podeTentarNome({ nome_tentado_em: '2026-12-15T12:40:00.000Z' }, AGORA))
  })
})

describe('avisos (_av*)', () => {
  const MARCAS = [
    '490n whatsapp GET /whatsapp/avisos (', '485 whatsapp POST /whatsapp/inbound (',
    '490l whatsapp POST /whatsapp/:id/backup (', '490m whatsapp POST /whatsapp/plantao/varrer (',
  ]
  test('constantes, render, configuração, janela, hora', () => {
    for (const marca of MARCAS) {
      const c = antigo(marca)
      assert.deepEqual(json(AV.AV_PADRAO), json(c._AV_PADRAO), marca)
      assert.deepEqual(json(AV.AV_VARIAVEIS), json(c._AV_VARIAVEIS), marca)
      assert.deepEqual([AV.AV_MAX_TEXTO, AV.AV_MAX_PRAZO, AV.AV_LEMBRETES, AV.AV_INTERVALO_MIN], [c._AV_MAX_TEXTO, c._AV_MAX_PRAZO, c._AV_LEMBRETES, c._AV_INTERVALO_MIN])
      const valores = [{}, { nome: 'Ana', desde: '' }, { nome: null, desde: '10:00', quantas: 3, lista: '• a', quem_pediu: 'Bia', empresa: 'X' }]
      const modelos = [null, '', '  ', 'Oi {{nome}} ({{desde}})', 'Oi {{ nome }} {{link}}', '{{quantas}} e {{lista}}', 'sobra }}', '{{quem_pediu}} — {{nome}} ({{empresa}})']
      const ent: unknown[][] = []
      for (const k of ['texto_uma', 'texto_varias', 'texto_backup']) for (const m of modelos) for (const v of valores) ent.push([k, m, v])
      mesma(AV.avRenderizar, c._avRenderizar, ent)
      mesma(AV.avSubstituir, c._avSubstituir, ent.filter((e) => e[1] != null).map((e) => [e[1], e[0], e[2]]))
      mesma(AV.avLimpar, c._avLimpar, [['a ( desde ) b'], ['()'], ['x (desde)'], ['(y)']])
      const linhas = [null, {}, { wa_avisos: '{"prazo_min": 30.4, "texto_uma": "Oi"}' }, { waAvisos: { prazo_min: 0 } }, { wa_avisos: 'lixo' },
        { wa_avisos: { prazo_min: 241, texto_varias: 'x'.repeat(700), texto_backup: '  ' } }, { wa_avisos: { prazo_min: -1 } }, { wa_avisos: { prazo_min: '5' } }]
      mesma(AV.avLerConfig, c._avLerConfig, linhas.map((l) => [l]))
      const convs = [{}, { aviso_plantao_janela: 'j1', aviso_plantao_n: 1, aviso_plantao_em: '2026-12-15T12:50:00.000Z' },
        { aviso_plantao_janela: 'j1', aviso_plantao_n: 2, aviso_plantao_em: '2026-12-15T12:56:00.000Z' }, { aviso_plantao_janela: 'j1', aviso_plantao_n: 4 },
        { aviso_plantao_janela: 'j1', aviso_plantao_n: '2', aviso_plantao_em: 'lixo' }, { aviso_plantao_janela: 'j2', aviso_plantao_n: 9 }]
      mesma(AV.avNaJanela, c._avNaJanela, convs.map((x) => [x, 'j1']))
      mesma(AV.avContagem, c._avContagem, convs.map((x) => [x, 'j1']))
      mesma(AV.avDaVez, c._avDaVez, convs.map((x) => [x, 'j1', AGORA]))
      const cuid = [{}, { robo_pausado_ate: '2027-01-01T00:00:00.000Z' }, { roboPausadoAte: '2020-01-01T00:00:00.000Z' }, { assigned_to_id: 'u' },
        { assignedToId: 'u', firstResponseAt: 'x' }, { assigned_to_id: 'u', first_response_at: 'y' }]
      mesma(AV.avCuidada, c._avCuidada, cuid.map((x) => [x, new Date(AGORA).toISOString()]))
      const horas = ['2026-12-15T21:05:00.000Z', '2026-12-15T21:05:00', '2026-12-15T21:05:00-03:00', '', 'lixo', null]
      mesma(AV.avHora, c._avHora, [...horas.map((h) => [h, 'America/Sao_Paulo']), ['2026-12-15T21:05:00Z', 'Fuso/Inexistente']])
    }
  })

  test('prévia, erro do texto e resposta (as três rotas de avisos)', () => {
    for (const marca of ['490n whatsapp GET /whatsapp/avisos (', '490n whatsapp PUT /whatsapp/avisos (', '490n whatsapp POST /whatsapp/avisos/previa (']) {
      const c = antigo(marca)
      assert.deepEqual(json(AV.AV_EXEMPLO), json(c._AV_EXEMPLO))
      const textos = [5, '', 'ok {{nome}}', 'x'.repeat(601), '{{link}}', '{{ LINK }}', '{{quantas}}', 'solto {{', '}} solto', '{{nome}} {{desde}}', '{{}}']
      const ent: unknown[][] = []
      for (const k of ['texto_uma', 'texto_varias', 'texto_backup']) for (const t of textos) ent.push([k, t])
      mesma(AV.avErroDoTexto, c._avErroDoTexto, ent)
      mesma(AV.avPreviaDe, c._avPreviaDe, ent.filter((e) => typeof e[1] === 'string'))
      const cfg = c._avLerConfig({ wa_avisos: { prazo_min: 10, texto_uma: 'Oi {{nome}}' } })
      mesma(AV.avResposta, c._avResposta, [[cfg, null], [cfg, { salvo: true, config: 'sobrescreve' }]])
    }
  })
})
