// Mutação de models-nome-reservado-real.test.mjs. Rode numa CÓPIA (altera e restaura os arquivos), com o
// mesmo DATABASE_URL do teste: outro banco reprova na base, antes de mutar.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const L = 'src/lib/reserved-models.ts', B = 'src/lib/models.ts', R = 'src/modules/models/routes.ts';
const POST = "if (nomeDeModelReservado((request.body as { name?: unknown } | null | undefined)?.name)) {";
const PATCH = 'if (nomeDeModelReservado(decodeURIComponent(name))) {';
const EXIST = 'if (nomeDeModelReservado(existing.name)) {';
function roda() {
  const r = spawnSync('./node_modules/.bin/tsx', ['--test', '--test-reporter=tap', 'scripts/testes/models-nome-reservado-real.test.mjs'], { encoding: 'utf8' });
  const n = (k) => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1]);
  return { pass: n('pass'), fail: n('fail'), skip: n('skipped'), nome: (r.stdout.match(/^not ok \d+ - (.+)$/m) || [])[1], assercao: /ERR_ASSERTION/.test(r.stdout) };
}
const base = roda();
if (base.fail !== 0 || base.skip !== 0 || !(base.pass > 20)) throw new Error('base ruim: ' + JSON.stringify(base));
const M = [
  [L, "'_nucleo_'", "'_nucleo_senha'"], [L, "'_nucleo_'", "'_nucleo'+'x'"], [L, "'_nucleo_'", "'nucleo_'"], [L, "'_nucleo_'", "'_'"],
  [L, "typeof nome === 'string' &&", ''], [L, 'nome.startsWith(PREFIXO_RESERVADO) ||', ''],
  [L, 'nome.startsWith(PREFIXO_RESERVADO)', 'nome === PREFIXO_RESERVADO'], [L, 'nome.startsWith(PREFIXO_RESERVADO)', 'nome.toLowerCase().includes("nucleo")'],
  [L, '|| nome.includes(`-${PREFIXO_RESERVADO}`)', ''], [L, 'nome.includes(`-${PREFIXO_RESERVADO}`)', 'nome.includes(`portal-suporte-${PREFIXO_RESERVADO}`)'],
  [L, "typeof nome === 'string' &&", "typeof nome === 'string' ||"],
  [B, 'if (nomeDeModelReservado(def.name)) continue', ''], [B, 'if (nomeDeModelReservado(def.name)) continue', 'if (nomeDeModelReservado(def.name)) break'],
  [B, 'if (nomeDeModelReservado(def.name)) continue', 'if (def.name === "_nucleo_senha") continue'],
  [B, 'if (nomeDeModelReservado(def.name)) continue', 'if (!nomeDeModelReservado(def.name)) continue'],
  [R, POST, 'if (false) {'], [R, POST, POST.replace(')) {', ') && false) {')], [R, POST, POST.replace('?.name', '')],
  [R, POST, POST.replace('?.name', '?.name ?? "_nucleo_")').replace('")))', '"))')],
  [R, PATCH, 'if (false) {'], [R, PATCH, 'if (nomeDeModelReservado(name)) {'], [R, PATCH, 'if (name === "_nucleo_senha") {'],
  [R, EXIST, 'if (false) {'], [R, EXIST, 'if (nomeDeModelReservado(name)) {'], [R, EXIST, 'if (!nomeDeModelReservado(existing.name)) {'],
];
let mortos = 0;
for (const [arq, de, para] of M) {
  const orig = fs.readFileSync(arq, 'utf8');
  if (orig.split(de).length !== 2) throw new Error('âncora não é única: ' + arq + ' ' + de);
  let r;
  try { fs.writeFileSync(arq, orig.replace(de, () => para)); r = roda(); } finally { fs.writeFileSync(arq, orig); }
  if (fs.readFileSync(arq, 'utf8') !== orig) throw new Error('não restaurou ' + arq);
  const morto = r.fail > 0 && r.pass + r.fail === base.pass && r.assercao && !!r.nome;
  if (morto) mortos++;
  console.log(morto ? 'morto' : 'VIVO ', '|', para.slice(0, 60), '|', r.nome || JSON.stringify(r));
}
const fim = roda();
console.log(`base ${base.pass} · mutantes ${M.length} · mortos ${mortos} · base no fim: ${fim.fail === 0 && fim.pass === base.pass ? 'verde' : 'RUIM'}`);
process.exit(mortos === M.length && fim.fail === 0 && fim.pass === base.pass ? 0 : 1);
