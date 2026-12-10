// O fetch dos handlers (`ctx.fetch` → src/lib/sandbox-fetch.ts) só conecta em endereço público.
//
// O QUE SE PROVA:
//   - a lista de faixas (`enderecoPublico`): cada faixa interna, reservada ou de metadados é
//     recusada, inclusive o IPv4 embutido em `::ffff:` nas duas grafias; endereços públicos passam;
//   - o nome é resolvido, TODOS os endereços conferidos, e a conexão vai para o endereço conferido
//     (lookup próprio no `net.connect`, nas duas formas: `all: true` e a única);
//   - IP escrito na URL (inclusive `[::1]` com colchete e `2130706433`) é conferido antes;
//   - só a porta padrão; na própria API, só caminho `/v1/r/` depois de normalizado;
//   - redirecionamento não é seguido;
//   - o `sandboxFetch` EXPORTADO (o que os handlers recebem) recusa loopback de verdade.
//   Toda recusa é conferida também pelo lado do servidor de teste: zero conexões.
//
//   node --import tsx --test scripts/testes/fetch-so-endereco-publico.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'

const M = await import('../../src/lib/sandbox-fetch.ts')

const fabrica = () => {
  if (typeof M.criarSandboxFetch !== 'function') assert.fail('fábrica criarSandboxFetch ausente')
  return M.criarSandboxFetch
}
const classificador = () => {
  if (typeof M.enderecoPublico !== 'function') assert.fail('enderecoPublico ausente')
  return M.enderecoPublico
}

async function comServidor(fn) {
  const vistos = { conexoes: 0, caminhos: [] }
  const srv = http.createServer((req, res) => {
    vistos.caminhos.push(req.url)
    if (req.url === '/redireciona') {
      res.writeHead(302, { location: 'http://10.0.0.1/interno' })
      return res.end()
    }
    res.end('ok')
  })
  srv.on('connection', () => { vistos.conexoes++ })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  try {
    return await fn(srv.address().port, vistos)
  } finally {
    srv.closeAllConnections?.()
    await new Promise((r) => srv.close(r))
  }
}

async function comLista(global, fn) {
  const antes = { g: process.env.SANDBOX_FETCH_ALLOWLIST, a: process.env.SANDBOX_FETCH_ALLOWLIST_BY_APP, h: process.env.PUBLIC_API_HOST }
  process.env.SANDBOX_FETCH_ALLOWLIST = global
  delete process.env.SANDBOX_FETCH_ALLOWLIST_BY_APP
  process.env.PUBLIC_API_HOST = 'api.teste'
  try {
    return await fn()
  } finally {
    for (const [k, v] of [['SANDBOX_FETCH_ALLOWLIST', antes.g], ['SANDBOX_FETCH_ALLOWLIST_BY_APP', antes.a], ['PUBLIC_API_HOST', antes.h]]) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

const resolveComo = (lista) => {
  const r = async () => { r.chamadas++; return lista }
  r.chamadas = 0
  return r
}
const v4 = (address) => ({ address, family: 4 })
const v6 = (address) => ({ address, family: 6 })
const NAO_PUBLICO = /fetch: destination address is not public/

test('faixas: cada endereço interno, reservado ou de metadados é recusado', () => {
  const ehPublico = classificador()
  const recusados = [
    '0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255',
    '192.0.0.8', '192.0.2.1', '192.168.1.1', '198.18.0.1', '198.51.100.1', '203.0.113.1', '224.0.0.1', '255.255.255.255',
    '::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '64:ff9b::a00:1', '64:ff9b:1::1', '100::1',
    '2001::1', '2001:db8::1', '2002:a00:1::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '::ffff:a00:1', '::ffff:a9fe:a9fe',
  ]
  const passaram = recusados.filter((ip) => ehPublico(ip))
  assert.deepEqual(passaram, [], 'faixas: nenhum destes pode ser público')
  assert.equal(ehPublico('localhost'), false, 'faixas: texto que não é IP não é público')
})

test('faixas: contraste, endereços públicos passam', () => {
  const ehPublico = classificador()
  const publicos = ['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '::ffff:8.8.8.8']
  assert.deepEqual(publicos.filter((ip) => !ehPublico(ip)), [], 'faixas: estes são públicos')
})

for (const [nome, lista] of [
  ['nome que resolve para 10.x', [v4('10.0.0.5')]],
  ['nome que resolve para 127.x', [v4('127.0.0.1')]],
  ['nome que resolve para o endereço de metadados', [v4('169.254.169.254')]],
  ['nome que resolve para ::ffff:10.0.0.1', [v6('::ffff:10.0.0.1')]],
  ['nome que resolve para ::ffff:a00:1 (hex)', [v6('::ffff:a00:1')]],
  ['nome que resolve para NAT64 64:ff9b::a00:1', [v6('64:ff9b::a00:1')]],
]) {
  test(`resolve e recusa: ${nome}`, async () => {
    const criar = fabrica()
    const ehPublico = classificador()
    await comServidor(async (porta, vistos) => {
      const f = criar({ resolvedor: resolveComo(lista), ehPublico, portaAceita: () => true })
      await comLista('nome.teste', () =>
        assert.rejects(f(`http://nome.teste:${porta}/`), NAO_PUBLICO, `resolve e recusa: ${nome}`))
      assert.equal(vistos.conexoes, 0, `resolve e recusa: nenhuma conexão (${nome})`)
    })
  })
}

test('resolve e recusa: basta UM endereço não público na lista', async () => {
  const criar = fabrica()
  await comServidor(async (porta, vistos) => {
    // 127.0.0.1 faz o papel de "público" aqui; o segundo endereço é interno.
    const ehPublico = (ip) => ip === '127.0.0.1'
    const f = criar({ resolvedor: resolveComo([v4('127.0.0.1'), v4('10.0.0.1')]), ehPublico, portaAceita: () => true })
    await comLista('nome.teste', () =>
      assert.rejects(f(`http://nome.teste:${porta}/`), NAO_PUBLICO, 'qualquer endereço: recusa'))
    assert.equal(vistos.conexoes, 0, 'qualquer endereço: nenhuma conexão')
  })
})

test('contraste: nome com endereço aceito chega ao servidor, no endereço do lookup', async () => {
  const criar = fabrica()
  await comServidor(async (porta, vistos) => {
    const f = criar({ resolvedor: resolveComo([v4('127.0.0.1')]), ehPublico: (ip) => ip === '127.0.0.1', portaAceita: () => true })
    const r = await comLista('nome.teste', () => f(`http://nome.teste:${porta}/ola`))
    assert.equal(r.status, 200, 'contraste: 200')
    assert.equal(r.body, 'ok', 'contraste: corpo')
    assert.deepEqual(vistos.caminhos, ['/ola'], 'contraste: o servidor recebeu a chamada')
  })
})

for (const autoSelectFamily of [true, false]) {
  test(`lookup no net.connect real (autoSelectFamily ${autoSelectFamily})`, async () => {
    fabrica()
    await comServidor(async (porta, vistos) => {
      const conecta = (lookup) => new Promise((resolve) => {
        const s = net.connect({ host: 'nome.teste', port: porta, lookup, autoSelectFamily })
        s.once('connect', () => { resolve({ ok: true, endereco: s.remoteAddress }); s.destroy() })
        s.once('error', (e) => resolve({ ok: false, erro: e }))
      })
      const aceita = M.criarLookupConferido(resolveComo([v4('127.0.0.1')]), (ip) => ip === '127.0.0.1')
      const a = await conecta(aceita)
      assert.equal(a.ok, true, `lookup (${autoSelectFamily}): conecta no endereço conferido`)
      assert.equal(a.endereco, '127.0.0.1', `lookup (${autoSelectFamily}): endereço do lookup`)
      const antes = vistos.conexoes
      const recusa = M.criarLookupConferido(resolveComo([v4('127.0.0.1')]), () => false)
      const b = await conecta(recusa)
      assert.equal(b.ok, false, `lookup (${autoSelectFamily}): recusa`)
      assert.match(String(b.erro?.message), NAO_PUBLICO, `lookup (${autoSelectFamily}): motivo da recusa`)
      assert.equal(vistos.conexoes, antes, `lookup (${autoSelectFamily}): recusa sem conexão`)
    })
  })
}

for (const [nome, url, lista] of [
  ['[::1] com colchete', 'http://[::1]/', '[::1]'],
  ['[::ffff:7f00:1] com colchete', 'http://[::ffff:127.0.0.1]/', '[::ffff:7f00:1]'],
  ['2130706433 (127.0.0.1 em decimal)', 'http://2130706433/', '127.0.0.1'],
  ['169.254.169.254', 'http://169.254.169.254/latest/meta-data/', '169.254.169.254'],
]) {
  test(`IP na URL é conferido: ${nome}`, async () => {
    const criar = fabrica()
    const resolvedor = resolveComo([v4('8.8.8.8')])
    const f = criar({ resolvedor, ehPublico: classificador() })
    await comLista(lista, () => assert.rejects(f(url), NAO_PUBLICO, `IP na URL: ${nome}`))
    assert.equal(resolvedor.chamadas, 0, `IP na URL: nem chega ao DNS (${nome})`)
  })
}

test('exportado: o sandboxFetch dos handlers recusa loopback de verdade', async () => {
  await comLista('localhost,127.0.0.1,[::1]', async () => {
    await assert.rejects(M.sandboxFetch('http://localhost/'), NAO_PUBLICO, 'exportado: localhost')
    await assert.rejects(M.sandboxFetch('http://127.0.0.1/'), NAO_PUBLICO, 'exportado: 127.0.0.1')
    await assert.rejects(M.sandboxFetch('http://[::1]/'), NAO_PUBLICO, 'exportado: [::1]')
  })
})

test('porta: só a padrão do protocolo', async () => {
  const criar = fabrica()
  const resolvedor = resolveComo([v4('127.0.0.1')])
  const f = criar({ resolvedor, ehPublico: (ip) => ip === '127.0.0.1' })
  await comLista('nome.teste', async () => {
    await assert.rejects(f('https://nome.teste:8443/'), /only the default port/, 'porta: 8443 recusada')
    await assert.rejects(f('http://nome.teste:22/'), /only the default port/, 'porta: 22 recusada')
    assert.equal(resolvedor.chamadas, 0, 'porta: recusa antes do DNS')
    // :443 explícito vira porta padrão no URL: passa da conferência e tenta conectar.
    const e = await f('https://nome.teste:443/').then(() => null, (x) => x)
    assert.ok(e && !/only the default port/.test(e.message), 'porta: 443 explícito aceito')
    assert.equal(resolvedor.chamadas, 1, 'porta: 443 explícito chega ao DNS')
  })
  await comLista('nome.teste', () =>
    assert.rejects(M.sandboxFetch('https://nome.teste:8443/'), /only the default port/, 'porta: exportado recusa 8443'))
})

test('própria API: só /v1/r/, conferido depois de normalizar', async () => {
  const criar = fabrica()
  await comServidor(async (porta, vistos) => {
    const f = criar({ resolvedor: resolveComo([v4('127.0.0.1')]), ehPublico: (ip) => ip === '127.0.0.1', portaAceita: () => true })
    await comLista('api.teste', async () => {
      for (const c of ['/v1/r/../users', '/v1/r/%2e%2e/users', '/V1/r/x', '/v1/users/1/password', '/v1/rx']) {
        await assert.rejects(f(`http://api.teste:${porta}${c}`), /only \/v1\/r\/ paths/, `própria API: ${c} recusado`)
      }
      assert.equal(vistos.conexoes, 0, 'própria API: recusas sem conexão')
      const r = await f(`http://api.teste:${porta}/v1/r/x/resumo?mes=2026-12`)
      assert.equal(r.status, 200, 'própria API: /v1/r/x/resumo aceito')
      assert.deepEqual(vistos.caminhos, ['/v1/r/x/resumo?mes=2026-12'], 'própria API: caminho que chegou')
    })
  })
})

test('redirecionamento não é seguido', async () => {
  const criar = fabrica()
  await comServidor(async (porta, vistos) => {
    const resolvedor = resolveComo([v4('127.0.0.1')])
    const f = criar({ resolvedor, ehPublico: (ip) => ip === '127.0.0.1', portaAceita: () => true })
    const r = await comLista('nome.teste', () => f(`http://nome.teste:${porta}/redireciona`))
    assert.equal(r.status, 302, 'redirecionamento: volta o 302')
    assert.equal(r.headers.location, 'http://10.0.0.1/interno', 'redirecionamento: location intacto')
    assert.deepEqual(vistos.caminhos, ['/redireciona'], 'redirecionamento: uma chamada só')
  })
})
