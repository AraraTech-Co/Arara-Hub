// Mutação de renovacao-login-real.test.mjs. Rode numa CÓPIA (altera e restaura os arquivos), com o
// mesmo DATABASE_URL do teste: outro banco reprova na base, antes de mutar.
//   node mutacao-renovacao-login.mjs   (de packages/api)
// Cada mutante é uma lista de trocas [arquivo, de, para], aplicadas em ordem; cada `de` tem de
// aparecer exatamente uma vez no texto já alterado.
// Sem equivalente nesta lista: o `register` emite fora de trava (conta nova, sem corrida).
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const CR = 'src/lib/crypto.ts', G = 'src/lib/gravar-senha.ts', O = 'src/lib/change-password.ts';
const AUTH = 'src/modules/auth/routes.ts';
function roda() {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-isolation=none', '--test-timeout=300000', '--test-reporter=tap', 'scripts/testes/renovacao-login-real.test.mjs'], { encoding: 'utf8', timeout: 1_800_000, killSignal: 'SIGKILL' });
  const n = (k) => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1]);
  return { pass: n('pass'), fail: n('fail'), skip: n('skipped'), canc: n('cancelled'), nome: (r.stdout.match(/^\s*not ok \d+ - (.+)$/m) || [])[1] };
}
const TRAVA_RENOVAR = "SELECT id, email, status::text AS status FROM users WHERE id = ${dono.userId} FOR UPDATE`";
const TRAVA_LOGIN = "SELECT password_hash, status::text AS status FROM users WHERE id = ${userId} FOR UPDATE`";
const REVOGA = "const revogados = await tx.refreshToken.updateMany({\n      where: { tokenHash, userId: dono.userId, revokedAt: null, expiresAt: { gt: agora } },\n      data: { revokedAt: agora },\n    })\n    if (revogados.count !== 1) return null";
const ENCERRA = "  const { manterHash } = opcoes\n  const encerrados = await tx.refreshToken.updateMany({\n    where: { userId, revokedAt: null, ...(manterHash ? { tokenHash: { not: manterHash } } : {}) },\n    data: { revokedAt: opcoes.agora ?? new Date() },\n  })\n  return { refreshEncerrados: encerrados.count }";
const M = [
  ['renovação sem trava da conta', [[CR, TRAVA_RENOVAR, TRAVA_RENOVAR.replace(' FOR UPDATE', '')]]],
  ['revogação sem condição', [[CR, 'where: { tokenHash, userId: dono.userId, revokedAt: null, expiresAt: { gt: agora } },', 'where: { tokenHash },']]],
  ['revoga mesmo já revogado', [[CR, 'revokedAt: null, expiresAt: { gt: agora } },', 'expiresAt: { gt: agora } },']]],
  ['revoga mesmo vencido', [[CR, 'revokedAt: null, expiresAt: { gt: agora } },', 'revokedAt: null },']]],
  ['ignora a contagem da revogação', [[CR, '    if (revogados.count !== 1) return null\n', '']]],
  ['refresh novo depois do commit', [
    [CR, "const refreshToken = await issueRefreshToken(tx, contas[0].id, agora)\n    return { refreshToken, userId", "return { refreshToken: '', userId"],
    [CR, '  if (!emitido) return null\n', '  if (!emitido) return null\n  emitido.refreshToken = await issueRefreshToken(prisma, emitido.userId)\n'],
  ]],
  ['status da leitura simples em vez do travado', [
    [CR, 'select: { userId: true },', "select: { userId: true, user: { select: { status: true } } },"],
    [CR, '  if (!dono) return null\n', "  if (!dono || dono.user.status !== 'active') return null\n"],
    [CR, "if (contas.length !== 1 || contas[0].status !== 'active') return null\n    // Comparação", 'if (contas.length !== 1) return null\n    // Comparação'],
  ]],
  ['now() cru na revogação', [[CR, REVOGA, "const revogados = await tx.$executeRaw`UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = ${tokenHash} AND revoked_at IS NULL AND expires_at > now()`\n    if (revogados !== 1) return null"]]],
  ['Date cru na revogação', [[CR, REVOGA, "const revogados = await tx.$executeRaw`UPDATE refresh_tokens SET revoked_at = ${agora} WHERE token_hash = ${tokenHash} AND revoked_at IS NULL AND expires_at > ${agora}`\n    if (revogados !== 1) return null"]]],
  ['login sem trava da conta', [[CR, TRAVA_LOGIN, TRAVA_LOGIN.replace(' FOR UPDATE', '')]]],
  ['login sem recomparar o hash', [[CR, '    if (contas[0].password_hash !== hashConferido) return null\n', '']]],
  ['login sem o status travado', [[CR, "if (contas.length !== 1 || contas[0].status !== 'active') return null\n    if (contas[0].password_hash", 'if (contas.length !== 1) return null\n    if (contas[0].password_hash']]],
  ['login emite fora da transação', [[AUTH, 'const refreshToken = await emitirRefreshDoLogin(app.prisma, user.id, user.passwordHash)', 'const refreshToken = await issueRefreshToken(app.prisma, user.id)']]],
  ['encerramento fora de gravarSenha', [
    [G, ENCERRA, '  return { refreshEncerrados: 0 }'],
    [O, '    TX_SENHA,\n  )\n', "    TX_SENHA,\n  )\n  await prisma.refreshToken.updateMany({ where: { userId, revokedAt: null, ...(manterHash ? { tokenHash: { not: manterHash } } : {}) }, data: { revokedAt: new Date(t) } })\n"],
  ]],
  ['manter ignorado', [[G, '...(manterHash ? { tokenHash: { not: manterHash } } : {}) },', '},']]],
  ['encerra de todas as contas', [[G, 'where: { userId, revokedAt: null,', 'where: { revokedAt: null,']]],
  ['não encerra', [[G, 'data: { revokedAt: opcoes.agora ?? new Date() },', 'data: {},']]],
  ['troca não passa o mantido', [[O, '{ manterHash, agora: new Date(t) }', '{ agora: new Date(t) }']]],
];

const base = roda();
if (base.fail !== 0 || base.skip !== 0 || base.canc !== 0 || !(base.pass >= 15)) throw new Error('base ruim: ' + JSON.stringify(base));
let mortos = 0;
const ruins = [];
for (const [nome, trocas] of M) {
  const originais = new Map();
  let aplicou = true;
  for (const [arq, de, para] of trocas) {
    if (!originais.has(arq)) originais.set(arq, fs.readFileSync(arq, 'utf8'));
    const s = fs.readFileSync(arq, 'utf8');
    if (s.split(de).length !== 2) { aplicou = false; ruins.push(`NÃO APLICOU (${nome}): ${de.slice(0, 70)}`); break; }
    fs.writeFileSync(arq, s.replace(de, () => para));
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
