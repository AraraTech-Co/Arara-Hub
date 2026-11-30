// Mutação de senha-por-chave-real.test.mjs. Rode numa CÓPIA (altera e restaura os arquivos), com o
// mesmo DATABASE_URL do teste: outro banco reprova na base, antes de mutar.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const U = 'src/modules/users/routes.ts';
const S = ['src/apps/portal-suporte/routes.generated.ts', 'POST /auth/senha/redefinir'];
const H1 = ['src/apps/portal-horas/routes.generated.ts', 'POST /users'];
const H2 = ['src/apps/portal-horas/routes.generated.ts', 'PATCH /users/:id'];
function roda() {
  const r = spawnSync('./node_modules/.bin/tsx', ['--test', '--test-reporter=tap', 'scripts/testes/senha-por-chave-real.test.mjs'], { encoding: 'utf8' });
  const n = (k) => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1]);
  return { pass: n('pass'), fail: n('fail'), skip: n('skipped'), nome: (r.stdout.match(/^\s*not ok \d+ - (.+)$/m) || [])[1] };
}
const base = roda();
if (base.fail !== 0 || base.skip !== 0 || !(base.pass > 15)) throw new Error('base ruim: ' + JSON.stringify(base));
const reserva = "if (ctx.fetch) { await ctx.fetch('https://x/', {}); }\n    return {\n      ok: false,\n      status: 500,";
// Fora da lista, equivalentes: tirar o `return` do forbidden da chave (a resposta já saiu e, sem
// `actor.user`, a linha seguinte lança antes de qualquer gravação) e trocar o retorno de
// `if (!actor)` (requireActor já respondeu 401).
const M = [
  [U, "if (actor.type !== 'user') {", 'if (false) {'],
  [U, "if (actor.type !== 'user') {", "if (actor.type !== 'user' && !actor.scopes.some((s) => s.endsWith(':secrets:read'))) {"],
  [U, "if (actor.type !== 'user') {", "if (actor.type !== 'user' && actor.appSlug !== 'portal-suporte') {"],
  [U, "if (actor.type !== 'user') {", "if (actor.type !== 'user' && !actor.scopes.includes('system:*')) {"],
  [U, "if (actor.type !== 'user') {", "if (actor.type !== 'user' && actor.scopes.length) {"],
  [U, 'if (!isSelf && !isPlatformAdmin) {', 'if (false) {'],
  [U, 'if (!isSelf && !isPlatformAdmin) {', 'if (!isPlatformAdmin) {'],
  [U, 'if (!isSelf && !isPlatformAdmin) {', 'if (!isSelf) {'],
  [U, "actor.roles.includes('admin') ||", "actor.roles.includes('developer') || actor.roles.includes('admin') ||"],
  [S, 'linha.usado === true', 'false'],
  [S, '< Date.now()) return', '< 0) return'],
  [S, '>= 5) return', '>= 99) return'],
  [S, 'if (String(linha.codigo) !== codigo) {', 'if (false) {'],
  [S, 'tentativas: Number(linha.tentativas || 0) + 1', 'tentativas: Number(linha.tentativas || 0)'],
  [S, 'if (senha.length < 8) {', 'if (false) {'],
  [S, 'codigo.length !== 6', 'false'],
  [S, 'await R.update(rid, { usado: true });', ''],
  [S, 'await ctx.users.setPassword(String(perfil.id), senha);', ''],
  [S, "if (!ctx.users || typeof ctx.users.setPassword !== \"function\") {", 'if (false) {'],
  [S, 'try {\n    await R.update(rid, { usado: true });\n  } catch (e) {', 'try {\n    await R.update(rid, { usado: true });\n  } catch (e) {} if (false) {'],
  [S, '  try {\n    // Profile.id === users.id.', '  await R.update(rid, { usado: false });\n  try {\n    // Profile.id === users.id.'],
  [S, 'try {\n    // Profile.id === users.id.\n    await ctx.users.setPassword(String(perfil.id), senha);\n  } catch (e) {', 'try {\n    await ctx.users.setPassword(String(perfil.id), senha);\n  } catch (e) { await R.update(rid, { usado: false });'],
  [S, 'peça outro código', 'fale com o suporte'],
  [S, 'status(502).send({ error: "A troca', 'status(503).send({ error: "A troca'],
  [S, 'status(502).send({ error: "Não foi possível confirmar o código', 'status(503).send({ error: "Não foi possível confirmar o código'],
  [S, 'status(502).send({\n      error: "Não foi possível confirmar a troca', 'status(503).send({\n      error: "Não foi possível confirmar a troca'],
  ['../../apps/portal-suporte/app/(auth)/auth/forgot-password/page.tsx', 'status === 503', 'status === 502'],
  [H1, 'return {\n      ok: false,\n      status: 500,', reserva],
  [H2, 'return {\n      ok: false,\n      status: 500,', reserva],
];
function aplicar(alvo, de, para) {
  if (typeof alvo === 'string') {
    const s = fs.readFileSync(alvo, 'utf8');
    return s.split(de).length === 2 ? [alvo, s, s.replace(de, () => para)] : null;
  }
  const s = fs.readFileSync(alvo[0], 'utf8');
  let cab = '';
  let n = 0;
  const t = s.split('\n').map((l) => {
    const m = l.match(/^ {2}\/\/ \S+ \S+ (\w+ \S+)/);
    if (m) cab = m[1];
    if (!l.startsWith('    handler: compileController(') || cab !== alvo[1]) return l;
    const i = l.indexOf('"');
    const j = l.lastIndexOf('"');
    const c = JSON.parse(l.slice(i, j + 1));
    if (c.split(de).length !== 2) return l;
    n += 1;
    return l.slice(0, i) + JSON.stringify(c.replace(de, () => para)) + l.slice(j + 1);
  }).join('\n');
  return n === 1 ? [alvo[0], s, t] : null;
}
let mortos = 0;
const ruins = [];
for (const [alvo, de, para] of M) {
  const a = aplicar(alvo, de, para);
  if (!a) { ruins.push('NÃO APLICOU: ' + de); continue; }
  let r;
  try {
    fs.writeFileSync(a[0], a[2]);
    r = roda();
  } finally {
    fs.writeFileSync(a[0], a[1]);
  }
  if (r.fail > 0 && r.pass > 0 && r.nome) mortos += 1;
  else ruins.push('VIVO: ' + de + ' → ' + para + ' ' + JSON.stringify(r));
}
const fim = roda();
console.log(`base ${base.pass} · mutantes ${M.length} · mortos ${mortos} · base no fim: ${fim.fail === 0 ? 'verde' : 'RUIM'}`);
for (const x of ruins) console.log(x);
process.exit(ruins.length || fim.fail ? 1 : 0);
