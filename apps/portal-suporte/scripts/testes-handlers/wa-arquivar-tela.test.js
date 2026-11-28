// Tela das conversas arquivadas (scripts/wa-arquivar-conversas.py, 28/11/2026):
// o cliente monta o pedido certo, e quem precisa do histórico pede as
// arquivadas.
// Roda com: node wa-arquivar-tela.test.js
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { registerHooks } = require('node:module')
const { ok, fim } = require('./_carregar.js')

const APP = path.resolve(__dirname, '../../app')
const pedidos = []
globalThis.__pedidosWa = pedidos

// O transporte é trocado; o cliente é o de verdade.
registerHooks({
  resolve(esp, ctx, proximo) {
    if (esp === './client' && ctx.parentURL && ctx.parentURL.includes('/app/lib/api/whatsapp.ts')) {
      return { url: 'stub-wa:client', shortCircuit: true }
    }
    return proximo(esp, ctx)
  },
  load(url, ctx, proximo) {
    if (url === 'stub-wa:client') {
      return {
        format: 'module',
        source: `export const api = new Proxy({}, { get: (_t, verbo) => (u) => {
          globalThis.__pedidosWa.push(String(verbo).toUpperCase() + ' ' + u)
          return Promise.resolve({ data: [] })
        } })`,
        shortCircuit: true,
      }
    }
    return proximo(url, ctx)
  },
})

const semComentarios = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '')
const ocorrencias = (texto, trecho) => texto.split(trecho).length - 1

;(async () => {
  const { whatsappApi } = await import(pathToFileURL(path.join(APP, 'lib/api/whatsapp.ts')).href)

  const pede = async (...args) => {
    pedidos.length = 0
    await whatsappApi.listConversations(...args)
    return pedidos[0]
  }
  ok('sem nada: a lista do ciclo', (await pede()) === 'GET /api/whatsapp', pedidos)
  ok('com conta: só a conta', (await pede('vendas')) === 'GET /api/whatsapp?conta=vendas', pedidos)
  ok('com as arquivadas: ?arquivadas=1',
    (await pede(null, { arquivadas: true })) === 'GET /api/whatsapp?arquivadas=1', pedidos)
  ok('  com conta e arquivadas, as duas',
    (await pede('vendas', { arquivadas: true })) === 'GET /api/whatsapp?conta=vendas&arquivadas=1', pedidos)
  ok('  arquivadas: false é a lista do ciclo',
    (await pede(null, { arquivadas: false })) === 'GET /api/whatsapp', pedidos)

  // Quem precisa do histórico pede as arquivadas, uma vez cada.
  const PEDIDO = 'listConversations(null, { arquivadas: true })'
  const chamado = semComentarios(fs.readFileSync(path.join(APP, '_components/tickets/admin-ticket-details.tsx'), 'utf8'))
  const metricas = semComentarios(fs.readFileSync(path.join(APP, '_components/admin/whatsapp-analytics-client.tsx'), 'utf8'))
  ok('o detalhe do chamado acha a conversa também entre as arquivadas',
    ocorrencias(chamado, PEDIDO) === 1 && ocorrencias(chamado, 'listConversations(') === 1,
    { pedido: ocorrencias(chamado, PEDIDO), todas: ocorrencias(chamado, 'listConversations(') })
  ok('as métricas do WhatsApp contam também as arquivadas',
    ocorrencias(metricas, PEDIDO) === 1 && ocorrencias(metricas, 'listConversations(') === 1,
    { pedido: ocorrencias(metricas, PEDIDO), todas: ocorrencias(metricas, 'listConversations(') })

  // A inbox liga as arquivadas pelo estado da tela e as entrega ao ciclo.
  const inbox = semComentarios(fs.readFileSync(path.join(APP, '_components/inbox/inbox-client.tsx'), 'utf8'))
  const ciclo = semComentarios(fs.readFileSync(path.join(APP, '_hooks/use-inbox-stream.ts'), 'utf8'))
  ok('a inbox passa "Ver arquivadas" ao ciclo',
    ocorrencias(inbox, 'useInboxStream(contaAtiva, verArquivadas)') === 1, 'inbox-client')
  ok('  e o ciclo o leva ao pedido',
    ocorrencias(ciclo, 'listConversations(conta ?? null, { arquivadas })') === 1, 'use-inbox-stream')
  ok('  link para conversa fora da lista liga as arquivadas',
    /if \(!conversations\.some\(\(c\) => c\.id === id\)\) setVerArquivadas\(true\)/.test(inbox), 'inbox-client')

  fim()
})().catch((e) => { console.error('ERRO NO TESTE:', e); process.exit(1) })
