// Número DEV livre mesmo com as tabelas acima do teto de 500.
//
// `alocarNumeroDev` (cópia em 392, 404 e na sync do GitHub) parte do maior
// número visto na leitura de chamados e do contador `dev_ticket_number` em
// TicketSequence. Os dois podem ficar fora das 500 linhas mais novas: cada card
// grava uma linha `claim:dev:*` na tabela de sequências, e um chamado antigo
// escalado agora guarda um número alto. A alocação lê o contador por filtro e
// confere o número escolhido por igualdade antes de devolvê-lo.
//
// Roda com: node numero-dev-sem-teto.test.js
const fs = require('fs')
const { carregarHandlerEContexto, ok, fim, ARQ } = require('./_carregar.js')

const TETO = 500
const ROTAS = [
  'tickets POST /dev/tickets (',
  'tickets POST /tickets/:id/escalar-dev (',
  'POST /dev/github/sincronizar (',
]

/** Modelo com o contrato da camada: sem filtro, só as 500 mais novas; filtro por igualdade exata. */
function modelo(linhas, { filtroFalha = null } = {}) {
  const dados = linhas.map((l) => ({ ...l }))
  const leituras = []
  return {
    dados,
    leituras,
    api: {
      findMany: async (arg = {}) => {
        leituras.push(arg)
        const chaves = Object.keys(arg || {}).filter((k) => k !== 'limit' && k !== 'offset')
        if (!chaves.length) return dados.slice(0, TETO)
        if (filtroFalha && chaves.includes(filtroFalha)) throw new Error('leitura filtrada indisponível')
        const lim = Math.min(Number(arg.limit) || TETO, TETO)
        return dados.filter((l) => chaves.every((k) => String(l[k] ?? '') === String(arg[k]))).slice(0, lim)
      },
      findById: async (id) => dados.find((l) => l.id === id) || null,
      // Mais novo primeiro, como o ORDER BY created_at DESC da plataforma.
      create: async (r) => { const row = { id: 'n' + dados.length, ...r }; dados.unshift(row); return row },
      update: async (id, p) => { const r = dados.find((x) => x.id === id); if (!r) throw new Error('not found'); Object.assign(r, p); return r },
      delete: async () => ({ ok: true }),
    },
  }
}

const dev = (n) => 'DEV-' + String(n).padStart(5, '0')

/**
 * 600 chamados: os 500 mais novos com DEV-00001..00500 (vistos na leitura sem
 * filtro), mais 100 antigos com um status que nenhuma partição conhece — a
 * leitura volta incompleta e eles ficam de fora. Um deles guarda `usadoFora`.
 */
function chamados(usadoFora) {
  const novos = Array.from({ length: 500 }, (_, i) => ({ id: 't' + i, status: 'backlog', board: 'dev', dev_ticket_number: dev(500 - i) }))
  const antigos = Array.from({ length: 100 }, (_, i) => ({ id: 'a' + i, status: 'status_raro_' + i, board: 'suporte' }))
  if (usadoFora) antigos[50].dev_ticket_number = usadoFora
  return [...novos, ...antigos]
}

/** 600 linhas `claim:dev:*` mais novas que a linha do contador. */
function sequencias(proximo) {
  const claims = Array.from({ length: 600 }, (_, i) => ({ id: 'c' + i, key: 'claim:dev:' + dev(i + 1), next: i + 2 }))
  return proximo == null ? claims : [...claims, { id: 'dev_ticket_number_seq', key: 'dev_ticket_number', next: proximo }]
}

let casos = 0
const contar = (nome, cond, det) => { casos++; ok(nome, cond, det) }

;(async () => {
  for (const marca of ROTAS) {
    // O carregador sai com 0 ("PENDENTE") se a rota não existir: aqui isso é falha.
    const vezes = fs.readFileSync(ARQ, 'utf8').split(marca).length - 1
    if (vezes !== 1) { console.log(`FALHA rota ${marca} aparece ${vezes} vez(es)`); process.exit(1) }
    const { contexto } = carregarHandlerEContexto(marca)
    const alocar = contexto.alocarNumeroDev
    contar(`${marca}: a cópia existe`, typeof alocar === 'function', typeof alocar)
    if (typeof alocar !== 'function') continue

    // 1. Contador fora das 500 sequências mais novas, número 501 já usado fora da leitura.
    {
      const T = modelo(chamados(dev(501)))
      const S = modelo(sequencias(502))
      const n = await alocar(T.api, S.api)
      contar(`${marca}: contador além do teto vale (DEV-00502)`, n === dev(502), n)
      contar(`${marca}: contador lido por filtro`, S.leituras.some((a) => a.key === 'dev_ticket_number'), S.leituras)
      const c = S.dados.find((r) => r.key === 'dev_ticket_number')
      contar(`${marca}: contador avança para 503`, c && Number(c.next) === 503, c)
      contar(`${marca}: nenhum contador duplicado`, S.dados.filter((r) => r.key === 'dev_ticket_number').length === 1, S.dados.filter((r) => r.key === 'dev_ticket_number'))
    }

    // 2. Sem contador nenhum e DEV-00501 usado por chamado fora da leitura: pula para 502.
    {
      const T = modelo(chamados(dev(501)))
      const S = modelo(sequencias(null))
      const n = await alocar(T.api, S.api)
      contar(`${marca}: número usado fora da leitura não se repete`, n === dev(502), n)
      contar(`${marca}: conferência por igualdade no número`, T.leituras.some((a) => a.dev_ticket_number === dev(501)), T.leituras.filter((a) => a.dev_ticket_number))
    }

    // 3. A conferência falha: não devolve número sem poder conferir.
    {
      const T = modelo(chamados(null), { filtroFalha: 'dev_ticket_number' })
      const S = modelo(sequencias(502))
      let erro = null; let n = null
      try { n = await alocar(T.api, S.api) } catch (e) { erro = e.message }
      contar(`${marca}: sem conferir, não aloca`, n === null && /conferir/.test(String(erro)), { n, erro })
      contar(`${marca}: sem conferir, contador intacto`, Number(S.dados.find((r) => r.key === 'dev_ticket_number').next) === 502, S.dados.find((r) => r.key === 'dev_ticket_number'))
    }

    // 4. Tabelas pequenas: segue o contador, como sempre.
    {
      const T = modelo([{ id: 'x', status: 'backlog', dev_ticket_number: dev(3) }])
      const S = modelo([{ id: 'dev_ticket_number_seq', key: 'dev_ticket_number', next: 7 }])
      const n = await alocar(T.api, S.api)
      contar(`${marca}: tabela pequena segue o contador (DEV-00007)`, n === dev(7), n)
    }
  }
  // Sentinela: 3 cópias × 10 casos, mais este. Um caso que sumir (rota não achada, erro engolido) reprova.
  contar('total exato de casos', casos + 1 === 3 * 10 + 1, casos + 1)
  fim()
})().catch((e) => { console.log('FALHA erro inesperado  -> ' + e.stack); process.exit(1) })
