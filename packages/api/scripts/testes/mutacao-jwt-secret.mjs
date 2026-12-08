// Mutação de jwt-secret.test.mjs. Rode numa CÓPIA (altera e restaura os arquivos).
//   node scripts/testes/mutacao-jwt-secret.mjs   (de packages/api)
// Cada mutante é uma lista de trocas [arquivo, de, para]; `de` tem de aparecer exatamente uma vez,
// e o mutante só conta como morto se reprovar o caso esperado.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const S = 'src/lib/jwt-secret.ts';
const C = 'src/lib/crypto.ts';
const SV = 'src/server.ts';
function roda() {
  const env = { ...process.env };
  delete env.JWT_SECRET;
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-reporter=tap', 'scripts/testes/jwt-secret.test.mjs'], { encoding: 'utf8', env, timeout: 300_000, killSignal: 'SIGKILL' });
  const n = (k) => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1]);
  const falhos = [...r.stdout.matchAll(/^\s*not ok \d+ - (.+)$/gm)].map((m) => m[1]);
  return { pass: n('pass'), fail: n('fail'), skip: n('skipped'), canc: n('cancelled'), falhos };
}
const TOTAL = 8;
const M = [
  ['aceita curto', [[S, '  if (v.length < JWT_SECRET_MIN_CHARS) {', '  if (false) {']], 'regra: recusa'],
  ['aceita change-me', [[S, "minusculo.startsWith('change-me') || ", '']], 'regra: recusa'],
  ['aceita replace-with', [[S, " || minusculo.startsWith('replace-with')", '']], 'regra: cada recusa diz o motivo certo'],
  ['só espaço conta como valor', [[S, "raw.trim() === ''", "raw === ''"]], 'regra: cada recusa diz o motivo certo'],
  ['mensagem traz o valor', [[S, '(tem ${v.length})', '(tem ${v})']], 'regra: a mensagem nunca traz o valor'],
  ['jwtSecret não confere', [[S, '  if (motivo) throw new Error(motivo)\n', '']], 'crypto: sem JWT_SECRET'],
  ['crypto volta ao valor padrão', [[C, 'const JWT_SECRET = jwtSecret\n', "const JWT_SECRET = () => new TextEncoder().encode(process.env.JWT_SECRET ?? 'dev-secret')\n"]], 'crypto: sem JWT_SECRET'],
  ['boot sem a conferência', [[SV, '    assertJwtSecretConfigured()\n', '']], 'boot: sem segredo'],
  ['conferência depois dos plugins', [[SV, '    assertJwtSecretConfigured()\n', ''], [SV, '  await app.listen({ port, host })', '  assertJwtSecretConfigured()\n  await app.listen({ port, host })']], 'boot: sem segredo'],
];

const aplica = (s, de, para) => (s.split(de).length === 2 ? s.replace(de, () => para) : null);
const base = roda();
if (base.fail !== 0 || base.skip !== 0 || base.canc !== 0 || base.pass !== TOTAL) throw new Error('base ruim: ' + JSON.stringify(base));
let mortos = 0;
const ruins = [];
for (const [nome, trocas, esperado] of M) {
  const originais = new Map();
  let aplicou = true;
  for (const [arq, de, para] of trocas) {
    if (!originais.has(arq)) originais.set(arq, fs.readFileSync(arq, 'utf8'));
    const novo = aplica(fs.readFileSync(arq, 'utf8'), de, para);
    if (novo === null) { aplicou = false; ruins.push(`NÃO APLICOU (${nome}): ${de.slice(0, 70)}`); break; }
    fs.writeFileSync(arq, novo);
  }
  let r;
  try {
    if (aplicou) r = roda();
  } finally {
    for (const [arq, s] of originais) fs.writeFileSync(arq, s);
  }
  if (!aplicou) continue;
  if (r.pass + r.fail === TOTAL && r.falhos.some((f) => f.startsWith(esperado))) { mortos += 1; console.log('morto |', nome, '|', r.fail, 'falhas | ex.:', r.falhos[0]); }
  else ruins.push('VIVO ou fora do caso esperado: ' + nome + ' ' + JSON.stringify(r));
}
const fim = roda();
console.log(`base ${base.pass} · mutantes ${M.length} · mortos ${mortos} · base no fim: ${fim.fail === 0 && fim.pass === base.pass ? 'verde' : 'RUIM'}`);
for (const x of ruins) console.log(x);
process.exit(ruins.length || fim.fail ? 1 : 0);
