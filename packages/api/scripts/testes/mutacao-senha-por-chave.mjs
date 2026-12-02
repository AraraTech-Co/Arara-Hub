// Mutação de senha-por-chave-real.test.mjs. Rode numa CÓPIA (altera e restaura os arquivos), com o
// mesmo DATABASE_URL do teste: outro banco reprova na base, antes de mutar.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const U = 'src/modules/users/routes.ts';
const S = ['src/apps/portal-suporte/routes.generated.ts', 'POST /auth/senha/redefinir'];
const N = 'src/lib/recuperacao-senha.ts', G = 'src/lib/gravar-senha.ts';
const H1 = ['src/apps/portal-horas/routes.generated.ts', 'POST /users'];
const H2 = ['src/apps/portal-horas/routes.generated.ts', 'PATCH /users/:id'];
function roda() {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-isolation=none', '--test-timeout=30000', '--test-reporter=tap', 'scripts/testes/senha-por-chave-real.test.mjs'], { encoding: 'utf8', timeout: 900_000, killSignal: 'SIGKILL' });
  const n = (k) => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1]);
  return { pass: n('pass'), fail: n('fail'), skip: n('skipped'), nome: (r.stdout.match(/^\s*not ok \d+ - (.+)$/m) || [])[1] };
}
const base = roda();
if (base.fail !== 0 || base.skip !== 0 || !(base.pass > 15)) throw new Error('base ruim: ' + JSON.stringify(base));
const reserva = "if (ctx.fetch) { await ctx.fetch('https://x/', {}); }\n    return {\n      ok: false,\n      status: 500,";
// Fora da lista, equivalentes: tirar o `return` do forbidden da chave (a resposta já saiu e, sem
// `actor.user`, a linha seguinte lança antes de qualquer gravação) e trocar o retorno de
// `if (!actor)` (requireActor já respondeu 401).
// Sem equivalente nesta lista: devolver o código depois da falha (a transação já o faz) e gravar a senha
// fora da transação (trava a própria conta até o prazo; está em mutacao-recuperacao-senha.mjs).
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
  [N, "       AND m.data->>'u' = 'false'\n       AND (m.data->>'x')", "       AND (m.data->>'x')"],
  [N, "       AND (m.data->>'x')::float8 > ${t}::float8\n", ''],
  [N, "(m.data->>'e')::int < ${TENTATIVAS_POR_CODIGO}", "(m.data->>'e')::int < 99"],
  [N, '!timingSafeEqual(esperado, recebido)', 'false'],
  [N, "'e', (m.data->>'e')::int + 1,", "'e', (m.data->>'e')::int,"],
  [S, 'if (senha.length < 8) {', 'if (false) {', [N, '    senha.length < SENHA_MIN ||\n', '']],
  [S, 'codigo.length !== 6', 'false', [N, '!/^[0-9]{6}$/.test(codigo)', 'false']],
  [N, `'{"u": true, "h": []}'`, `'{"h": []}'`, [G, `'{"u": true}'`, `'{}'`]],
  [N, '      await gravarSenha(tx, userId, passwordHash, { agora: new Date(agora()) })\n', ''],
  [S, "if (!ctx.users || typeof ctx.users.redefinirComCodigo !== \"function\") {", 'if (false) {'],
  [S, "!ctx.users || ", ''],
  [S, "typeof ctx.users.redefinirComCodigo !== \"function\"", 'false'],
  [N, 'if (e instanceof Recusada) return', 'if (true) return'],
  [N, 'const consumidas = await tx.', 'const consumidas = await prisma.'],
  [S, 'peça outro código', 'fale com o suporte'],
  [S, 'status(502).send({ error: "A troca', 'status(503).send({ error: "A troca'],
  [S, 'status(502).send({\n      error: "Não foi possível confirmar a troca', 'status(503).send({\n      error: "Não foi possível confirmar a troca'],
  [S, 'ctx.reply.status(502).send({ error: "A troca', 'ctx.reply.status(500 + 2).send({ error: "A troca'],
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
// O quarto item é a segunda metade de um mutante duplo: a mesma guarda existe no handler e no núcleo.
for (const [alvo, de, para, par] of M) {
  const a = aplicar(alvo, de, para);
  const b = par && aplicar(...par);
  if (!a || (par && (!b || b[0] === a[0]))) { ruins.push('NÃO APLICOU: ' + de); continue; }
  let r;
  try {
    fs.writeFileSync(a[0], a[2]);
    if (b) fs.writeFileSync(b[0], b[2]);
    r = roda();
  } finally {
    fs.writeFileSync(a[0], a[1]);
    if (b) fs.writeFileSync(b[0], b[1]);
  }
  if (r.fail > 0 && r.pass > 0 && r.nome) { mortos += 1; console.log('morto |', de.trim().slice(0, 60), '|', r.nome); }
  else ruins.push('VIVO: ' + de + ' → ' + para + ' ' + JSON.stringify(r));
}
const fim = roda();
console.log(`base ${base.pass} · mutantes ${M.length} · mortos ${mortos} · base no fim: ${fim.fail === 0 ? 'verde' : 'RUIM'}`);
for (const x of ruins) console.log(x);
process.exit(ruins.length || fim.fail ? 1 : 0);
