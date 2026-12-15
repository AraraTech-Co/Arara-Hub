// Servidores de teste no Kanban Dev (ex-HML).
//
// Entrar em Pronto p/ Teste exige environment ∈ SERVIDORES_TESTE; ocupação
// enquanto pronto_para_teste | em_testes; troca via PATCH servidor-teste.
//
// Roda com: node kanban-dev-servidor-hml.test.js
const { carregarHandler, carregarContexto, reply, ok, fim } = require('./_carregar.js')
const { camadaFindMany } = require('./_camada.js')
const { registrarTS, importarTela } = require('./_tela.js')

registrarTS()

const MOVER = '393 tickets POST /dev/tickets/:id/mover'
const TROCAR = '511 tickets PATCH /dev/tickets/:id/servidor-teste'

function card(o) {
  return {
    id: o.id, ticket_number: o.numero || ('DEV-' + o.id), quadro: 'dev',
    status: o.status || 'desenvolvimento_finalizado', environment: o.env === undefined ? '' : o.env,
    title: 'Card', updated_at: '2026-02-01T00:00:00.000Z',
    pull_request_url: 'https://github.com/x/y/pull/1',
  }
}

function montar({ perfil, params, body, cards }) {
  const linhas = (cards || []).slice()
  const reg = { update: [], log: [] }
  return {
    reg,
    linhas,
    ctx: {
      headers: {}, user: { id: 'u1' }, params: params || { id: 'c1' }, query: {},
      body: body || {}, reply: reply(),
      models: {
        Profile: {
          findById: async () => Object.assign(
            { id: 'u1', role: 'developer', feature_grants: [] }, perfil || {}),
        },
        Sessao: { findById: async () => null },
        Ticket: {
          findById: async (id) => linhas.find((l) => String(l.id) === String(id)) || null,
          findMany: async (f) => camadaFindMany(linhas, f),
          update: async (id, d) => {
            reg.update.push({ id: String(id), dados: d })
            const i = linhas.findIndex((l) => String(l.id) === String(id))
            if (i >= 0) linhas[i] = Object.assign({}, linhas[i], d)
            return linhas[i]
          },
        },
        ActivityLog: { create: async (d) => { reg.log.push(d); return d } },
        TicketMessage: { create: async () => ({}) },
      },
    },
  }
}

;(async () => {
  const L = await importarTela('lib/servidores-teste.ts')

  // ── 1. Lista e labels ─────────────────────────────────────────────────────
  {
    ok('tem-cinco-servidores', L.SERVIDORES_TESTE.length === 5, L.SERVIDORES_TESTE)
    ok('sgc-hefler-e-servidor', L.ehServidorTeste('sgc-hefler'), null)
    ok('inventado-nao-e-servidor', !L.ehServidorTeste('americana'), null)
    ok('label-title-case', L.labelServidorTeste('sgc-will') === 'Sgc Will', L.labelServidorTeste('sgc-will'))
    ok('trava-pronto-e-em-testes',
      L.travaTeste('pronto_para_teste') && L.travaTeste('em_testes') && !L.travaTeste('backlog'), null)
  }

  // ── 2. Lista do handler = lista da tela ───────────────────────────────────
  {
    for (const marca of [MOVER, TROCAR]) {
      const ctx = carregarContexto(marca)
      const noServidor = (ctx.SERVIDORES_TESTE || []).slice()
      ok('a-lista-existe-no-handler:' + marca.split(' ')[0], noServidor.length > 0, noServidor.length)
      ok('a-lista-do-handler-e-igual-a-da-tela:' + marca.split(' ')[0],
        noServidor.join(',') === L.SERVIDORES_TESTE.join(','),
        { handler: noServidor, tela: L.SERVIDORES_TESTE })
      ok('as-colunas-que-reservam-sao-as-mesmas:' + marca.split(' ')[0],
        Object.keys(ctx.STATUS_TRAVAM_TESTE || {}).sort().join(',')
          === L.STATUS_TRAVAM_TESTE.slice().sort().join(','),
        Object.keys(ctx.STATUS_TRAVAM_TESTE || {}))
    }
  }

  // ── 3. Mover para Pronto p/ Teste com servidor livre ──────────────────────
  {
    const srv = L.SERVIDORES_TESTE[0]
    const h = carregarHandler(MOVER)
    const m = montar({
      params: { id: 'c1' },
      body: { status: 'pronto_para_teste', environment: srv },
      cards: [card({ id: 'c1', status: 'desenvolvimento_finalizado' })],
    })
    const r = await h(m.ctx)
    const gravado = (m.reg.update[0] || {}).dados || {}
    ok('mover-com-servidor-grava', r.status === 200 || r.status === undefined,
      { status: r.status, body: r.body })
    ok('mover-com-servidor-guarda-o-slug', gravado.environment === srv, gravado)
    ok('mover-com-servidor-muda-status', gravado.status === 'pronto_para_teste', gravado)
  }

  // ── 4. Sem escolher / inválido → 400 ──────────────────────────────────────
  {
    for (const [nome, env] of [['sem-campo', undefined], ['vazio', ''], ['inventado', 'servidor-x']]) {
      const h = carregarHandler(MOVER)
      const m = montar({
        params: { id: 'c1' },
        body: Object.assign({ status: 'pronto_para_teste' }, env === undefined ? {} : { environment: env }),
        cards: [card({ id: 'c1', status: 'desenvolvimento_finalizado' })],
      })
      const r = await h(m.ctx)
      ok('mover-sem-escolher-recusa:' + nome, r.status === 400, { nome, status: r.status })
      ok('mover-sem-escolher-nao-grava:' + nome, m.reg.update.length === 0, m.reg.update)
    }
  }

  // ── 5. Soft-move em outra coluna NÃO exige environment ────────────────────
  {
    const h = carregarHandler(MOVER)
    const m = montar({
      params: { id: 'c1' },
      body: { status: 'em_desenvolvimento' },
      cards: [card({ id: 'c1', status: 'backlog' })],
    })
    const r = await h(m.ctx)
    ok('soft-move-sem-environment-ok', r.status === 200 || r.status === undefined,
      { status: r.status, body: r.body })
    ok('soft-move-grava-status', ((m.reg.update[0] || {}).dados || {}).status === 'em_desenvolvimento',
      (m.reg.update[0] || {}).dados)
  }

  // ── 6. Trocar o servidor depois ───────────────────────────────────────────
  {
    const livre = L.SERVIDORES_TESTE[1]
    const ocupado = L.SERVIDORES_TESTE[2]

    {
      const h = carregarHandler(TROCAR)
      const m = montar({
        params: { id: 'c1' }, body: { environment: livre },
        cards: [card({ id: 'c1', status: 'pronto_para_teste', env: L.SERVIDORES_TESTE[0] })],
      })
      const r = await h(m.ctx)
      const g = (m.reg.update[0] || {}).dados || {}
      ok('trocar-para-livre-grava', (r.status === 200 || r.status === undefined) && g.environment === livre,
        { status: r.status, g })
      const aindaOcupado = m.linhas.some((c) => String(c.environment) === L.SERVIDORES_TESTE[0])
      ok('o-antigo-fica-livre-na-hora', !aindaOcupado, m.linhas.map((c) => c.environment))
      ok('a-troca-vai-para-o-historico', m.reg.log.length === 1, m.reg.log)
    }

    {
      const h = carregarHandler(TROCAR)
      const m = montar({
        params: { id: 'c1' }, body: { environment: ocupado },
        cards: [card({ id: 'c1', status: 'pronto_para_teste', env: L.SERVIDORES_TESTE[0] }),
          card({ id: 'c2', numero: 'DEV-77', status: 'em_testes', env: ocupado })],
      })
      const r = await h(m.ctx)
      ok('trocar-para-ocupado-recusa', r.status === 400, { status: r.status, body: r.body })
      ok('trocar-para-ocupado-nomeia-o-card',
        String((r.body || {}).error || '').includes('DEV-77'), r.body)
      ok('trocar-para-ocupado-nao-grava', m.reg.update.length === 0, m.reg.update)
    }

    {
      for (const st of ['em_desenvolvimento', 'teste_aprovado', 'backlog']) {
        const h = carregarHandler(TROCAR)
        const m = montar({
          params: { id: 'c1' }, body: { environment: livre },
          cards: [card({ id: 'c1', status: st, env: L.SERVIDORES_TESTE[0] })],
        })
        const r = await h(m.ctx)
        ok('trocar-fora-das-colunas-recusa:' + st, r.status === 400, { st, status: r.status })
      }
    }

    {
      const h = carregarHandler(TROCAR)
      const m = montar({
        params: { id: 'c1' }, body: { environment: L.SERVIDORES_TESTE[0] },
        cards: [card({ id: 'c1', status: 'em_testes', env: L.SERVIDORES_TESTE[0] })],
      })
      const r = await h(m.ctx)
      ok('valor-igual-nao-grava', m.reg.update.length === 0, m.reg.update)
      ok('valor-igual-responde-mudou-false', r.body && r.body.mudou === false, r.body)
    }
  }

  // ── 7. Portas de permissão ────────────────────────────────────────────────
  {
    const livre = L.SERVIDORES_TESTE[1]
    for (const papel of ['support', 'user']) {
      const h = carregarHandler(TROCAR)
      const m = montar({
        perfil: { role: papel }, params: { id: 'c1' }, body: { environment: livre },
        cards: [card({ id: 'c1', status: 'em_testes', env: L.SERVIDORES_TESTE[0] })],
      })
      const r = await h(m.ctx)
      ok('sem-permissao-403:' + papel, r.status === 403, { papel, status: r.status })
    }
    {
      const h = carregarHandler(TROCAR)
      const m = montar({
        params: { id: 'c1' }, body: { environment: livre },
        cards: [card({ id: 'c1', status: 'em_testes', env: L.SERVIDORES_TESTE[0] })],
      })
      m.ctx.user = {}
      const r = await h(m.ctx)
      ok('sem-sessao-401', r.status === 401, { status: r.status, body: r.body })
    }
  }

  // ── 8. Acima de 500: filtro na camada ─────────────────────────────────────
  {
    const alvo = L.SERVIDORES_TESTE[3]
    const massa = () => {
      const fora = [card({ id: 'cOcupante', numero: 'DEV-900', status: 'em_testes', env: alvo })]
      for (let i = 0; i < 600; i++) {
        fora.push(card({ id: 'f' + i, status: 'em_desenvolvimento', env: L.SERVIDORES_TESTE[0] }))
      }
      return fora
    }

    {
      const h = carregarHandler(TROCAR)
      const m = montar({
        params: { id: 'c1' }, body: { environment: alvo },
        cards: massa().concat([card({ id: 'c1', status: 'em_testes', env: L.SERVIDORES_TESTE[1] })]),
      })
      const r = await h(m.ctx)
      ok('acima-de-500:trocar-ve-o-ocupante-antigo', r.status === 400,
        { status: r.status, body: r.body })
      ok('acima-de-500:trocar-nomeia-o-ocupante',
        String((r.body || {}).error || '').includes('DEV-900'), r.body)
    }

    {
      const h = carregarHandler(MOVER)
      const m = montar({
        params: { id: 'c1' }, body: { status: 'pronto_para_teste', environment: alvo },
        cards: massa().concat([card({ id: 'c1', status: 'desenvolvimento_finalizado' })]),
      })
      const r = await h(m.ctx)
      ok('acima-de-500:mover-ve-o-ocupante-antigo', r.status === 400,
        { status: r.status, body: r.body })
    }
  }

  // ── 9. Contrato trocaMudouAlgo ────────────────────────────────────────────
  {
    const livre = L.SERVIDORES_TESTE[1]
    {
      const h = carregarHandler(TROCAR)
      const m = montar({
        params: { id: 'c1' }, body: { environment: livre },
        cards: [card({ id: 'c1', status: 'em_testes', env: L.SERVIDORES_TESTE[0] })],
      })
      const r = await h(m.ctx)
      ok('contrato:troca-responde-com-mudou-true', r.body.mudou === true, r.body)
      ok('contrato:a-tela-recarrega-depois-de-trocar', L.trocaMudouAlgo(r.body) === true, r.body)
    }
    ok('contrato:forma-estranha-manda-recarregar', L.trocaMudouAlgo(null) === true, null)
  }

  // ── 10. Tela ──────────────────────────────────────────────────────────────
  {
    const { semComentarios } = require('./_tela.js')
    const seletor = semComentarios('_components/kanban-dev/trocar-servidor-teste.tsx')
    ok('o-seletor-se-esconde-fora-das-colunas',
      /if \(!travaTeste\(card\.status\)\) return null/.test(seletor), null)
    ok('o-salvar-so-habilita-quando-muda',
      /disabled=\{!podeEditar \|\| !mudou \|\| salvando\}/.test(seletor), null)
    ok('o-seletor-consome-o-mudou-pela-funcao', seletor.includes('trocaMudouAlgo(r)'), null)

    const painel = semComentarios('_components/kanban-dev/servidores-teste-panel.tsx')
    ok('o-painel-lista-servidores-teste', painel.includes('SERVIDORES_TESTE'), null)

    const dialogo = semComentarios('_components/kanban-dev/dialogo-servidor-teste.tsx')
    ok('o-dialogo-existe', dialogo.includes('Servidor de teste'), null)

    const pagina = semComentarios('(admin)/admin/kanban-dev/page.tsx')
    ok('a-pagina-abre-dialogo-em-pronto-para-teste',
      /para === 'pronto_para_teste'/.test(pagina), null)
    ok('a-pagina-monta-o-painel', pagina.includes('ServidoresTestePanel'), null)
    ok('a-pagina-passa-cards-ao-painel-detalhe',
      /<PainelDetalhe[^>]*cards=\{cards\}/.test(pagina) || pagina.includes('cards={cards}'), null)
  }

  fim()
})()
