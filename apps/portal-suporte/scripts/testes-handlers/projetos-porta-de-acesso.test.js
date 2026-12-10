// A porta de VER o módulo de Projetos, no SERVIDOR.
//
// Toda a equipe (support+) vê. Cliente (`user` / `vendedor`) fica de fora.
// A caixa "Projetos" em Editar membro não é mais a porta. Planejar continua
// sendo outra permissão (`planejamento` ou admin+).
//
// Também confere que os handlers do módulo têm a MESMA porta: se a próxima
// rota nascer com régua antiga, a varredura acusa.
//
// Roda com: node projetos-porta-de-acesso.test.js
const fs = require('node:fs')
const { carregarHandlerEContexto, reply, ok, fim, ARQ } = require('./_carregar.js')

const VER = '292 projetos GET /projetos'
const VER_ATIV = '507 projetos GET /projetos/:id/atividades'
const ESCREVER_ATIV = '508 projetos POST /projetos/:id/atividades'

function modelo(linhas) {
  return {
    findById: async (id) => linhas.find((l) => String(l.id) === String(id)) || null,
    findMany: async () => linhas.slice(),
    create: async (d) => { linhas.push(d); return d },
    update: async (id, d) => {
      const i = linhas.findIndex((l) => String(l.id) === String(id))
      if (i >= 0) linhas[i] = Object.assign({}, linhas[i], d)
      return linhas[i]
    },
    delete: async () => true,
  }
}

// Conta o que foi GRAVADO. "Recusou" medido só pelo status esconde o caso em
// que a rota grava e depois devolve 403; a contagem vem do mesmo objeto que o
// handler recebe, não de um emulador à parte.
function contado(m, c) {
  return {
    findById: m.findById,
    findMany: m.findMany,
    create: async (d) => { c.n++; return m.create(d) },
    update: async (id, d) => { c.n++; return m.update(id, d) },
    delete: async (id) => { c.n++; return m.delete(id) },
  }
}

function montar(perfil, o) {
  o = o || {}
  const ctx = {
    headers: {},
    user: { id: 'u1' },
    params: o.params || { id: 'p1' },
    query: {},
    body: o.body || {},
    reply: reply(),
    models: {
      Profile: { findById: async () => Object.assign({ id: 'u1' }, perfil) },
      Sessao: { findById: async () => null },
      Projeto: modelo([{ id: 'p1', nome: 'Projeto 1', created_at: '2026-01-01T00:00:00.000Z' }]),
      Ticket: modelo([]),
      ProjetoFase: modelo([]),
      CardDependencia: modelo([]),
      ActivityLog: modelo([]),
      ProjetoAtividade: modelo([]),
      ProjetoAtividadeEvento: modelo([]),
      // Sem estes dois, as rotas de marco e de membro param num 500 antes da
      // porta, e "não gravou" sairia verdadeiro sem a porta existir.
      ProjetoMarco: modelo([{ id: 'p1', projeto_id: 'p1', nome: 'Marco' }]),
      ProjetoMembro: modelo([{ id: 'm1', projeto_id: 'p1', user_id: 'u1', papel: 'participante' }]),
    },
  }
  if (o.contagem) {
    for (const nome of Object.keys(ctx.models)) {
      if (nome === 'Profile' || nome === 'Sessao') continue
      ctx.models[nome] = contado(ctx.models[nome], o.contagem)
    }
  }
  return ctx
}

// Quem é quem. `nivel` do servidor vem de `role` pelo _RANK/_APELIDOS: master
// é apelido de admin, member/agent são apelidos de support.
const QUEM = {
  'master':              { role: 'master',    feature_grants: [] },
  'admin':               { role: 'admin',     feature_grants: [] },
  'developer':           { role: 'developer', feature_grants: [] },
  'developer+projetos':  { role: 'developer', feature_grants: ['projetos'] },
  'developer+planejamento': { role: 'developer', feature_grants: ['planejamento'] },
  'support+qa':          { role: 'support',   feature_grants: ['qa'] },
  'support+planejamento': { role: 'support',  feature_grants: ['planejamento'] },
  'support':             { role: 'support',   feature_grants: [] },
  'user+projetos':       { role: 'user',      feature_grants: ['projetos'] },
  'vendedor+planejamento': { role: 'vendedor', feature_grants: ['planejamento'] },
  'user+planejamento':   { role: 'user',      feature_grants: ['planejamento'] },
  'vendedor+projetos':   { role: 'vendedor',  feature_grants: ['projetos'] },
  'user':                { role: 'user',      feature_grants: [] },
  'support+projetos':    { role: 'support',   feature_grants: ['projetos'] },
}

async function respostaDe(marca, quem, extra) {
  if (!QUEM[quem]) throw new Error('perfil desconhecido no teste: ' + quem)
  const contagem = { n: 0 }
  const { handler } = carregarHandlerEContexto(marca)
  const ctx = montar(QUEM[quem], Object.assign({ contagem }, extra || {}))
  let status
  try {
    status = (await handler(ctx)).status
  } catch (e) {
    // Exceção aqui mataria o arquivo e o caso passaria por omissão.
    status = 'estouro: ' + e.message
  }
  return { status, gravou: contagem.n }
}

async function statusDe(marca, quem, extra) {
  // Nome fora do mapa daria `perfil: undefined`, um 403 e a impressão de que a
  // regra recusou. Melhor parar dizendo o nome errado.
  if (!QUEM[quem]) throw new Error('perfil desconhecido no teste: ' + quem)
  const { handler } = carregarHandlerEContexto(marca)
  const r = await handler(montar(QUEM[quem], extra))
  return r.status
}

;(async () => {
  // ── 1. A porta do módulo: equipe inteira vê ───────────────────────────────
  {
    const esperado = {
      'master': 200, 'admin': 200,
      'developer+projetos': 200, 'support+projetos': 200,
      'developer': 200, 'support+qa': 200,
      // Cliente fica de fora mesmo com caixa marcada.
      'user+projetos': 403, 'user+planejamento': 403,
      'vendedor+projetos': 403,
      'support+planejamento': 200,
      'support': 200, 'user': 403,
    }
    for (const marca of [VER, VER_ATIV]) {
      const vistos = {}
      for (const quem of Object.keys(esperado)) vistos[quem] = await statusDe(marca, quem)
      for (const quem of Object.keys(esperado)) {
        ok(`porta:${quem}:${marca.split(' ')[0]}=${esperado[quem]}`,
          vistos[quem] === esperado[quem], vistos)
      }
    }
    // O nível é a causa: mesma ausência de grant, só o cargo muda.
    const cliente = await statusDe(VER, 'user')
    const equipe = await statusDe(VER, 'support')
    ok('o-nivel-e-a-causa-da-diferenca',
      cliente === 403 && equipe === 200, { cliente, equipe })
    // Caixa sozinha não abre para cliente.
    const clienteComCampo = await statusDe(VER, 'user+projetos')
    ok('caixa-nao-abre-para-cliente', clienteComCampo === 403, clienteComCampo)
  }

  // ── 2. Nenhuma caixa deixa quem está abaixo de `support` GRAVAR ───────────
  //
  // Ver é `_podeVer`; gravar passa por `_podePlanejar` e `_podeMexerNoCard`. As
  // três portas consultam o mesmo piso, e esta varredura é o que prova que
  // consultam: toda rota de ESCRITA do módulo, com a caixa `planejamento`
  // marcada num perfil de cliente, recusa E não grava nada.
  {
    const texto = fs.readFileSync(ARQ, 'utf8')
    const re = /\n  \/\/ (\d+[a-z]? projetos (POST|PATCH|DELETE) \S+)/g
    const escritas = []
    let m
    while ((m = re.exec(texto))) escritas.push(m[1])
    // Se a varredura achar pouca coisa, o resto do bloco passa de graça.
    ok('achou-as-rotas-de-escrita-do-modulo', escritas.length >= 14, escritas.length)

    const corpo = {
      params: { id: 'p1', tid: 'p1', fid: 'p1', mid: 'p1', did: 'p1', uid: 'u1', aid: 'p1' },
      body: {
        titulo: 'Atividade', descricao: 'Detalhe', nome: 'Projeto', name: 'Projeto',
        responsavel_id: 'u1', previsao_entrega: '2026-12-01',
        de_id: 'p1', para_id: 'p1', user_id: 'u1', status: 'backlog',
      },
    }
    for (const marca of escritas) {
      for (const quem of ['user+planejamento', 'vendedor+planejamento', 'user+projetos']) {
        const r = await respostaDe(marca, quem, corpo)
        ok(`escrita-recusa:${quem}:${marca.split(' ')[0]}`, r.status === 403, r)
        ok(`escrita-nao-grava:${quem}:${marca.split(' ')[0]}`, r.gravou === 0, r)
      }
      // O contraste: a MESMA caixa, a mesma rota, e só o cargo muda. Sem ele,
      // "cliente recusa" passaria num handler que recusasse todo mundo.
      const equipe = await respostaDe(marca, 'support+planejamento', corpo)
      ok(`escrita-passa-da-porta:support+planejamento:${marca.split(' ')[0]}`,
        equipe.status !== 403, equipe)
    }
  }

  // ── 4. O campo dá ACESSO, não escrita ─────────────────────────────────────
  //
  // O alcance por ação (D6c) foi decidido em 29/10: CRIAR atividade é só de
  // quem planeja. Então o campo "Projetos" dá o módulo e nada mais — e o
  // developer comum, que antes criava, também não cria mais. Quem muda isso é
  // o grant `planejamento`, que é outra permissão.
  {
    const corpo = {
      body: {
        titulo: 'Atividade', descricao: 'Detalhe',
        responsavel_id: 'u1', previsao_entrega: '2026-12-01',
      },
      params: { id: 'p1' },
    }
    const verUsuario = await statusDe(VER_ATIV, 'support+projetos')
    const escreverUsuario = await statusDe(ESCREVER_ATIV, 'support+projetos', corpo)
    const escreverDev = await statusDe(ESCREVER_ATIV, 'developer', corpo)
    const escreverPlanejador = await statusDe(ESCREVER_ATIV, 'developer+planejamento', corpo)
    ok('campo-projetos-ve-mas-nao-escreve', verUsuario === 200 && escreverUsuario === 403,
      { verUsuario, escreverUsuario })
    ok('developer-comum-tambem-nao-cria-mais', escreverDev === 403, escreverDev)
    ok('quem-planeja-cria', escreverPlanejador === 201, escreverPlanejador)
  }

  // ── 4b. Quem planeja CRIA e LISTA ────────────────────────────────────────
  //
  // O grant `planejamento` abria o POST e o PATCH de atividade e não abria a
  // listagem, porque a 507 passa só por `_podeVer`. A pessoa criava atividade e
  // não conseguia ver nenhuma. Continua valendo com a porta antiga fora.
  {
    const corpo = {
      body: {
        titulo: 'Atividade', descricao: 'Detalhe',
        responsavel_id: 'u1', previsao_entrega: '2026-12-01',
      },
      params: { id: 'p1' },
    }
    const cria = await statusDe(ESCREVER_ATIV, 'support+planejamento', corpo)
    const lista = await statusDe(VER_ATIV, 'support+planejamento')
    const projeto = await statusDe(VER, 'support+planejamento')
    ok('quem-planeja-cria-e-lista',
      cria === 201 && lista === 200 && projeto === 200, { cria, lista, projeto })

    // Equipe sem grant de planejamento vê, mas não cria.
    ok('support-sem-grant-ve',
      (await statusDe(VER_ATIV, 'support')) === 200, null)
    ok('developer-sem-grant-ve',
      (await statusDe(VER_ATIV, 'developer')) === 200, null)
  }

  // ── 5. Os 21 handlers do módulo têm a MESMA porta ─────────────────────────
  {
    const texto = fs.readFileSync(ARQ, 'utf8')
    const entradas = []
    const re = /\n  \/\/ (\d+ [^\n]*)\n([\s\S]*?)(?=\n  \/\/ \d+ |\n\]\n|$)/g
    let m
    while ((m = re.exec(texto))) entradas.push({ marca: m[1], corpo: m[2] })

    const doModulo = entradas.filter((e) => e.marca.includes(' projetos '))
    // 25 = os 21 de antes mais as quatro rotas de Materiais de Apoio, que são
    // do mesmo módulo e carregam a mesma porta.
    ok('achou-os-25-handlers-do-modulo', doModulo.length === 25, doModulo.length)

    // O que SAIU. Uma rota que ficasse para trás teria a porta antiga de volta,
    // e o módulo passaria a ter duas réguas ao mesmo tempo.
    const SAIU = [
      'var _PORTA_ANTIGA_DE_PROJETOS = true;',
      'if (!_PORTA_ANTIGA_DE_PROJETOS) return false;',
      'return eu.nivel >= _RANK.developer || eu.grants.indexOf(\\"qa\\") >= 0;',
    ]
    for (const p of SAIU) {
      const sobrou = doModulo.filter((e) => e.corpo.includes(p)).map((e) => e.marca)
      ok('porta-antiga-fora-de-todos:' + p.slice(0, 40), sobrou.length === 0, sobrou)
    }

    // O que FICOU em `_podeVer`: equipe inteira, sem caixa.
    const FICOU_VER = [
      'function _podeVer(eu) {',
      'return _daEquipe(eu);',
    ]
    for (const p of FICOU_VER) {
      const faltam = doModulo.filter((e) => !e.corpo.includes(p)).map((e) => e.marca)
      ok('porta-ver-em-todos:' + p.slice(0, 40), faltam.length === 0, faltam)
    }
    // Planejar ainda exige admin ou grant — e o piso nas portas de escrita.
    const FICOU_PLANEJAR = [
      'function _podePlanejar(eu) {',
      'if (eu.nivel >= _RANK.admin) return true;',
      'return eu.grants.indexOf(\\"planejamento\\") >= 0;',
    ]
    for (const p of FICOU_PLANEJAR) {
      const faltam = doModulo.filter((e) => !e.corpo.includes(p)).map((e) => e.marca)
      ok('porta-planejar-em-todos:' + p.slice(0, 40), faltam.length === 0, faltam)
    }

    // O piso de nível nas portas de ESCRITA (planejar + mexer no card). Ver
    // usa `_daEquipe` direto, sem o `if (!_daEquipe) return false`. Conta por
    // `compileController` decodificado — o comentário do DELETE /projetos/:id
    // não tem número, e a varredura por marca colaria dois handlers num corpo.
    const PISO = 'if (!_daEquipe(eu)) return false;'
    const semPiso = []
    for (const e of doModulo) {
      const lit = [...e.corpo.matchAll(/compileController\("((?:[^"\\]|\\.)*)"\)/g)]
      for (const [, esc] of lit) {
        let codigo
        try { codigo = JSON.parse('"' + esc + '"') } catch { continue }
        const n = codigo.split(PISO).length - 1
        if (n !== 2) semPiso.push(e.marca + ':' + n)
      }
    }
    ok('o-piso-esta-nas-duas-portas-de-escrita-de-todo-handler', semPiso.length === 0, semPiso)
    const semFuncao = doModulo
      .filter((e) => !e.corpo.includes('function _daEquipe(eu) {'))
      .map((e) => e.marca)
    ok('todo-handler-do-modulo-tem-a-funcao-do-piso', semFuncao.length === 0, semFuncao)

    // NENHUM handler do módulo responde sem PESSOA.
    //
    // A porta do módulo (`_podeVer`) não basta: `_perfilDe` trata "sem pessoa"
    // como chamada de serviço e devolve `servico: true`, que passa por ela. As
    // rotas de Materiais nasceram assim e foram ao ar assim — uma chave de app
    // listava, gravava, baixava e apagava material. Quem fecha isso é o
    // invólucro de sessão, e esta varredura é o que impede a próxima rota do
    // módulo de nascer sem ele.
    const INVOLUCRO = 'module.exports = { handler: _gsComSessao };'
    const semSessao = doModulo.filter((e) => !e.corpo.includes(INVOLUCRO)).map((e) => e.marca)
    ok('todo-handler-do-modulo-exige-sessao', semSessao.length === 0, semSessao)

    // E a constante da transição não ficou em módulo nenhum do arquivo.
    const sobras = entradas
      .filter((e) => e.corpo.includes('_PORTA_ANTIGA_DE_PROJETOS'))
      .map((e) => e.marca)
    ok('a-constante-da-transicao-nao-existe-mais', sobras.length === 0, sobras)
  }

  fim()
})()
