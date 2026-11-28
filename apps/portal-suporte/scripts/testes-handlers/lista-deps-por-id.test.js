// Lista de conversas (rota 432): chamados e contatos buscados por id
// (scripts/wa-lista-deps-por-id.py, 28/11/2026).
//
// Com as encerradas antigas arquivadas, a lista do ciclo tem perto de 100
// conversas, e `loadDeps` deixou de ler as tabelas inteiras de chamados e de
// contatos a cada 10 s: busca por id só os que as conversas citam. Acima de
// 150 ids distintos volta à leitura inteira (o caminho antigo, coberto por
// lista-chamado-fora-da-janela.test.js).
//
// O que este teste fixa:
//  - a lista do ciclo não lê a tabela inteira de chamados nem a de contatos;
//  - busca cada id uma vez, só os citados, no máximo 10 em voo;
//  - busca que falha ou não acha deixa aquela conversa sem vínculo, e só ela;
//  - o limiar: 150 ids buscam por id, 151 leem a tabela;
//  - a resposta é a mesma pelos dois caminhos.
//
// Roda com: node lista-deps-por-id.test.js
const { carregarHandler, reply, ok, fim } = require('./_carregar.js')

const lista = carregarHandler('432 whatsapp GET /whatsapp')

const AGORA = Date.now()
const iso = (h) => new Date(AGORA - h * 3600000).toISOString()

/** Uma conversa aberta, mais nova quanto menor o `i`. */
function conv(i, campos = {}) {
  return Object.assign({
    id: 'c' + i, remote_jid: '55199999' + String(10000 + i) + '@s.whatsapp.net',
    status: 'open', updated_at: iso(1 + i), created_at: iso(500 + i),
  }, campos)
}

function cenario({ conversas, chamados = [], contatos = [] }) {
  const estado = {
    ticketPorId: [], ticketInteira: 0, contatoPorId: [], contatoInteira: 0,
    emVoo: 0, maxEmVoo: 0,
  }
  const porId = (tabela, registro, falhaEm = {}) => async (id) => {
    registro.push(String(id))
    estado.emVoo++
    estado.maxEmVoo = Math.max(estado.maxEmVoo, estado.emVoo)
    await new Promise((r) => setTimeout(r, 1))
    estado.emVoo--
    if (falhaEm[String(id)]) throw new Error('banco fora')
    return tabela.find((t) => t.id === String(id)) || null
  }
  const vazio = { findMany: async () => [], findById: async () => null }
  const models = {
    Sessao: { findById: async () => null },
    Profile: { findById: async () => ({ id: 'u1', role: 'admin' }), findMany: async () => [] },
    WhatsAppConversation: { findMany: async () => conversas, update: async () => {} },
    WhatsAppMessage: { findMany: async () => [] },
    SystemSettings: vazio,
    WaDepartment: vazio, Company: vazio,
    WaCloseReason: vazio, WaTag: vazio, WaConversationTag: vazio,
    WaConversationEvents: Object.assign({}, vazio, { create: async (e) => e }),
    Ticket: {
      findMany: async () => { estado.ticketInteira++; return chamados.slice(0, 500) },
      findById: porId(chamados, estado.ticketPorId),
    },
    CompanyContact: {
      findMany: async () => { estado.contatoInteira++; return contatos.slice(0, 500) },
      findById: porId(contatos, estado.contatoPorId),
    },
  }
  return {
    estado,
    models,
    falharTicket(ids) { models.Ticket.findById = porId(chamados, estado.ticketPorId, ids) },
    ctx: () => ({ params: {}, query: {}, body: {}, headers: {}, user: { id: 'u1' }, app: { slug: 'portal-suporte' }, models, reply: reply() }),
  }
}

const dados = (r) => (r.body && r.body.data) || []
const achar = (r, id) => dados(r).find((c) => c.id === id) || null

;(async () => {
  // ══ a lista do ciclo: por id, sem tabela inteira ══════════════════════
  {
    const chamados = [{ id: 'T1', title: 'Impressora', status: 'aberto', ticket_number: 41 },
      { id: 'T2', title: 'Nota fiscal', status: 'aberto', ticket_number: 42 },
      { id: 'T_OUTRO', title: 'Ninguém cita', status: 'aberto', ticket_number: 43 }]
    const contatos = [{ id: 'K1', name: 'Maria' }, { id: 'K_OUTRO', name: 'Ninguém' }]
    const c = cenario({
      conversas: [conv(1, { ticket_id: 'T1', company_contact_id: 'K1' }), conv(2, { ticket_id: 'T2' }),
        conv(3, { ticket_id: 'T1' }), conv(4)],
      chamados, contatos,
    })
    const r = await lista(c.ctx())
    ok('lista do ciclo: nenhuma leitura inteira de chamados', c.estado.ticketInteira === 0, c.estado.ticketInteira)
    ok('  nem de contatos', c.estado.contatoInteira === 0, c.estado.contatoInteira)
    ok('  busca só os chamados citados, cada um uma vez',
      c.estado.ticketPorId.slice().sort().join(',') === 'T1,T2', c.estado.ticketPorId)
    ok('  e só o contato citado', c.estado.contatoPorId.join(',') === 'K1', c.estado.contatoPorId)
    const c1 = achar(r, 'c1')
    ok('  o vínculo aparece com título e número',
      c1 && c1.ticket && c1.ticket.id === 'T1' && c1.ticket.title === 'Impressora' && c1.ticket.ticket_number === 41, c1 && c1.ticket)
    ok('  o contato aparece com o nome', c1 && c1.contact && c1.contact.name === 'Maria', c1 && c1.contact)
    ok('  duas conversas no mesmo chamado: as duas mostram',
      achar(r, 'c3') && achar(r, 'c3').ticket && achar(r, 'c3').ticket.id === 'T1', achar(r, 'c3'))
    ok('  conversa sem chamado fica sem vínculo', achar(r, 'c4') && achar(r, 'c4').ticket === null, achar(r, 'c4'))
  }

  // ══ grafia camelCase também conta ═════════════════════════════════════
  {
    const c = cenario({
      conversas: [conv(1, { ticketId: 'T1', companyContactId: 'K1' })],
      chamados: [{ id: 'T1', title: 'A' }], contatos: [{ id: 'K1', name: 'B' }],
    })
    const r = await lista(c.ctx())
    ok('ticketId e companyContactId: buscados e mostrados',
      achar(r, 'c1').ticket && achar(r, 'c1').ticket.id === 'T1' && achar(r, 'c1').contact && achar(r, 'c1').contact.name === 'B',
      achar(r, 'c1'))
  }

  // ══ busca que falha ou não acha ═══════════════════════════════════════
  {
    const c = cenario({
      conversas: [conv(1, { ticket_id: 'T1' }), conv(2, { ticket_id: 'T_FALHA' }), conv(3, { ticket_id: 'T_APAGADO' })],
      chamados: [{ id: 'T1', title: 'A' }, { id: 'T_FALHA', title: 'B' }],
    })
    c.falharTicket({ T_FALHA: true })
    let r
    try { r = await lista(c.ctx()) } catch (e) { r = { status: 'exceção: ' + e.message } }
    ok('busca que falha: a lista responde 200', r.status === 200, r.status)
    ok('  a conversa da busca que falhou fica sem vínculo', achar(r, 'c2') && achar(r, 'c2').ticket === null, achar(r, 'c2'))
    ok('  a do chamado apagado também', achar(r, 'c3') && achar(r, 'c3').ticket === null, achar(r, 'c3'))
    ok('  e as outras mantêm o seu', achar(r, 'c1') && achar(r, 'c1').ticket && achar(r, 'c1').ticket.id === 'T1', achar(r, 'c1'))
    ok('  nenhuma leitura inteira para compensar', c.estado.ticketInteira === 0, c.estado.ticketInteira)
  }

  // ══ findById que lança na hora, sem promessa ══════════════════════════
  {
    const c = cenario({ conversas: [conv(1, { ticket_id: 'T1' }), conv(2, { company_contact_id: 'K1' })] })
    c.models.Ticket.findById = () => { throw new Error('lançou na hora') }
    c.models.CompanyContact.findById = () => { throw new Error('lançou na hora') }
    let r
    try { r = await lista(c.ctx()) } catch (e) { r = { status: 'exceção: ' + e.message } }
    ok('findById que lança sem promessa: a lista responde 200', r.status === 200, r.status)
    ok('  e as duas conversas aparecem sem vínculo',
      achar(r, 'c1') && achar(r, 'c1').ticket === null && achar(r, 'c2') && achar(r, 'c2').contact === null, dados(r))
  }

  // ══ no máximo 10 buscas em voo ════════════════════════════════════════
  {
    const conversas = []
    const chamados = []
    for (let i = 0; i < 45; i++) { conversas.push(conv(i, { ticket_id: 'T' + i })); chamados.push({ id: 'T' + i, title: 'x' + i }) }
    const c = cenario({ conversas, chamados })
    const r = await lista(c.ctx())
    ok('45 chamados: no máximo 10 buscas ao mesmo tempo', c.estado.maxEmVoo === 10, c.estado.maxEmVoo)
    ok('  e todos os 45 achados', dados(r).filter((x) => x.ticket).length === 45, dados(r).filter((x) => x.ticket).length)
  }

  // ══ o limiar: 150 por id, 151 pela tabela ═════════════════════════════
  const monta = (n) => {
    const conversas = []
    const chamados = []
    const contatos = []
    for (let i = 0; i < n; i++) {
      conversas.push(conv(i, { ticket_id: 'T' + i, company_contact_id: 'K' + i }))
      chamados.push({ id: 'T' + i, title: 'Chamado ' + i, status: 'aberto', ticket_number: 1000 + i, company_name: 'Empresa ' + i })
      contatos.push({ id: 'K' + i, name: 'Contato ' + i })
    }
    return cenario({ conversas, chamados, contatos })
  }
  let porId, porTabela
  {
    const c = monta(150)
    porId = await lista(c.ctx())
    ok('150 ids distintos: por id', c.estado.ticketPorId.length === 150 && c.estado.ticketInteira === 0,
      { porId: c.estado.ticketPorId.length, inteira: c.estado.ticketInteira })
    ok('  contatos também', c.estado.contatoPorId.length === 150 && c.estado.contatoInteira === 0,
      { porId: c.estado.contatoPorId.length, inteira: c.estado.contatoInteira })
  }
  {
    const c = monta(151)
    porTabela = await lista(c.ctx())
    ok('151 ids distintos: uma leitura da tabela de chamados, nenhuma por id',
      c.estado.ticketInteira === 1 && c.estado.ticketPorId.length === 0,
      { porId: c.estado.ticketPorId.length, inteira: c.estado.ticketInteira })
    ok('  e uma da de contatos', c.estado.contatoInteira === 1 && c.estado.contatoPorId.length === 0,
      { porId: c.estado.contatoPorId.length, inteira: c.estado.contatoInteira })
  }
  // As 150 conversas em comum saem iguais pelos dois caminhos, byte a byte.
  {
    const semUltima = dados(porTabela).filter((x) => x.id !== 'c150')
    const a = JSON.stringify(dados(porId))
    const b = JSON.stringify(semUltima)
    ok('os dois caminhos devolvem a mesma resposta',
      a === b && dados(porId).length === 150 && dados(porId).every((x) => x.ticket && x.contact),
      { tamanhos: [a.length, b.length] })
  }

  fim()
})().catch((e) => { console.error('ERRO NO TESTE:', e); process.exit(1) })
