/**
 * Paridade das ações que falam com a Avisa: 464 (responder), 490i (reagir,
 * editar, apagar), 490n (conversa nova) e 490l (backup técnico), contra o
 * handler de hoje — resposta, chamadas de rede gravadas (URL, método, corpo,
 * na ordem), notificações e estado final.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { rotasDeAcoes } from '../src/rotas/acoes.js'
import { bancoDeTeste } from './_pg.js'
import { AGORA, avisa, com, conferir, guardasEComportamento, SEGREDOS, SEMENTE, type Caso } from './acoes-_apoio.js'
import { rodarOsDois } from './legado/bancada.js'

let b: Awaited<ReturnType<typeof bancoDeTeste>>
before(async () => { b = await bancoDeTeste() })
after(async () => { await b.fechar() })

const rota = (marca: string) => {
  const r = rotasDeAcoes.find((x) => x.marca === marca)
  if (!r) throw new Error('rota não registrada: ' + marca)
  return r
}

const SESSAO = { user: null, headers: { 'x-portal-sessao': 'ok.v1' } }
const MSGS = SEMENTE.WhatsAppMessage
const comConfig = (cfg: Record<string, unknown>) => com({ SystemSettings: [{ id: 'ss_1', ...cfg }] })
const HTML = '<!DOCTYPE html><html><body>erro</body></html>'
const PNG = 'data:image/png;base64,AAAABBBB'

// 19:30 em São Paulo, terça-feira: dentro do plantão padrão (18h–22h).
const PLANTAO = Date.parse('2026-12-15T22:30:00.000Z')

const CASOS: Caso[] = [
  {
    rota: rota('464 whatsapp POST /whatsapp ('),
    pedidos: [
      { body: { conversationId: 'wac_1', message: '  Olá, tudo bem?  ' }, status: 201 },
      { nome: 'anexo inválido', body: { conversationId: 'wac_1', anexo: { dados: 'xxx' } }, status: 400 },
      { nome: 'tipo não aceito', body: { conversationId: 'wac_1', anexo: { dados: 'data:application/zip;base64,AAAA' } }, status: 400 },
      { nome: 'arquivo vazio', body: { conversationId: 'wac_1', anexo: { data_uri: 'data:image/png;base64,' } }, status: 400 },
      { nome: 'arquivo grande', body: { conversationId: 'wac_1', anexo: { dados: 'data:image/png;base64,' + 'A'.repeat(14_000_004) } }, status: 400 },
      { nome: 'anexo que não é objeto é ignorado', body: { conversationId: 'wac_1', anexo: 'x' }, status: 400 },
      { nome: 'sem mensagem', body: { conversation_id: 'wac_1', message: '   ' }, status: 400 },
      { nome: 'sem conversa', body: { message: 'x' }, status: 404 },
      { nome: 'inexistente', body: { conversationId: 'nao', message: 'x' }, status: 404 },
      { nome: 'grupo', body: { conversationId: 'wac_grp', message: 'oi grupo' }, status: 201 },
      { nome: 'grupo recusado', body: { conversationId: 'wac_grp', message: 'oi' }, rede: avisa([{ url: 'sendMessageGroup', status: 500, body: HTML }]), status: 201 },
      { nome: 'nono dígito: a segunda forma aceita', body: { conversationId: 'wac_1', message: 'x' }, rede: avisa([{ numero: '5511999990001', status: 400, body: 'nao' }]), status: 201 },
      { nome: 'as duas formas recusadas (texto longo cortado)', body: { conversationId: 'wac_1', message: 'x' }, rede: avisa([{ url: 'sendMessage', status: 422, body: 'e'.repeat(300) }]), status: 201 },
      { nome: 'página de erro do provedor', body: { conversationId: 'wac_dono', message: 'x' }, rede: avisa([{ status: 500, body: HTML }]), status: 201 },
      { nome: 'exceção de rede', body: { conversationId: 'wac_1', message: 'x' }, rede: avisa([{ lanca: 'ECONNRESET ' + 'z'.repeat(300) }]), status: 201 },
      { nome: 'sem token', body: { conversationId: 'wac_1', message: 'x' }, segredos: {}, status: 201 },
      { nome: 'conta c2 sem token próprio usa o único', body: { conversationId: 'wac_2', message: 'x' }, segredos: { whatsapp_token: 't' }, status: 201 },
      { nome: 'LID com cliente identificado', body: { conversationId: 'wac_lid', message: 'x' }, status: 201 },
      { nome: 'LID sem cadastro: não chama a Avisa', body: { conversationId: 'wac_lid2', message: 'x' }, status: 201 },
      { nome: 'sem número', body: { conversationId: 'wac_vazia', message: 'x' }, status: 201 },
      { nome: 'citar mensagem do cliente', body: { conversationId: 'wac_1', message: 'x', responder_a: { message_id: 'WA1' } }, status: 201 },
      { nome: 'citar nossa sem jid (irmãs sem telefone)', body: { conversationId: 'wac_1', message: 'x', responder_a: { id: 'WA2' } }, status: 201 },
      { nome: 'citar nossa sem jid (irmã com telefone)', semente: com({ WhatsAppMessage: [...MSGS, { id: 'wam_eco2', conversation_id: 'wac_1', message_id: 'WA9', from_me: true, sender_jid: '5511900002222@s.whatsapp.net', body: 'eco2', created_at: '2026-12-15T12:00:00.000Z' }] }), body: { conversationId: 'wac_1', message: 'x', responder_a: { id: 'WA2' } }, status: 201 },
      { nome: 'citar provisória local_', body: { conversationId: 'wac_1', message: 'x', responder_a: { message_id: 'local_1765803000000' } }, status: 201 },
      { nome: 'citar id numérico (reserva)', body: { conversationId: 'wac_1', message: 'x', responder_a: { message_id: ' 777 ' } }, status: 201 },
      { nome: 'citar id em camelCase (reserva)', body: { conversationId: 'wac_1', message: 'x', responder_a: { message_id: 'WACAMEL' } }, status: 201 },
      { nome: 'citar inexistente', body: { conversationId: 'wac_1', message: 'x', responder_a: { message_id: 'NOPE' } }, status: 201 },
      { nome: 'citar em grupo', body: { conversationId: 'wac_grp', message: 'x', responder_a: { message_id: 'WAG' } }, status: 201 },
      { nome: 'citar LID em grupo', body: { conversationId: 'wac_grp', message: 'x', responder_a: { message_id: 'WAGL' } }, status: 201 },
      { nome: 'citar cliente sem jid em conversa LID', body: { conversationId: 'wac_lid', message: 'x', responder_a: { message_id: 'WAL' } }, status: 201 },
      { nome: 'imagem sem legenda', body: { conversationId: 'wac_1', anexo: { dados: PNG, nome: 'foto.png' } }, status: 201 },
      { nome: 'imagem com legenda', body: { conversationId: 'wac_1', message: 'veja', anexo: { dados: PNG } }, status: 201 },
      { nome: 'legenda recusada', body: { conversationId: 'wac_1', message: 'veja', anexo: { dados: PNG } }, rede: avisa([{ url: 'sendMessage', status: 500, body: 'x' }]), status: 201 },
      { nome: 'áudio ogg', body: { conversationId: 'wac_1', anexo: { dados: 'data:audio/ogg;base64,T2dnUw==' } }, status: 201 },
      { nome: 'áudio mp3 vai como documento', body: { conversationId: 'wac_1', anexo: { dados: 'data:audio/mpeg;base64,AAAA', nome: 'a.mp3' } }, status: 201 },
      { nome: 'vídeo', body: { conversationId: 'wac_1', anexo: { dados: 'data:video/mp4;base64,AAAA' } }, status: 201 },
      { nome: 'pdf recusado com página de erro', body: { conversationId: 'wac_1', anexo: { dados: 'data:application/pdf;base64,AAAA', nome: 'n'.repeat(200) } }, rede: avisa([{ url: 'sendDocument', status: 500, body: HTML }]), status: 201 },
      { nome: 'pdf recusado com texto', body: { conversationId: 'wac_1', anexo: { dados: 'data:application/pdf;base64,AAAA' } }, rede: avisa([{ url: 'sendDocument', status: 400, body: 'ruim' }]), status: 201 },
      { nome: 'arquivo com exceção de rede', body: { conversationId: 'wac_1', anexo: { dados: PNG } }, rede: avisa([{ lanca: 'caiu' }]), status: 201 },
      { nome: 'arquivo sem token', body: { conversationId: 'wac_1', anexo: { dados: PNG } }, segredos: {}, status: 201 },
      { nome: 'arquivo em LID com cadastro', body: { conversationId: 'wac_lid', message: 'leg', anexo: { dados: PNG } }, status: 201 },
      { nome: 'arquivo em LID sem cadastro', body: { conversationId: 'wac_lid2', anexo: { dados: PNG } }, status: 201 },
      { nome: 'arquivo em grupo', body: { conversationId: 'wac_grp', message: 'leg', anexo: { dados: PNG } }, status: 201 },
      { nome: 'arquivo sem número', body: { conversationId: 'wac_vazia', anexo: { dados: PNG } }, status: 201 },
      { nome: 'assinatura desligada; pausa zero', semente: comConfig({ waAssinaturaOperador: false, waRoboPausaMin: 0 }), body: { conversationId: 'wac_1', message: 'x' }, status: 201 },
      { nome: 'sem configuração: pausa de 60', semente: com({ SystemSettings: [] }), body: { conversationId: 'wac_1', message: 'x' }, status: 201 },
      { nome: 'pausa inválida fica 60', semente: comConfig({ waRoboPausaMin: 'abc' }), body: { conversationId: 'wac_1', message: 'x' }, status: 201 },
      { nome: 'nome com asterisco', user: { id: 'u_fn' }, body: { conversationId: 'wac_1', message: 'x' }, status: 201 },
      { nome: 'só e-mail: sem assinatura', user: { id: 'u_mail' }, body: { conversationId: 'wac_1', message: 'x' }, status: 201 },
      { nome: 'longa demais com a assinatura', body: { conversationId: 'wac_1', message: 'y'.repeat(4080) }, status: 400 },
      { nome: 'por sessão', ...SESSAO, body: { conversationId: 'wac_lid', message: 'x' }, status: 201 },
      { nome: 'já atribuída e respondida', body: { conversationId: 'wac_dono', message: 'x' }, user: { id: 'u_sup' }, status: 201 },
    ],
    conta: { body: { conversationId: 'wac_2', message: 'c2' }, status: 201 },
  },
  {
    rota: rota('490i whatsapp POST /whatsapp/mensagem/:id/acao ('),
    pedidos: [
      { params: { id: 'wam_1' }, body: { acao: 'reagir', emoji: ' 👍 ' }, status: 200 },
      { nome: 'reagir de novo troca a minha', params: { id: 'wam_velha' }, body: { acao: 'reagir', emoji: '🎉' }, status: 200 },
      { nome: 'emoji vazio tira', params: { id: 'wam_velha' }, body: { acao: 'reagir' }, status: 200 },
      { nome: 'reação recusada', params: { id: 'wam_1' }, body: { acao: 'reagir', emoji: 'x' }, rede: avisa([{ status: 500 }]), status: 502 },
      { nome: 'reação com exceção de rede', params: { id: 'wam_1' }, body: { acao: 'reagir', emoji: 'x' }, rede: avisa([{ lanca: 'caiu' }]), status: 500 },
      { nome: 'reagir em grupo', params: { id: 'wam_grp' }, body: { acao: 'reagir', emoji: 'ok' }, status: 200 },
      { nome: 'reagir em camelCase', params: { id: 'wam_camel' }, body: { acao: 'reagir', emoji: 'ok' }, status: 200 },
      { nome: 'editar mantém a assinatura', params: { id: 'wam_2' }, body: { acao: 'editar', message: '  novo  ' }, status: 200 },
      { nome: 'editar do cliente', params: { id: 'wam_1' }, body: { acao: 'editar', message: 'x' }, status: 400 },
      { nome: 'editar com arquivo', params: { id: 'wam_midia' }, body: { acao: 'editar', message: 'x' }, status: 400 },
      { nome: 'editar vazio', params: { id: 'wam_2' }, body: { acao: 'editar', message: '  ' }, status: 400 },
      { nome: 'editar longo', params: { id: 'wam_2' }, body: { acao: 'editar', message: 'z'.repeat(4090) }, status: 400 },
      { nome: 'editar velha', params: { id: 'wam_velha' }, body: { acao: 'editar', message: 'x' }, status: 400 },
      { nome: 'edição recusada', params: { id: 'wam_2' }, body: { acao: 'editar', message: 'x' }, rede: avisa([{ status: 400, body: 'r'.repeat(300) }]), status: 502 },
      { nome: 'apagar', params: { id: 'wam_2' }, body: { acao: 'apagar' }, user: { id: 'u_fn' }, status: 200 },
      { nome: 'apagar do cliente', params: { id: 'wam_1' }, body: { acao: 'apagar' }, status: 400 },
      { nome: 'apagar recusado', params: { id: 'wam_2' }, body: { acao: 'apagar' }, rede: avisa([{ status: 404 }]), status: 502 },
      { nome: 'ação desconhecida', params: { id: 'wam_2' }, body: { acao: 'fixar' }, status: 400 },
      { nome: 'provisória recente', params: { id: 'wam_local' }, body: { acao: 'apagar' }, status: 400 },
      { nome: 'provisória antiga', params: { id: 'wam_local2' }, body: { acao: 'apagar' }, status: 400 },
      { nome: 'provisória com arquivo', params: { id: 'wam_localarq' }, body: { acao: 'apagar' }, status: 400 },
      { nome: 'entrada do cliente (in_)', params: { id: 'wam_in' }, body: { acao: 'reagir' }, status: 400 },
      { nome: 'mensagem inexistente', params: { id: 'wam_x' }, body: { acao: 'reagir' }, status: 404 },
      { nome: 'mensagem sem conversa', params: { id: 'wam_semconv' }, body: { acao: 'reagir' }, status: 404 },
      { nome: 'conversa sem número', params: { id: 'wam_vazia' }, body: { acao: 'apagar' }, status: 400 },
      { nome: 'sem token', params: { id: 'wam_2' }, body: { acao: 'apagar' }, segredos: {}, status: 503 },
      { nome: 'nível user', params: { id: 'wam_2' }, body: { acao: 'apagar' }, user: { id: 'u_usr' }, status: 403 },
      { nome: 'por sessão', params: { id: 'wam_2' }, body: { acao: 'apagar' }, ...SESSAO, status: 200 },
    ],
    conta: { params: { id: 'wam_c2' }, body: { acao: 'reagir', emoji: 'c2' }, status: 200 },
  },
  {
    rota: rota('490n whatsapp POST /whatsapp/conversa/nova ('),
    pedidos: [
      { body: { telefone: '(11) 97777-6666', message: '  Primeira  ' }, status: 200 },
      { nome: 'já existe', body: { phone: '11 99999-0001', message: 'x' }, status: 200 },
      { nome: 'já existe pela forma com o 9', body: { telefone: '1188887777', message: 'x' }, status: 200 },
      { nome: 'sem mensagem', body: { telefone: '11977776666', message: '  ' }, status: 400 },
      { nome: 'número vazio', body: { telefone: '   ', message: 'x' }, status: 400 },
      { nome: 'sem dígitos', body: { telefone: 'abc', message: 'x' }, status: 400 },
      { nome: 'curto', body: { telefone: '1234', message: 'x' }, status: 400 },
      { nome: 'longo', body: { telefone: '12345678901234', message: 'x' }, status: 400 },
      { nome: 'onze com DDI curto', body: { telefone: '+1 234 567 8901', message: 'x' }, status: 200 },
      { nome: 'grupo', body: { telefone: '1203@g.us', message: 'x' }, status: 400 },
      { nome: 'LID', body: { telefone: '123@lid', message: 'x' }, status: 400 },
      { nome: 'número da própria conta', body: { telefone: '11 91234-1234', message: 'x' }, status: 400 },
      { nome: 'número legado da configuração', semente: comConfig({ waNumeroDaConta: '(11) 95555-0000' }), body: { telefone: '1195555-0000', message: 'x' }, status: 400 },
      { nome: 'conta c2 por admin', body: { telefone: '11977776666', message: 'x', conta_id: ' c2 ' }, status: 200 },
      { nome: 'conta c2 sem grant', user: { id: 'u_sup' }, body: { telefone: '11977776666', message: 'x', conta_id: 'c2' }, status: 403 },
      { nome: 'conta c2 com grant', user: { id: 'u_conta' }, body: { telefone: '11977776666', message: 'x', conta_id: 'c2' }, status: 200 },
      { nome: 'conta desativada', body: { telefone: '11977776666', message: 'x', conta_id: 'c3' }, status: 400 },
      { nome: 'conta desconhecida', body: { telefone: '11977776666', message: 'x', conta_id: 'cx' }, status: 400 },
      { nome: 'sem token', segredos: {}, body: { telefone: '11977776666', message: 'x' }, status: 503 },
      { nome: 'primeira forma recusada', rede: avisa([{ numero: '5511977776666', status: 400, body: 'nao' }]), body: { telefone: '11977776666', message: 'x' }, status: 200 },
      { nome: 'as duas recusadas, com motivo', rede: avisa([{ status: 400, body: 'fora da janela ' + 'w'.repeat(500) }]), body: { telefone: '11977776666', message: 'x' }, status: 502 },
      { nome: 'recusada sem motivo', rede: avisa([{ status: 500, body: '' }]), body: { telefone: '11977776666', message: 'x' }, status: 502 },
      { nome: 'exceção de rede', rede: avisa([{ lanca: 'caiu' }]), body: { telefone: '11977776666', message: 'x' }, status: 502 },
      { nome: 'perfil com nome', user: { id: 'u_fn' }, body: { telefone: '11977776666', message: 'x' }, status: 200 },
      { nome: 'por sessão', ...SESSAO, body: { telefone: '11977776666', message: 'x' }, status: 200 },
      { nome: 'nível user', user: { id: 'u_usr' }, body: { telefone: '11977776666', message: 'x' }, status: 403 },
      { nome: 'sem ninguém', user: null, body: { telefone: '11977776666', message: 'x' }, status: 401 },
    ],
  },
  {
    rota: rota('490l whatsapp POST /whatsapp/:id/backup ('),
    pedidos: [
      { agora: PLANTAO, params: { id: 'wac_dono' }, status: 200 },
      { nome: 'dono support', agora: PLANTAO, params: { id: 'wac_bkp' }, user: { id: 'u_sup' }, status: 200 },
      { nome: 'sem atendente', agora: PLANTAO, params: { id: 'wac_1' }, status: 409 },
      { nome: 'nem dono nem admin', agora: PLANTAO, params: { id: 'wac_dono' }, user: { id: 'u_sup' }, status: 403 },
      { nome: 'fora da janela', params: { id: 'wac_dono' }, status: 409 },
      { nome: 'janela da configuração (texto JSON)', semente: comConfig({ waHorario: '{"fuso":"America/Sao_Paulo","plantao":{"2":[["xx","11:00"],["11:00","09:00"],["09:00","11:00"]]}}' }), params: { id: 'wac_dono' }, status: 200 },
      { nome: 'janela com faixa que não é lista', semente: comConfig({ wa_horario: { plantao: { '2': { a: 1 } } } }), params: { id: 'wac_dono' }, status: 409 },
      { nome: 'fuso inválido cai no -3', semente: comConfig({ waHorario: { fuso: 'Nada/Isso', plantao: { '2': [['09:00', '11:00']] } } }), params: { id: 'wac_dono' }, status: 200 },
      { nome: 'configuração quebrada usa o padrão', semente: comConfig({ waHorario: '{quebrado' }), agora: PLANTAO, params: { id: 'wac_dono' }, status: 200 },
      { nome: 'trava de 10 min', agora: PLANTAO, semente: com({ WhatsAppConversation: SEMENTE.WhatsAppConversation.map((c) => (c.id === 'wac_dono' ? { ...c, aviso_backup_em: new Date(PLANTAO - 5 * 60000).toISOString() } : c)) }), params: { id: 'wac_dono' }, status: 409 },
      { nome: 'sem escala hoje', agora: PLANTAO, semente: com({ SupportSchedule: [] }), params: { id: 'wac_dono' }, status: 409 },
      { nome: 'escala sem telefone', agora: PLANTAO, semente: com({ SupportSchedule: [{ id: 's', kind: 'plantao', date: '2026-12-15', backupIds: 'u_bk2' }] }), params: { id: 'wac_dono' }, status: 409 },
      { nome: 'recusa e passa ao próximo da escala', agora: PLANTAO, rede: avisa([{ numero: '5511999998888', status: 500 }, { numero: '551199998888', status: 500 }]), params: { id: 'wac_dono' }, status: 200 },
      { nome: 'todos recusam', agora: PLANTAO, rede: avisa([{ status: 400 }]), params: { id: 'wac_dono' }, status: 200 },
      { nome: 'exceção de rede', agora: PLANTAO, rede: avisa([{ lanca: 'caiu' }]), params: { id: 'wac_dono' }, status: 200 },
      { nome: 'sem token', agora: PLANTAO, segredos: {}, params: { id: 'wac_dono' }, status: 200 },
      { nome: 'texto configurado', agora: PLANTAO, semente: comConfig({ wa_avisos: { texto_backup: '{{quem_pediu}} chama: {{nome}} / {{empresa}}' } }), params: { id: 'wac_bkp' }, user: { id: 'u_sup' }, status: 200 },
      { nome: 'conta c2: sem acesso', agora: PLANTAO, params: { id: 'wac_2' }, user: { id: 'u_sup' }, status: 403 },
      { nome: 'conta c2: admin, token da conta', agora: PLANTAO, params: { id: 'wac_2' }, status: 200 },
      { nome: 'por sessão', agora: PLANTAO, ...SESSAO, params: { id: 'wac_bkp' }, status: 200 },
      { nome: 'inexistente', agora: PLANTAO, params: { id: 'nao_existe' }, status: 404 },
      { nome: 'sem ninguém', agora: PLANTAO, user: null, params: { id: 'wac_dono' }, status: 401 },
    ],
  },
]

describe('paridade das ações de envio', () => {
  for (const caso of CASOS) guardasEComportamento(test, () => b.pool, caso)

  test('464: o id provisório e o id da linha saem no formato de hoje (sem normalizar)', async () => {
    const r = rota('464 whatsapp POST /whatsapp (')
    const { antigo, novo } = await rodarOsDois({ marca: r.marca, rota: r, semente: SEMENTE, segredos: SEGREDOS, req: { method: 'POST', body: { conversationId: 'wac_1', message: 'x' }, user: { id: 'u_adm' } } }, b.pool)
    const a = (antigo.body as any).data
    const n = (novo.body as any).data
    // `local_<ms>` com o MESMO instante (o índice único de message_id deixa esse prefixo de fora).
    assert.equal(a.message_id, 'local_' + AGORA)
    assert.equal(n.message_id, a.message_id)
    assert.match(n.id, /^wam_[0-9a-z]{8}[0-9a-z]{6}$/)
    assert.equal(n.id.slice(0, 12), a.id.slice(0, 12))
    // A linha gravada tem o mesmo id da resposta, e uma segunda resposta no mesmo
    // milissegundo não colide no índice único.
    const linha = (novo.estado.WhatsAppMessage as any[]).find((m) => m.id === n.id)
    assert.equal(linha.message_id, 'local_' + AGORA)
    const ctx2 = await rodarOsDois({ marca: r.marca, rota: r, semente: com({ WhatsAppMessage: [...MSGS, { id: 'wam_mesmo', conversation_id: 'wac_1', message_id: 'local_' + AGORA, from_me: true, body: 'y', created_at: '2026-12-15T13:00:00.000Z' }] }), segredos: SEGREDOS, req: { method: 'POST', body: { conversationId: 'wac_1', message: 'x' }, user: { id: 'u_adm' } } }, b.pool)
    assert.equal(ctx2.novo.status, 201)
    assert.equal((ctx2.novo.estado.WhatsAppMessage as any[]).filter((m) => m.message_id === 'local_' + AGORA).length, 2)
  })

  test('a bancada pega diferença na chamada de rede (controle)', async () => {
    const original = rota('490n whatsapp POST /whatsapp/conversa/nova (')
    // A Avisa recebe o número sem o 55: só as saídas diferem.
    const adulterada = {
      ...original,
      executar: async (ctx: Parameters<typeof original.executar>[0]) => {
        const f = ctx.rede.fetch
        ctx.rede = { fetch: (url, init) => f(url, { ...init, body: String(init?.body).replace('"5511', '"11') }) }
        return original.executar(ctx)
      },
    }
    await assert.rejects(conferir(b.pool, { marca: original.marca, rota: adulterada, semente: SEMENTE, segredos: SEGREDOS, req: { method: 'POST', body: { telefone: '11977776666', message: 'x' }, user: { id: 'u_adm' } } }))
  })
})
