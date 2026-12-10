// Mutação dos blocos que garantem central-gestao e portal-horas na allowlist (workflow e script).
// Cada mutante vai para uma cópia em $TMPDIR, apontada pelas variáveis FCG_*; o arquivo real não muda.
//   node packages/api/scripts/testes/mutacao-fetch-central-gestao.mjs
// Equivalente, provado pela lógica e por isso fora: tirar o primeiro `grep -q '^SANDBOX_FETCH_ALLOWLIST_BY_APP='`
// não muda nada, porque sem a linha o `sed` não casa e o arquivo fica igual.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, '../../../..');
const TESTE = path.join(AQUI, 'fetch-central-gestao.test.mjs');
const ARQ = {
  wf: '.github/workflows/deploy-api.yml',
  sh: 'scripts/deploy-api.sh',
  compose: 'deploy/api.compose.yml',
  core: 'packages/api/remote/core.yml',
};
const ORIG = Object.fromEntries(Object.entries(ARQ).map(([k, rel]) => [k, fs.readFileSync(path.join(RAIZ, rel), 'utf8')]));
const envDe = (rel) => `FCG_${rel.replace(/\W/g, '_')}`;

const MUTANTES = [
  ['wf', 'workflow: confere só o host', ".*central-gestao:api\\.arara-tech\\.com' \"\\$ENV_FILE\"", ".*api\\.arara-tech\\.com' \"\\$ENV_FILE\""],
  ['sh', 'script: confere só o host', ".*central-gestao:api\\.arara-tech\\.com' \"${ENV_FILE}\"", ".*api\\.arara-tech\\.com' \"${ENV_FILE}\""],
  ['wf', 'workflow: troca a lista inteira', 'SANDBOX_FETCH_ALLOWLIST_BY_APP=central-gestao:api.arara-tech.com,\\\\1|', 'SANDBOX_FETCH_ALLOWLIST_BY_APP=central-gestao:api.arara-tech.com|'],
  ['sh', 'script: troca a lista inteira', 'SANDBOX_FETCH_ALLOWLIST_BY_APP=central-gestao:api.arara-tech.com,\\\\1|', 'SANDBOX_FETCH_ALLOWLIST_BY_APP=central-gestao:api.arara-tech.com|'],
  ['wf', 'workflow: acrescenta sempre', "&& ! grep -q '^SANDBOX_FETCH_ALLOWLIST_BY_APP=.*central-gestao", "&& grep -q '^SANDBOX_FETCH_ALLOWLIST_BY_APP=.*central-gestao"],
  ['sh', 'script: acrescenta sempre', "&& ! grep -q '^SANDBOX_FETCH_ALLOWLIST_BY_APP=.*central-gestao", "&& grep -q '^SANDBOX_FETCH_ALLOWLIST_BY_APP=.*central-gestao"],
  ['wf', 'workflow: padrão sem a Central', ",central-gestao:api.arara-tech.com'", "'"],
  ['sh', 'script: padrão sem a Central', ",central-gestao:api.arara-tech.com'", "'"],
  ['compose', 'compose: padrão sem a Central', ',central-gestao:api.arara-tech.com}', '}'],
  ['core', 'core: padrão sem a Central', ',central-gestao:api.arara-tech.com}', '}'],
  ['wf', 'workflow/horas: confere só o host', ".*portal-horas:api\\.arara-tech\\.com' \"\\$ENV_FILE\"", ".*api\\.arara-tech\\.com' \"\\$ENV_FILE\""],
  ['sh', 'script/horas: confere só o host', ".*portal-horas:api\\.arara-tech\\.com' \"${ENV_FILE}\"", ".*api\\.arara-tech\\.com' \"${ENV_FILE}\""],
  ['wf', 'workflow/horas: troca a lista inteira', 'SANDBOX_FETCH_ALLOWLIST_BY_APP=portal-horas:api.arara-tech.com,\\\\1|', 'SANDBOX_FETCH_ALLOWLIST_BY_APP=portal-horas:api.arara-tech.com|'],
  ['sh', 'script/horas: troca a lista inteira', 'SANDBOX_FETCH_ALLOWLIST_BY_APP=portal-horas:api.arara-tech.com,\\\\1|', 'SANDBOX_FETCH_ALLOWLIST_BY_APP=portal-horas:api.arara-tech.com|'],
  ['wf', 'workflow/horas: acrescenta sempre', "&& ! grep -q '^SANDBOX_FETCH_ALLOWLIST_BY_APP=.*portal-horas", "&& grep -q '^SANDBOX_FETCH_ALLOWLIST_BY_APP=.*portal-horas"],
  ['sh', 'script/horas: acrescenta sempre', "&& ! grep -q '^SANDBOX_FETCH_ALLOWLIST_BY_APP=.*portal-horas", "&& grep -q '^SANDBOX_FETCH_ALLOWLIST_BY_APP=.*portal-horas"],
  ['wf', 'workflow/horas: padrão sem o Horas', ",portal-horas:api.arara-tech.com,", ","],
  ['sh', 'script/horas: padrão sem o Horas', ",portal-horas:api.arara-tech.com,", ","],
];

const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'fcg-mut-'));
let mortos = 0; const vivos = []; const nao = [];
for (const [k, nome, de, para] of MUTANTES) {
  const n = ORIG[k].split(de).length - 1;
  if (n !== 1) { nao.push(`${nome} (${n}x)`); continue; }
  const alvo = path.join(tmp, k);
  fs.writeFileSync(alvo, ORIG[k].split(de).join(para));
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', TESTE], { env: { ...process.env, [envDe(ARQ[k])]: alvo }, encoding: 'utf8' });
  const falhas = [...r.stdout.matchAll(/^not ok \d+ - (.+)$/gm)].map((m) => m[1]).filter((x) => !x.endsWith('.mjs'));
  if (r.status !== 0 && falhas.length) { mortos++; console.log(`morto ${nome}  ← ${falhas[0]}`); }
  else { vivos.push(nome); console.log(`VIVO  ${nome}`); }
}
fs.rmSync(tmp, { recursive: true, force: true });
for (const [k, rel] of Object.entries(ARQ)) if (fs.readFileSync(path.join(RAIZ, rel), 'utf8') !== ORIG[k]) throw new Error('arquivo real mudou: ' + rel);
console.log(`\nmutantes ${MUTANTES.length} · mortos ${mortos} · vivos ${vivos.length} · não aplicados ${nao.length}${nao.length ? ': ' + nao.join(' | ') : ''}`);
process.exit(vivos.length || nao.length ? 1 : 0);
