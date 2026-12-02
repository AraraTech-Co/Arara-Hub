// Tags do chamado (30/11/2026): regra única e as telas que a usam.
// Roda com: node tags-do-chamado.test.js
const { registrarTS, importarTela, semComentarios } = require('./_tela')
const { carregarHandler } = require('./_carregar')
registrarTS()
let falhas = 0
function ok(nome, cond, obtido) {
  if (cond) console.log('ok    ' + nome)
  else { falhas++; console.log('FALHA ' + nome + '  -> ' + JSON.stringify(obtido)) }
}
const igual = (nome, a, b) => ok(nome, JSON.stringify(a) === JSON.stringify(b), a)
const so = (texto, trecho) => texto.split(trecho).length - 1 === 1

async function rodar() {
  const T = await importarTela('lib/tickets/tags.ts')

  igual('lê a lista: minúsculas, sem pontas, sem repetida', T.tagsDoChamado([' PDV ', 'pdv', 'Fiscal']), ['pdv', 'fiscal'])
  igual('  tag vazia não entra', T.tagsDoChamado(['', '  ', 'a']), ['a'])
  igual('  chamado sem tags dá lista vazia', [T.tagsDoChamado(null), T.tagsDoChamado(undefined), T.tagsDoChamado({}), T.tagsDoChamado(7)], [[], [], [], []])
  igual('  item que não é texto é ignorado', T.tagsDoChamado(['a', null, 3, { x: 1 }]), ['a'])
  igual('  texto com vírgula vira lista', T.tagsDoChamado('a, B'), ['a', 'b'])

  igual('wizard: o texto ainda no campo conta', T.juntarTags([], 'Teste-A, teste-b'), ['teste-a', 'teste-b'])
  igual('  soma ao que já foi escolhido, sem repetir', T.juntarTags(['z', 'a'], 'A, b, b'), ['z', 'a', 'b'])
  igual('  campo vazio não acrescenta nada', T.juntarTags(['a'], ' , '), ['a'])
  igual('  sem nenhuma tag, grava lista vazia', T.juntarTags([], ''), [])

  igual('edição: campo intocado não regrava as tags', T.tagsParaGravar(['PDV', 'x'], T.textoDasTags(['PDV', 'x'])), undefined)
  igual('  campo mudado grava normalizado', T.tagsParaGravar(['x'], 'X, Novo'), ['x', 'novo'])
  igual('  apagar tudo grava lista vazia', T.tagsParaGravar(['x'], ''), [])

  const quadro = [{ tags: ['Pdv'] }, { tags: ['fiscal', 'pdv'] }, { tags: null }, {}]
  igual('filtro: opções em uso, sem repetir, em ordem', T.opcoesDeTag(quadro), ['fiscal', 'pdv'])
  igual('  a escolhida continua na lista sem chamado', T.opcoesDeTag([], 'sumiu'), ['sumiu'])
  igual('  traz quem tem a tag, inclusive a antiga com maiúscula',
    quadro.map((c) => T.passaNoFiltroDeTag(c.tags, 'pdv')), [true, true, false, false])
  igual('  sem tag escolhida, passa tudo', quadro.map((c) => T.passaNoFiltroDeTag(c.tags, '')), [true, true, true, true])
  ok('  parte do nome não casa', T.passaNoFiltroDeTag(['pdv-2'], 'pdv') === false)

  // ── As telas usam a regra ────────────────────────────────────────────────
  const wiz = semComentarios('_components/kanban/create-ticket-wizard.tsx')
  ok('wizard soma o texto do campo', so(wiz, 'const tagsFinais = juntarTags(form.tags, form.tagInput);'))
  ok('wizard envia as tags finais', so(wiz, 'tags: tagsFinais,'))
  ok('wizard revisa as tags finais', so(wiz, "label=\"Tags\"       value={tagsFinais.join(', ')}"))
  const ficha = semComentarios('_components/tickets/ticket-summary-card.tsx')
  ok('ficha lê as tags do chamado', so(ficha, 'const tags = tagsDoChamado(ticket.tags)') && so(ficha, '{tags.map((t) => ('))
  ok('ficha mostra a unidade', so(ficha, 'rotulo="Unidade" valor={str(ticket.unit_name)}'))
  const hook = semComentarios('_hooks/use-ticket-edit-form.ts')
  ok('edição só manda tags se mudaram', so(hook, 'const tags = tagsParaGravar(ticket.tags, form.tagsRaw);') && so(hook, 'if (tags) payload.tags = tags;'))
  ok('edição avisa a tela depois de salvar', so(hook, 'onSaved?.();')
    && so(semComentarios('_components/tickets/admin-ticket-details.tsx'), 'useTicketEditForm(ticket, isDescriptionLocked, onSaved);')
    && so(semComentarios('(admin)/admin/tickets/view/client.tsx'), 'ocultarAcoes\n              onSaved={load}'))
  ok('card mostra as tags', so(semComentarios('_components/kanban/kanban-card.tsx'), '<TagsDoCard valor={ticket.tags} />'))
  const board = semComentarios('_components/kanban/kanban-board.tsx')
  ok('quadro aplica o filtro', so(board, 'if (!passaNoFiltroDeTag(t.tags, tagFilter)) return false;'))
  ok('quadro recalcula quando a tag muda', /slaFilter, escalatedFilter, sourceFilter, tagFilter(, internoFilter)?\]\);\s+const applySortToColumn/.test(board))
  ok('quadro limpa o filtro', so(board, "setTagFilter('');"))
  ok('quadro guarda a tag no preset', so(board, 'escalatedFilter, sourceFilter, tagFilter,\n  });'))
  ok('o preset sem tag limpa a tag', so(board, "handleTagFilter(config.tagFilter ?? '');"))
  ok('computador e celular recebem o filtro', board.split('setTagFilter={handleTagFilter}').length === 3)

  // ── O servidor já grava e devolve: a tela só tem o que mostrar se isto valer
  const linhas = []
  const Ticket = {
    findMany: async () => linhas.map((l) => ({ ...l })),
    findById: async (id) => linhas.find((l) => l.id === id) || null,
    create: async (d) => { const r = { id: 't1', ...d }; linhas.push(r); return r },
    update: async (id, p) => Object.assign(linhas.find((l) => l.id === id), p),
  }
  const vazio = { findMany: async () => [], findById: async () => null, create: async (d) => d, update: async () => ({}) }
  const models = {
    Ticket, ActivityLog: vazio, TicketSequence: vazio,
    Unit: { ...vazio, findById: async (id) => (id === 'u1' ? { id: 'u1', name: 'Matriz' } : null) },
    Profile: { ...vazio, findById: async () => ({ id: 'ana', role: 'support' }) },
  }
  const chamar = async (marca, params, body) => {
    let corpo = null
    const reply = { status() { return this }, send(b) { corpo = b; return b } }
    await carregarHandler(marca)({ models, params, body, query: {}, headers: {}, user: { id: 'ana' }, reply })
    return corpo
  }
  await chamar('398 tickets POST /tickets (', {}, { title: 'x', tags: T.juntarTags([], 'Teste-A, teste-b'), unit_id: 'u1' })
  await chamar('418 tickets PUT /tickets/:id (', { id: 't1' }, { title: 'y' })
  const lido = await chamar('363 tickets GET /tickets/:id (', { id: 't1' }, {})
  igual('servidor: as tags sobrevivem à edição de outro campo', [lido.title, lido.tags], ['y', ['teste-a', 'teste-b']])
  igual('servidor: devolve o nome da unidade que a ficha mostra', lido.unit_name, 'Matriz')

  console.log(falhas ? `\n${falhas} FALHA(S)` : '\ntodos os casos passaram')
  process.exit(falhas ? 1 : 0)
}
rodar().catch((e) => { console.log('FALHA exceção -> ' + (e && e.stack)); process.exit(1) })
