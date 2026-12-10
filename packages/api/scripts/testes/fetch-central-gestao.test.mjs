// A Central de Gestão lê o resumo de Suporte, CRM e Horas pela própria API
// (ctx.fetch para api.arara-tech.com). O deploy tem de garantir a entrada
// `central-gestao:api.arara-tech.com` no SANDBOX_FETCH_ALLOWLIST_BY_APP do servidor,
// sem apagar as outras. Roda o trecho REAL do workflow e do script num Linux
// (contêiner descartável, sem rede) com um prd.env de teste.
//   node --test packages/api/scripts/testes/fetch-central-gestao.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, '../../../..');
const ler = (rel) => fs.readFileSync(process.env[`FCG_${rel.replace(/\W/g, '_')}`] || path.join(RAIZ, rel), 'utf8');
const IMAGEM = process.env.FCG_IMAGEM || 'postgres:16-alpine';
// Cada bloco garante uma entrada. O do Horas veio com o custo na Central (a rota de custo
// confere a pessoa no /me da Central).
const BLOCOS = [
  {
    entrada: 'central-gestao:api.arara-tech.com',
    marca: '# Central de Gestão: o resumo lê Suporte, CRM e Horas pela própria API.',
    antigo: 'JWT_SECRET=x\nSANDBOX_FETCH_ALLOWLIST_BY_APP=portal-suporte:www.avisaapi.com.br,portal-suporte:api.arara-tech.com,portal-horas:api.arara-tech.com\nOUTRA=1\n',
  },
  {
    entrada: 'portal-horas:api.arara-tech.com',
    marca: '# Gestão de Horas: o custo da Central confere a pessoa no /me da Central pela própria API.',
    antigo: 'JWT_SECRET=x\nSANDBOX_FETCH_ALLOWLIST_BY_APP=portal-suporte:www.avisaapi.com.br,portal-suporte:api.arara-tech.com,central-gestao:api.arara-tech.com\nOUTRA=1\n',
  },
];

// Recorta o bloco "if ... fi" que segue a marca.
function bloco(texto, rotulo, MARCA) {
  const i = texto.indexOf(MARCA);
  assert.ok(i >= 0, `${rotulo}: marca do bloco`);
  assert.equal(texto.indexOf(MARCA, i + 1), -1, `${rotulo}: marca única`);
  const resto = texto.slice(i);
  const fim = resto.search(/\n\s*fi\n/);
  assert.ok(fim > 0, `${rotulo}: fim do bloco`);
  return resto.slice(0, fim + resto.slice(fim).indexOf('fi') + 2);
}
// No workflow o bloco está num heredoc sem aspas: \$ vira $ e \\ vira \.
const doWorkflow = (marca) => bloco(ler('.github/workflows/deploy-api.yml'), 'workflow', marca).replace(/\\\$/g, '$').replace(/\\\\/g, '\\');
const doScript = (marca) => bloco(ler('scripts/deploy-api.sh'), 'script', marca);

function rodar(trecho, conteudo) {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'fcg-'));
  fs.writeFileSync(path.join(dir, 'prd.env'), conteudo);
  fs.writeFileSync(path.join(dir, 'passo.sh'), 'set -eu\nENV_FILE=/w/prd.env\n' + trecho + '\n');
  execFileSync('docker', ['run', '--rm', '--network', 'none', '-v', `${dir}:/w`, '--entrypoint', 'sh', IMAGEM, '/w/passo.sh'], { stdio: 'pipe' });
  const saida = fs.readFileSync(path.join(dir, 'prd.env'), 'utf8');
  fs.rmSync(dir, { recursive: true, force: true });
  return saida;
}
const lista = (env) => (env.match(/^SANDBOX_FETCH_ALLOWLIST_BY_APP=(.*)$/m) || [])[1]?.split(',') || null;

for (const { entrada: ENTRADA, marca, antigo: ANTIGO } of BLOCOS)
for (const [rotulo, pegarDe] of [['workflow', doWorkflow], ['script', doScript]]) {
  const pegar = () => pegarDe(marca);
  test(`${rotulo} [${ENTRADA}]: env sem a entrada ganha a entrada e mantém as outras`, () => {
    const depois = rodar(pegar(), ANTIGO);
    const l = lista(depois);
    assert.ok(l.includes(ENTRADA), 'entrada nova');
    for (const e of lista(ANTIGO)) assert.ok(l.includes(e), `manteve ${e}`);
    assert.equal(l.length, lista(ANTIGO).length + 1, 'só uma entrada a mais');
    assert.match(depois, /^JWT_SECRET=x$/m);
    assert.match(depois, /^OUTRA=1$/m);
  });

  test(`${rotulo} [${ENTRADA}]: rodar de novo não duplica`, () => {
    const uma = rodar(pegar(), ANTIGO);
    const duas = rodar(pegar(), uma);
    assert.equal(duas, uma);
  });

  test(`${rotulo} [${ENTRADA}]: outro app com api.arara-tech.com não conta como esta entrada`, () => {
    const l = lista(rodar(pegar(), ANTIGO));
    assert.equal(l.filter((e) => e === ENTRADA).length, 1);
  });

  test(`${rotulo} [${ENTRADA}]: sem a linha da allowlist, não cria (o ensure_env cuida do padrão)`, () => {
    assert.equal(rodar(pegar(), 'JWT_SECRET=x\n'), 'JWT_SECRET=x\n');
  });
}

test('padrões: os quatro lugares trazem a Central e o Horas', () => {
  for (const rel of ['.github/workflows/deploy-api.yml', 'scripts/deploy-api.sh', 'deploy/api.compose.yml', 'packages/api/remote/core.yml']) {
    const t = ler(rel);
    const m = t.match(/DEFAULT_FETCH_BY_APP='([^']*)'/) || t.match(/SANDBOX_FETCH_ALLOWLIST_BY_APP: \$\{SANDBOX_FETCH_ALLOWLIST_BY_APP:-([^}]*)\}/);
    assert.ok(m, `${rel}: padrão achado`);
    for (const { entrada } of BLOCOS) assert.ok(m[1].split(',').includes(entrada), `${rel}: padrão com ${entrada}`);
  }
});
