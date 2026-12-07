// Mutação de membros-do-app-real.test.mjs. Rode numa CÓPIA (altera e restaura os arquivos),
// com o mesmo DATABASE_URL do teste.
//   node scripts/testes/mutacao-membros-do-app.mjs   (de packages/api)
// Cada mutante é uma lista de trocas [arquivo, de, para]; `de` tem de aparecer exatamente uma vez.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const AR = 'src/modules/apps/routes.ts';
const AU = 'src/lib/auth.ts';
function roda() {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-isolation=none', '--test-timeout=300000', '--test-reporter=tap', 'scripts/testes/membros-do-app-real.test.mjs'], { encoding: 'utf8', timeout: 1_800_000, killSignal: 'SIGKILL' });
  const n = (k) => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1]);
  return { pass: n('pass'), fail: n('fail'), skip: n('skipped'), canc: n('cancelled'), nome: (r.stdout.match(/^\s*not ok \d+ - (.+)$/m) || [])[1] };
}
// Total exato: 4 sem pessoa + 5 sem administrar + outro app + 2 contrastes + upsert + 404 do
// membro + 404 do app + sentinela.
const TOTAL = 16;
const DONO = "Requires app owner or admin membership')\n    }\n\n";
const PESSOA = "Only user JWT can administer app memberships')\n    }\n\n";
const M = [
  ['GET sem conferir quem administra', [[AR, `return forbidden(reply, '${DONO}    const memberships = `, `void (reply, '${DONO}    const memberships = `]]],
  ['POST sem conferir quem administra', [[AR, `return forbidden(reply, '${DONO}    const user = await`, `void (reply, '${DONO}    const user = await`]]],
  ['DELETE sem conferir quem administra', [[AR, `return forbidden(reply, '${DONO}    const membership = await app.prisma.appMembership.findUnique`, `void (reply, '${DONO}    const membership = await app.prisma.appMembership.findUnique`]]],
  ['GET aceita chave de app', [[AR, `return forbidden(reply, '${PESSOA}    const { slug: requestSlug } = request.params as { slug: string }\n`, `void (reply, '${PESSOA}    const { slug: requestSlug } = request.params as { slug: string }\n`]]],
  ['POST aceita chave de app', [[AR, `return forbidden(reply, '${PESSOA}    const parsed`, `void (reply, '${PESSOA}    const parsed`]]],
  ['DELETE aceita chave de app', [[AR, `return forbidden(reply, '${PESSOA}    const { slug: requestSlug, userId }`, `void (reply, '${PESSOA}    const { slug: requestSlug, userId }`]]],
  ['POST aceita admin global', [[AR, `    if (!(await canAdministerApp(actor, found, app.prisma))) {\n      return forbidden(reply, '${DONO}    const user = await`, `    if (!(await podeAdministrarApp(actor, found, app.prisma))) {\n      return forbidden(reply, '${DONO}    const user = await`]]],
  ['membership developer administra', [[AU, "return Boolean(membership && hasRole([membership.role], 'admin'))", "return Boolean(membership && hasRole([membership.role], 'developer'))"]]],
  ['qualquer membership administra', [[AU, "return Boolean(membership && hasRole([membership.role], 'admin'))", 'return Boolean(membership)']]],
  ['o dono não administra', [[AU, "  if (actor.type !== 'user') return false\n  if (actor.user.id === app.ownerId) return true\n\n  const membership", "  if (actor.type !== 'user') return false\n\n  const membership"]]],
  ['POST grava com outro papel', [[AR, '        role: parsed.data.role,\n      },\n      update', "        role: 'admin',\n      },\n      update"]]],
  ['DELETE tira de outra pessoa', [[AR, "where: { userId_appId: { userId, appId: found.id } },", "where: { userId_appId: { userId: 'ja-admin', appId: found.id } },"]]],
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
