// Mutação do registrador. Rode numa CÓPIA do repositório (altera e restaura os arquivos), com CG_PG_URL
// do banco local cg_teste: outro banco reprova na base, antes de conectar e de mutar.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const T = path.dirname(fileURLToPath(import.meta.url));
const R = path.resolve(T, '../registrar.mjs');
const S = path.resolve(T, '../registrar-remoto.sh');
const W = path.resolve(T, '../../../../../.github/workflows/central-gestao-registrar.yml');
function roda() {
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', path.join(T, 'registrar.test.mjs'), path.join(T, 'registrar-remoto.test.mjs')], { encoding: 'utf8' });
  const n = (k) => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1]);
  return { pass: n('pass'), fail: n('fail'), skip: n('skipped'), nome: (r.stdout.match(/^\s*not ok \d+ - (.+)$/m) || [])[1] };
}
const base = roda();
if (base.fail !== 0 || base.skip !== 0 || !(base.pass > 20)) throw new Error('base ruim: ' + JSON.stringify(base));
const M = [
  [R, 'if (u.email.toLowerCase() !== p.email) throw', 'if (false) throw'],
  [R, "db.user.findUnique({ where: { id: p.userId }", "db.user.findFirst({ where: { email: { equals: p.email, mode: 'insensitive' } }"],
  [R, 'u.email.toLowerCase() !== p.email', 'u.email !== p.email'],
  [R, 'if (!u) throw new Parado', 'if (!u) continue; if (false) throw new Parado'],
  [R, "if (u.status !== 'active') throw", 'if (false) throw'],
  [R, 'if (app && app.ownerId !== dono.userId) throw', 'if (false) throw'],
  [R, "if (app && app.status !== 'active') throw", 'if (false) throw'],
  [R, "await db.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${TRAVA})`)\n\n  await db.$queryRawUnsafe('SELECT id FROM users", "await db.$queryRawUnsafe('SELECT id FROM users"],
  [R, 'prisma.$transaction((tx) => executar(tx, pessoas, aplicar === true), { timeout: 30000, maxWait: 10000 })', 'executar(prisma, pessoas, aplicar === true)'],
  [R, '      if (p.reativar) {', '      if (true) {'],
  [R, '      if (p.trocarPapel) {', '      if (true) {'],
  [R, 'else if (!p.trocarPapel) log', 'else if (false) log'],
  [R, 'if (perfis.length > 1) throw', 'if (false) throw'],
  [R, ', version: { increment: 1 } ', ' '],
  [R, 'if (d && igual(d.schema, m.schema))', 'if (false)'],
  [R, 'JSON.stringify(canonico(a)) === JSON.stringify(canonico(b))', 'JSON.stringify(a) === JSON.stringify(b)'],
  [R, 'const novo = { ...r.data }', 'const novo = { id: p.userId, name: p.name, role: p.role, active: r.data.active }'],
  [R, '...ms.map((m) => m.userId), ', ''],
  [R, ', ...ps.map((r) => String(r.data.id))', ''],
  [R, '.filter((id) => !naLista.has(id))', ''],
  [R, "id.slice(-4) : '????'", "id : '????'"],
  [R, "/^[A-Za-z0-9]{12,}$/.test(id) ?", 'true ?'],
  [R, "includes(papel) ? papel : 'outro'", 'includes(papel) ? papel : papel'],
  [R, 'com acesso: ${fora.size}', 'com acesso: ?'],
  [R, 'if (!m && r && !p.reativar)', 'if (false)'],
  [R, 'if (notas.length && aplicar)', 'if (notas.length)'],
  [R, 'executar(tx, pessoas, aplicar === true)', 'executar(tx, pessoas, !!aplicar)'],
  [R, 'e instanceof Parado ?', 'true ?'],
  [R, 'resultado incerto: rode', 'nada gravado: rode'],
  [R, ' ORDER BY id FOR UPDATE', ' ORDER BY id'],
  [R, "WHERE slug = $1 FOR UPDATE', SLUG)\n  for (const p of pessoas)", "WHERE slug = $1', SLUG)\n  for (const p of pessoas)"],
  [S, "'mkdir /app", "'mkdir -p /app"],
  [W, 'registrar-remoto.sh limpar', 'registrar-remoto.sh executar'],
  [W, 'contents: read', 'contents: write'],
  [W, 'cancel-in-progress: false', 'cancel-in-progress: true'],
  [R, 'if (aplicar) await db.appMembership.create', 'await db.appMembership.create'],
  [R, 'if (aplicar) await db.modelRecord.create', 'await db.modelRecord.create'],
  [R, 'if (!app && aplicar) app =', 'if (!app) app ='],
  [R, 'if (!aplicar) continue', ''],
  [R, "throw new Parado('a lista não é um JSON válido')", "throw new Parado('x ' + texto)"],
  [R, 'if (desconhecido) throw', 'if (false) throw'],
  [R, 'process.exitCode = 1', ''],
  [R, 'criar (dono ${dono.n})', 'criar (dono ${dono.email})'],
  [R, 'if (ids.has(o.userId) || emails.has(email))', 'if (ids.has(o.userId))'],
  [R, 'if (ids.has(o.userId) || emails.has(email))', 'if (emails.has(email))'],
  [R, 'if (donos.length !== 1) throw', 'if (false) throw'],
  [R, "if (donos[0].role !== 'admin') throw", 'if (false) throw'],
  [R, 'if (Object.keys(o).some((k) => !CAMPOS.has(k))) throw', 'if (false) throw'],
  [R, "o[k] !== undefined && typeof o[k] !== 'boolean'", 'false'],
  [S, '[ "${APLICAR:-}" = "true" ]', '[ -n "${APLICAR:-}" ]'],
  [S, ' && test ! -e /app/$NOME', ''],
  [S, '[[ "$NOME" =~ ^central-gestao-registrar-[0-9]+-[0-9]+$ ]]', 'true'],
  [S, '[ -n "${PESSOAS:-}" ] ||', 'true ||'],
  [S, 'set -euo pipefail', 'set -u'],
  [S, 'rm -rf /app/$NOME &&', 'true &&'],
  [S, '-cf - registrar.mjs models.json', '-cf - registrar.mjs'],
  [S, 'docker exec -i -w /app $C node $NOME/registrar.mjs --pessoas', 'docker exec -i -w /app $C sh -c \'cat > /app/$NOME/p.json\'; docker exec -i -w /app $C node $NOME/registrar.mjs --pessoas'],
  [W, "if: github.ref == 'refs/heads/master'", 'if: true'],
  [W, "if: always() && env.SSH_CONFIG != ''", 'if: success()'],
  // Só tabelas
  [R, "if (!app) throw new Parado('o app ainda não existe", "if (false) throw new Parado('o app ainda não existe"],
  [R, "  if (app.status !== 'active') throw new Parado(`o app existe", "  if (false) throw new Parado(`o app existe"],
  [R, "prisma.$transaction((tx) => executarTabelas(tx, aplicar === true), { timeout: 30000, maxWait: 10000 })", "executarTabelas(prisma, aplicar === true)"],
  [R, "  await db.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${TRAVA})`)\n  await db.$queryRawUnsafe('SELECT id FROM apps WHERE slug = $1 FOR UPDATE', SLUG)\n  const app = await db.app.findUnique", "  const app = await db.app.findUnique"],
  [R, "executarTabelas(tx, aplicar === true)", "executarTabelas(tx, true)"],
  [R, "if (args.some((a) => a !== '--so-tabelas' && a !== '--aplicar')) throw", "if (false) throw"],
  [R, "  if (args.includes('--so-tabelas')) {", "  if (false) {"],
  [R, "registrarTabelas(prisma, args.includes('--aplicar'))", "registrarTabelas(prisma, true)"],
  [R, "log.push(aplicar ? 'GRAVADO.' : 'SIMULAÇÃO: nada foi gravado.')\n  return log\n}\n\nasync function executar", "return log\n}\n\nasync function executar"],
  [S, 'if [ "${SO_TABELAS:-}" = "true" ]; then SO="--so-tabelas"; fi', 'if [ -n "${SO_TABELAS:-}" ]; then SO="--so-tabelas"; fi'],
  [S, '[ -n "$SO" ] || [ -n "${PESSOAS:-}" ] ||', '[ -n "${PESSOAS:-}" ] ||'],
  [S, 'remoto "docker exec -i -w /app $C node $NOME/registrar.mjs $SO $FLAG" < /dev/null', 'printf \'%s\' "$PESSOAS" | remoto "docker exec -i -w /app $C node $NOME/registrar.mjs $SO $FLAG"'],
  [S, 'node $NOME/registrar.mjs $SO $FLAG"', 'node $NOME/registrar.mjs $SO"'],
  [W, 'SO_TABELAS: ${{ inputs.so_tabelas }}', 'SO_TABELAS: true'],

];
let mortos = 0;
const ruins = [];
for (const [arq, de, para] of M) {
  const o = fs.readFileSync(arq, 'utf8');
  if (o.split(de).length !== 2) { ruins.push('NÃO APLICOU: ' + de); continue; }
  let r;
  try {
    fs.writeFileSync(arq, o.replace(de, () => para));
    r = roda();
  } finally {
    fs.writeFileSync(arq, o);
  }
  if (r.fail > 0 && r.nome) mortos += 1;
  else ruins.push('VIVO: ' + de);
}
const fim = roda();
console.log(`base ${base.pass} · mutantes ${M.length} · mortos ${mortos} · base no fim: ${fim.fail === 0 ? 'verde' : 'RUIM'}`);
for (const x of ruins) console.log(x);
process.exit(ruins.length || fim.fail ? 1 : 0);
