// Mutação de cadastro-nasce-user-real.test.mjs. Rode numa CÓPIA (altera e restaura os arquivos),
// com o mesmo DATABASE_URL do teste.
//   node scripts/testes/mutacao-cadastro-nasce-user.mjs   (de packages/api)
// Cada mutante é uma lista de trocas [arquivo, de, para]; `de` tem de aparecer exatamente uma vez.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const AR = 'src/modules/auth/routes.ts';
function roda() {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-isolation=none', '--test-timeout=300000', '--test-reporter=tap', 'scripts/testes/cadastro-nasce-user-real.test.mjs'], { encoding: 'utf8', timeout: 1_800_000, killSignal: 'SIGKILL' });
  const n = (k) => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1]);
  return { pass: n('pass'), fail: n('fail'), skip: n('skipped'), canc: n('cancelled'), nome: (r.stdout.match(/^\s*not ok \d+ - (.+)$/m) || [])[1] };
}
// Total exato: 6 da conta nova + 2 do que o papel deixa de abrir + 3 do Suporte + CRM + Horas
// + tela pública + sentinela.
const TOTAL = 15;
const LINHA_PAPEL = '        roles: { create: [{ roleId: papelInicial.id }] },\n';
const M = [
  ['volta a developer', [[AR, "where: { name: 'user' } })\n    if (!papelInicial)", "where: { name: 'developer' } })\n    if (!papelInicial)"]]],
  ['sem conferir que o papel existe', [[AR, "    if (!papelInicial) {\n      return reply.status(500).send({ error: 'Roles not seeded' })\n    }\n", '']]],
  ['com os dois papéis (user e developer)', [[AR, LINHA_PAPEL, "        roles: { create: [{ roleId: papelInicial.id }, { roleId: (await app.prisma.role.findUnique({ where: { name: 'developer' } }))!.id }] },\n"]]],
  ['sem papel nenhum', [[AR, LINHA_PAPEL, '']]],
];

const aplica = (s, de, para) => (s.split(de).length === 2 ? s.replace(de, () => para) : null);
const base = roda();
if (base.fail !== 0 || base.skip !== 0 || base.canc !== 0 || base.pass !== TOTAL) throw new Error('base ruim: ' + JSON.stringify(base));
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
  if (r.fail > 0 && r.pass > 0 && r.pass + r.fail === TOTAL && r.nome) { mortos += 1; console.log('morto |', nome, '|', r.fail, 'falhas | ex.:', r.nome); }
  else ruins.push('VIVO: ' + nome + ' ' + JSON.stringify(r));
}
const fim = roda();
console.log(`base ${base.pass} · mutantes ${M.length} · mortos ${mortos} · base no fim: ${fim.fail === 0 && fim.pass === base.pass ? 'verde' : 'RUIM'}`);
for (const x of ruins) console.log(x);
process.exit(ruins.length || fim.fail ? 1 : 0);
