// A API é publicada só no loopback do servidor; o acesso externo segue pelo nginx.
//
// O QUE ESTE TESTE PROVA: em todo lugar que sobe o contêiner da API (workflow de deploy,
// script de deploy, compose de produção e compose remoto), a porta é publicada como
// `127.0.0.1:…:4100`, e o health continua chamando 127.0.0.1. Lê os arquivos sem os
// comentários (`#`), para o texto explicativo não contar.
//
//   node --test scripts/testes/api-so-no-loopback.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const ler = (rel) =>
  fs.readFileSync(path.join(RAIZ, rel), 'utf8')
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n')

const ARQUIVOS = {
  '.github/workflows/deploy-api.yml': 'docker run',
  'scripts/deploy-api.sh': 'docker run',
  'deploy/api.compose.yml': 'compose',
  'packages/api/remote/core.yml': 'compose',
}

for (const [rel, tipo] of Object.entries(ARQUIVOS)) {
  test(`loopback: ${rel}`, () => {
    const t = ler(rel)
    const publicacoes = tipo === 'docker run'
      ? [...t.matchAll(/(?:^|\s)-p\s+(\S+)/g)].map((m) => m[1])
      : [...t.matchAll(/^\s*-\s*"([^"]*:4100)"\s*$/gm)].map((m) => m[1])
    assert.ok(publicacoes.length >= 1, `loopback: ${rel} publica a porta da API`)
    const abertas = publicacoes.filter((p) => !p.startsWith('127.0.0.1:'))
    assert.deepEqual(abertas, [], `loopback: ${rel} só publica em 127.0.0.1`)
  })
}

test('loopback: o health do deploy continua em 127.0.0.1:4100', () => {
  const t = ler('.github/workflows/deploy-api.yml')
  assert.ok((t.match(/curl -sf http:\/\/127\.0\.0\.1:4100\/health/g) || []).length >= 2, 'loopback: health no loopback')
  assert.ok(t.includes('--network arara_net'), 'loopback: os fronts seguem pela rede do Docker')
})
