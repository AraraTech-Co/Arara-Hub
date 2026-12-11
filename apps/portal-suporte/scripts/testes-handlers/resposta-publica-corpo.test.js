// Resposta do cliente pelo link — POST /tickets/public/reply: o que entra do corpo.
//
// A rota é alcançável por qualquer pessoa com o token público do portal. A prova
// de posse (número + código) continua a mesma; este teste cuida do TEXTO:
//
//   - `mensagem` (ou `message`) tem de ser string: objeto, número, lista → 400,
//     sem gravar mensagem e sem mexer no chamado;
//   - caracteres de controle (\u0000–\u001F e \u007F) saem, menos \n, \r e \t;
//     a mensagem grava sem eles;
//   - surrogate solto (metade de um par UTF-16) vira U+FFFD: o jsonb do
//     Postgres o recusa como recusa o \u0000; par completo (emoji) fica igual;
//   - o que sobra é aparado; vazio → 400 sem gravar;
//   - acima de 4000 caracteres, contados DEPOIS da limpeza → 400 sem gravar (antes
//     cortava em silêncio); 4000 exatos gravam inteiros.
//
// Cada recusa tem o contraste: a mesma credencial com um texto bom grava.
//
// Roda com: node resposta-publica-corpo.test.js
// RESPOSTA_ALVO aponta para uma cópia mutada do routes.generated.ts.
const fs = require('fs')
const vm = require('vm')
const { reply, ok, fim, ARQ } = require('./_carregar.js')

const MARCA = '415 tickets POST /tickets/public/reply'
const ALVO = process.env.RESPOSTA_ALVO || ARQ

function carregar() {
  const s = fs.readFileSync(ALVO, 'utf8')
  const at = s.indexOf(MARCA)
  if (at < 0) throw new Error('rota ausente: ' + MARCA)
  const re = /compileController\(\s*"((?:[^"\\]|\\.)*)"\s*\)/g
  re.lastIndex = at
  const codigo = JSON.parse('"' + re.exec(s)[1] + '"')
  const c = {
    console, Date, JSON, String, Number, Object, Array, Math, Promise, parseInt, parseFloat, isNaN, isFinite,
    RegExp, Buffer, Error, TypeError, setTimeout, clearTimeout, encodeURIComponent, module: { exports: {} },
  }
  c.exports = c.module.exports; c.globalThis = c
  vm.createContext(c); vm.runInContext(codigo, c)
  return c.module.exports.handler
}
const handler = carregar()

async function responder(corpoExtra) {
  const chamado = {
    id: 't1', ticket_number: 'TCK000100', status: 'em_atendimento', quadro: 'suporte',
    acomp_codigo: 'ABC234', acomp_expira_em: '2099-01-01T00:00:00Z', contact_name: 'Cliente', created_at: '2026-10-01T10:00:00Z',
  }
  const criadas = []
  const atualizacoes = []
  const models = {
    Ticket: {
      findMany: async (f) => [chamado].filter((x) => Object.entries(f || {}).every(([k, v]) => String(x[k] ?? '') === String(v))).map((x) => ({ ...x })),
      findById: async (id) => (id === chamado.id ? { ...chamado } : null),
      update: async (id, p) => { atualizacoes.push(p); Object.assign(chamado, p); return { ...chamado } },
    },
    TicketMessage: { create: async (d) => { criadas.push(d); return { id: 'm' + criadas.length, ...d } } },
  }
  const body = { numero: 'TCK000100', codigo: 'ABC234', ...corpoExtra }
  let r
  try {
    r = await handler({ method: 'POST', params: {}, query: {}, headers: {}, body, models, user: { type: 'webhook' }, reply: reply() })
  } catch (e) { r = { status: 500, body: { error: 'exceção: ' + e.message } } }
  return { status: r.status, corpo: r.body, criadas, atualizacoes }
}

const naoGravou = (r) => r.status === 400 && r.criadas.length === 0 && r.atualizacoes.length === 0

;(async () => {
  let r = await responder({ mensagem: 'Olá, segue o print.' })
  ok('contraste: texto comum grava com 201', r.status === 201 && r.criadas.length === 1 && r.criadas[0].message === 'Olá, segue o print.', r)

  r = await responder({ message: 'pelo nome antigo' })
  ok('contraste: o campo `message` continua aceito', r.status === 201 && r.criadas.length === 1 && r.criadas[0].message === 'pelo nome antigo', r)

  for (const [nome, valor] of [['objeto', { a: 1 }], ['número', 12345], ['lista', ['oi']], ['booleano', true]]) {
    r = await responder({ mensagem: valor })
    ok(`mensagem como ${nome}: 400 sem gravar nada`, naoGravou(r), { status: r.status, criadas: r.criadas, upd: r.atualizacoes })
  }
  r = await responder({ message: { a: 1 } })
  ok('`message` como objeto: 400 sem gravar nada', naoGravou(r), { status: r.status, criadas: r.criadas })

  r = await responder({ mensagem: 'a\u0000b' })
  ok('\\u0000 sai e a mensagem grava sem ele', r.status === 201 && r.criadas.length === 1 && r.criadas[0].message === 'ab', r.criadas)

  r = await responder({ mensagem: 'x\u0001\u0008\u000B\u000C\u001B\u001F\u007Fy' })
  ok('os demais caracteres de controle e o \\u007F saem', r.status === 201 && r.criadas[0] && r.criadas[0].message === 'xy', r.criadas)

  r = await responder({ mensagem: 'linha1\r\nlinha2\tcoluna' })
  ok('\\n, \\r e \\t ficam', r.status === 201 && r.criadas[0] && r.criadas[0].message === 'linha1\r\nlinha2\tcoluna', r.criadas)

  r = await responder({ mensagem: 'a\ud800b' })
  ok('surrogate alto solto vira U+FFFD e grava', r.status === 201 && r.criadas[0] && r.criadas[0].message === 'a�b', r.criadas)

  r = await responder({ mensagem: 'fim\udc00' })
  ok('surrogate baixo solto vira U+FFFD e grava', r.status === 201 && r.criadas[0] && r.criadas[0].message === 'fim�', r.criadas)

  r = await responder({ mensagem: 'olá 😀 ok' })
  ok('contraste: emoji (par completo) grava igual', r.status === 201 && r.criadas[0] && r.criadas[0].message === 'olá 😀 ok', r.criadas)

  r = await responder({ mensagem: '\u0000\u0007  \u001F \n ' })
  ok('só controle e espaço: 400 sem gravar', naoGravou(r), { status: r.status, criadas: r.criadas })

  r = await responder({ mensagem: 'x'.repeat(4000) })
  ok('4000 caracteres gravam inteiros', r.status === 201 && r.criadas[0] && r.criadas[0].message.length === 4000, { status: r.status, n: r.criadas[0] && r.criadas[0].message.length })

  r = await responder({ mensagem: 'x'.repeat(4001) })
  ok('4001 caracteres: 400 sem gravar', naoGravou(r), { status: r.status, criadas: r.criadas.length, upd: r.atualizacoes.length })
  ok('4001 caracteres: o aviso diz o limite', r.status === 400 && /4000/.test(String(r.corpo && r.corpo.error)), r.corpo)

  r = await responder({ mensagem: 'x'.repeat(4000) + '\u0000\u0000' })
  ok('o limite conta depois da limpeza: 4000 + controle grava 4000', r.status === 201 && r.criadas[0] && r.criadas[0].message.length === 4000, { status: r.status })

  r = await responder({ mensagem: 'oi', codigo: 'ZZZ999' })
  ok('contraste da prova: código errado continua 400 e não grava mensagem', r.status === 400 && r.criadas.length === 0, r)

  fim()
})()
