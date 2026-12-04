// Mutação de segredos-e-revoke-real.test.mjs. Rode numa CÓPIA (altera e restaura os arquivos), com o
// mesmo DATABASE_URL do teste.
//   node scripts/testes/mutacao-segredos-e-revoke.mjs   (de packages/api)
// Cada mutante é uma lista de trocas [arquivo, de, para]; `de` tem de aparecer exatamente uma vez.
// Sem mutante, de propósito:
// - chave de app passar por podeAdministrarApp: as três rotas recusam chave antes ("Only user JWT"),
//   e o caso "chave-comum"/"chave-maquina" cobre a entrada;
// - o catch de podeAdministrarApp: a leitura da membership já acontece em requireActor na mesma
//   requisição; não há como fazer só esta falhar pela API real. Falha de leitura = não administra.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const A = 'src/lib/auth.ts', SE = 'src/modules/app-secrets/routes.ts', K = 'src/modules/apps/routes.ts';
function roda() {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-isolation=none', '--test-timeout=300000', '--test-reporter=tap', 'scripts/testes/segredos-e-revoke-real.test.mjs'], { encoding: 'utf8', timeout: 1_800_000, killSignal: 'SIGKILL' });
  const n = (k) => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1]);
  return { pass: n('pass'), fail: n('fail'), skip: n('skipped'), canc: n('cancelled'), nome: (r.stdout.match(/^\s*not ok \d+ - (.+)$/m) || [])[1] };
}
const aplica = (s, de, para) => (s.split(de).length === 2 ? s.replace(de, () => para) : null);
const GUARDA = '    if (!(await podeAdministrarApp(actor, found, app.prisma))) {\n      return forbidden(reply, RECUSA_ADMINISTRAR_APP)\n    }\n\n';
const REVOGA = '    if (body.data.revokeOthers) {\n      await app.prisma.apiKey.updateMany({\n        where: { appId: found.id, revokedAt: null },\n        data: { revokedAt: new Date() },\n      })\n    }\n';
const GUARDA_KEYS = '    if (body.data.revokeOthers && !(await podeAdministrarApp(actor, found, app.prisma))) {\n      return forbidden(reply, RECUSA_ADMINISTRAR_APP)\n    }\n';
const M = [
  ['POST /secrets sem a regra', [[SE, GUARDA + '    let encrypted', '    let encrypted']]],
  ['DELETE /secrets sem a regra', [[SE, GUARDA + '    const existing', '    const existing']]],
  ['revokeOthers sem a regra', [[K, GUARDA_KEYS, '']]],
  ['revokeOthers confere depois de revogar', [[K, GUARDA_KEYS, ''], [K, REVOGA, REVOGA + GUARDA_KEYS]]],
  ['admin global fora da regra', [[A, "  if (actor.roles.includes('admin')) return true\n  try {", '  try {']]],
  ['master global conta como admin', [[A, "  if (actor.roles.includes('admin')) return true\n  try {", "  if (actor.roles.includes('admin') || actor.roles.includes('master')) return true\n  try {"]]],
  ['dono fora da regra', [[A, '  if (actor.user.id === app.ownerId) return true\n\n  const membership', '\n  const membership']]],
  ['membership pelo papel cru (owner fora)', [[A, "return Boolean(membership && hasRole([membership.role], 'admin'))", "return Boolean(membership && membership.role === 'admin')"]]],
  ['qualquer membership administra', [[A, "return Boolean(membership && hasRole([membership.role], 'admin'))", 'return Boolean(membership)']]],
  ['secrets volta a canAccessApp', [[SE, GUARDA + '    let encrypted', '    if (!canAccessApp(actor, found)) {\n      return forbidden(reply, RECUSA_ADMINISTRAR_APP)\n    }\n\n    let encrypted']]],
];

const base = roda();
if (base.fail !== 0 || base.skip !== 0 || base.canc !== 0 || !(base.pass >= 44)) throw new Error('base ruim: ' + JSON.stringify(base));
let mortos = 0;
const ruins = [];
for (const [nome, trocas] of M) {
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
  if (r.fail > 0 && r.pass > 0 && r.nome) { mortos += 1; console.log('morto |', nome, '|', r.nome); }
  else ruins.push('VIVO: ' + nome + ' ' + JSON.stringify(r));
}
const fim = roda();
console.log(`base ${base.pass} · mutantes ${M.length} · mortos ${mortos} · base no fim: ${fim.fail === 0 && fim.pass === base.pass ? 'verde' : 'RUIM'}`);
for (const x of ruins) console.log(x);
process.exit(ruins.length || fim.fail ? 1 : 0);
