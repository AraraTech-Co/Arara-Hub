// Abertura da ficha (01/12/2026): tudo é pedido junto e o chamado aparece já.
// Roda com: node abertura-da-ficha.test.js
const { registrarTS, importarTela, semComentarios } = require('./_tela')
registrarTS()
let falhas = 0
function ok(nome, cond, obtido) {
  if (cond) console.log('ok    ' + nome)
  else { falhas++; console.log('FALHA ' + nome + '  -> ' + JSON.stringify(obtido)) }
}
const igual = (nome, a, b) => ok(nome, JSON.stringify(a) === JSON.stringify(b), a)
const porta = () => { const p = {}; p.espera = new Promise((s, n) => { p.abre = s; p.falha = n }); return p }
const gira = () => new Promise((r) => setTimeout(r, 5))

async function rodar() {
  const { carregarFicha } = await importarTela('lib/tickets/carregar-ficha.ts')
  const cena = (vigente = () => true) => {
    const t = porta(), a = porta(), b = porta(), log = []
    const fim = carregarFicha(
      () => { log.push('pede ticket'); return t.espera },
      { a: () => { log.push('pede a'); return a.espera }, b: () => { log.push('pede b'); return b.espera } },
      { vigente, ticket: (x) => log.push('ticket ' + x.id), parte: (n, v) => log.push(n + ' ' + JSON.stringify(v)) },
    ).then(() => log.push('fim'), (e) => log.push('erro ' + e.message))
    return { t, a, b, log, fim }
  }
  let c = cena()
  igual('tudo é pedido de uma vez', c.log.slice().sort(), ['pede a', 'pede b', 'pede ticket'])
  c.log.length = 0
  c.t.abre({ id: 1 }); await gira()
  igual('o chamado aparece sem esperar o resto', c.log, ['ticket 1'])
  c.b.abre(['x']); await gira()
  igual('cada parte aparece quando chega', c.log, ['ticket 1', 'b ["x"]'])
  c.a.abre([]); await c.fim
  igual('só termina com tudo entregue', c.log, ['ticket 1', 'b ["x"]', 'a []', 'fim'])

  c = cena(); c.log.length = 0
  c.a.abre([1]); await gira()
  igual('parte que chega antes do chamado é entregue', c.log, ['a [1]'])
  c.b.falha(new Error('x')); c.t.abre({ id: 1 }); await c.fim
  igual('parte que falha vira vazia e não derruba a ficha', c.log, ['a [1]', 'b []', 'ticket 1', 'fim'].sort((x, y) => c.log.indexOf(x) - c.log.indexOf(y)))
  ok('  e ela é entregue, para a seção não ficar carregando', c.log.includes('b []'), c.log)

  c = cena(); c.log.length = 0
  c.t.falha(new Error('404')); await gira()
  igual('chamado que falha avisa na hora', c.log, ['erro 404'])

  let v = true
  c = cena(() => v); c.log.length = 0
  v = false
  c.t.abre({ id: 1 }); c.a.abre([1]); c.b.abre([2]); await c.fim
  igual('resposta atrasada não escreve', c.log, ['fim'])

  const tela = semComentarios('(admin)/admin/tickets/view/client.tsx')
  const um = (nome, x) => ok('tela: ' + nome, tela.split(x).length === 2, tela.split(x).length - 1)
  um('mostra o chamado assim que chega', 'ticket: (t) => { setTicket(t); setLoading(false) }')
  um('marca a parte que chegou', 'setProntas((antes) => ({ ...antes, [nome]: true }))')
  um('leitura nova invalida a anterior', 'const vigente = () => minha === leitura.current')
  um('responsável espera as pessoas e os co-responsáveis', "{!tem('pessoas', 'coResponsaveis') ? <Carregando /> : ticketParaAcoes && (")
  um('edição espera pessoas e empresas', "{!edicaoAberta ? null : tem('pessoas', 'empresas') ? <AdminTicketDetails")
  um('a edição só monta quando é aberta, e não desmonta ao fechar', 'onToggle={(e) => { if (e.currentTarget.open) setEdicaoAberta(true) }}')
  um('anexos esperam', "{tem('anexos') ? <TicketAttachments")
  um('comentários internos esperam', "{tem('mensagens') ? <TicketInternalComments")
  um('mensagens esperam mensagens e pessoas', "{tem('mensagens', 'pessoas') ? <TicketMessages")
  um('o nome do responsável não some enquanto carrega', "const assigneeName = !tem('pessoas') && ticket?.assigned_to\n    ? 'Carregando…'")
  ok('tela: outro chamado começa do zero', /setLoading\(true\)\s+setTicket\(null\)\s+setProntas\(\{\}\)\s+setEdicaoAberta\(false\)\s+\}, \[id\]\)\s+useEffect\(\(\) => \{\s+void load\(\)/.test(tela))
  for (const r of ['messages', 'attachments', 'co-assignees']) um('busca ' + r, '/api/tickets/${id}/' + r + '`')
  um('busca pessoas', "araraFetch.get('/api/profiles')")
  um('busca empresas pelo cliente do cadastro', 'companiesApi.list().then((r) => r.data ?? [])')

  ok('tela: a conversa não rola a página na abertura', /const mensagensNaAbertura = useRef\(messages\)\s+useEffect\(\(\) => \{\s+if \(messages === mensagensNaAbertura\.current\) return\s+bottomRef/.test(semComentarios('_components/tickets/ticket-messages.tsx')))

  console.log(falhas ? `\n${falhas} FALHA(S)` : '\ntodos os casos passaram')
  process.exit(falhas ? 1 : 0)
}
rodar().catch((e) => { console.log('FALHA exceção -> ' + (e && e.stack)); process.exit(1) })
