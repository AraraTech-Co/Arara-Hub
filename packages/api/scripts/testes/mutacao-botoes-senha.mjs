// Mutação de botoes-senha-real.test.mjs (API real) e de senha-de-membro-na-tela.test.js (telas e
// handlers). Rode numa CÓPIA do monorepo (altera e restaura arquivos), com o DATABASE_URL do teste real.
//   node scripts/testes/mutacao-botoes-senha.mjs   (de packages/api)
// Cada mutante é uma lista de trocas [arquivo, de, para, marca?]. Com `marca`, a troca vale só no
// literal do handler daquela rota, no texto codificado (os dois estilos de acento são tentados);
// `de` tem de aparecer exatamente uma vez no alvo. Um mutante morre quando os dois testes rodam e
// pelo menos um reprova numa asserção com nome.
// Sem mutante, de propósito: `'type' in u` no senha-equipe.ts (no runtime a chave chega sem `id`,
// então `idDaPessoa` já devolve null; o caso "chave sem pessoa" cobre a entrada).
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const S = 'src/apps/portal-suporte/routes.generated.ts';
const SE = 'src/apps/portal-crm/senha-equipe.ts', G = 'src/apps/portal-crm/guarda-permissoes.ts', I = 'src/apps/portal-crm/index.ts';
const F = '../../apps/portal-suporte';
const CL = F + '/app/lib/arara/client.ts', CR = F + '/app/lib/api/crm.ts', UM = F + '/app/_components/admin/users-manager.tsx';
const M519 = '519 profiles POST /admin/membros/:id/senha';

function real() {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-isolation=none', '--test-timeout=300000', '--test-reporter=tap', 'scripts/testes/botoes-senha-real.test.mjs'], { encoding: 'utf8', timeout: 1_800_000, killSignal: 'SIGKILL' });
  const n = (k) => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1]);
  return { pass: n('pass'), fail: n('fail'), skip: n('skipped'), canc: n('cancelled'), nome: (r.stdout.match(/^\s*not ok \d+ - (.+)$/m) || [])[1] };
}
function tela() {
  const r = spawnSync(process.execPath, ['senha-de-membro-na-tela.test.js'], { cwd: F + '/scripts/testes-handlers', encoding: 'utf8', timeout: 300_000, killSignal: 'SIGKILL' });
  const linhas = r.stdout.split('\n');
  return { pass: linhas.filter((l) => l.startsWith('ok    ')).length, fail: linhas.filter((l) => l.startsWith('FALHA ')).length, pendente: r.stdout.includes('PENDENTE'), code: r.status, nome: (linhas.find((l) => l.startsWith('FALHA ')) || '').slice(6, 90) };
}
const ascii = (t) => JSON.stringify(t).slice(1, -1).replace(/[\u0080-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const cru = (t) => JSON.stringify(t).slice(1, -1);
function aplica(s, de, para, marca) {
  if (!marca) return s.split(de).length === 2 ? s.replace(de, () => para) : null;
  const L = s.split('\n');
  const i = L.findIndex((l) => l.startsWith('  // ' + marca + ' '));
  if (i < 0 || L.filter((l) => l.startsWith('  // ' + marca + ' ')).length !== 1) return null;
  const j = L.findIndex((l, k) => k > i && l.startsWith('    handler: compileController('));
  for (const d of [cru(de), ascii(de)]) {
    if (L[j].split(d).length === 2) { L[j] = L[j].replace(d, () => ascii(para)); return L.join('\n'); }
  }
  return null;
}
const M = [
  ['519 sem a guarda de nível', [[S, 'if (!eu || _nivel(eu.role) < _RANK.admin) {', 'if (false) {', M519]]],
  ['519 apelido master não vira admin', [[S, 'return _RANK[_APELIDOS[v] || ""] || 0;', 'return 0;', M519]]],
  ['519 aceita quem não tem JWT', [[S, 'if (!u || typeof u !== "object" || "type" in u || typeof u.id !== "string" || !u.id) {', 'if (!u) {', M519]]],
  ['519 aceita senha que não é texto', [[S, 'if (typeof senha !== "string" || senha.length < 8', 'if (senha.length < 8', M519]]],
  ['519 conta caracteres, não bytes', [[S, '_bytesUtf8(senha) > 72', 'senha.length > 72', M519]]],
  ['519 lê password também', [[S, 'var senha = corpo.senha;', 'var senha = corpo.senha || corpo.password;', M519]]],
  ['519 recusa do núcleo vira 502', [[S, 'if (msg.indexOf("not allowed") >= 0) {', 'if (false) {', M519]]],
  ['519 conta inexistente vira 502', [[S, 'if (msg.indexOf("user not found") >= 0) {', 'if (false) {', M519]]],
  ['519 devolve o texto interno', [[S, 'error: "Não foi possível redefinir a senha agora" });', 'error: msg });', M519]]],
  ['519 sem a trava do master', [[S, 'if (alvoEhMaster && !souMaster) {', 'if (false) {', M519]]],
  ['519 trava do master sem normalizar', [[S, 'var alvoEhMaster = String((perfilAlvo && perfilAlvo.role) || "").trim().toLowerCase() === "master";', 'var alvoEhMaster = String((perfilAlvo && perfilAlvo.role) || "") === "master";', M519]]],
  ['519 master pelo nível, não pelo papel cru', [[S, 'var souMaster = String(eu.role || "").trim().toLowerCase() === "master";', 'var souMaster = _nivel(eu.role) >= _RANK.admin;', M519]]],
  ['519 leitura do alvo que falha libera', [[S, 'return ctx.reply.status(503).send({ success: false, error: "Não foi possível conferir o perfil. Tente de novo." });\n  }\n  var alvoEhMaster', 'perfilAlvo = null;\n  }\n  var alvoEhMaster', M519]]],
  ['519 sem a guarda de sessão', [[S, 'module.exports = { handler: _gsComSessao };', 'module.exports = { handler: handler };', M519]]],
  ['CRM fora de ROTAS_SO_ADMIN', [[G, "  ['POST', '/equipe/membro/:id/senha'],\n", '']]],
  ['CRM rota não registrada', [[I, ', ...rotasDaSenhaDaEquipe]', ']']]],
  ['CRM aceita senha que não é texto', [[SE, "typeof senha !== 'string' || ", '']]],
  ['CRM conta caracteres, não bytes', [[SE, "Buffer.byteLength(senha, 'utf8') > MAX_BYTES", 'senha.length > MAX_BYTES']]],
  ['CRM recusa do núcleo vira 502', [[SE, "if (msg.includes('not allowed')) {", 'if (false) {']]],
  ['CRM devolve o texto interno', [[SE, "error: 'Não foi possível redefinir a senha agora' })", 'error: msg })']]],
  ['CRM sem exigir pessoa', [[SE, '  if (!idDaPessoa(ctx)) {\n', '  if (false) {\n']]],
  ['tela Membros tenta a chave depois do JWT', [[CL, "      body: JSON.stringify({ senha }),\n      auth: 'jwt',\n", '      body: JSON.stringify({ senha }),\n']]],
  ['tela Membros manda password', [[CL, '      body: JSON.stringify({ senha }),\n      auth', '      body: JSON.stringify({ senha, password: senha }),\n      auth']]],
  ['tela CRM pelo comJwt (403 vira "sem acesso")', [[CR, 'await senhaComJwt(`/equipe/membro/${encodeURIComponent(id)}/senha`, senha)', "await comJwt(`/equipe/membro/${encodeURIComponent(id)}/senha`, { method: 'POST', body: JSON.stringify({ senha }) })"]]],
  ['tela CRM esconde a frase do servidor', [[CR, "    throw new Error((corpo as { error?: string }).error || `HTTP ${res.status}`)\n  }\n}\n\nfunction extrair", "    throw new Error(`HTTP ${res.status}`)\n  }\n}\n\nfunction extrair"]]],
  ['tela Membros volta à rota da plataforma', [[UM, 'await arara.redefinirSenhaDoMembro(editUser.id, resetSenha)', 'await fetch(`/v1/users/${editUser.id}/password`)']]],
];

function rodaTudo() { return { r: real(), t: tela() }; }
const base = rodaTudo();
if (base.r.fail !== 0 || base.r.skip !== 0 || base.r.canc !== 0 || !(base.r.pass >= 38)) throw new Error('base real ruim: ' + JSON.stringify(base.r));
if (base.t.fail !== 0 || base.t.pendente || base.t.code !== 0 || !(base.t.pass >= 52)) throw new Error('base tela ruim: ' + JSON.stringify(base.t));
let mortos = 0;
const ruins = [];
for (const [nome, trocas] of M) {
  const originais = new Map();
  let aplicou = true;
  for (const [arq, de, para, marca] of trocas) {
    if (!originais.has(arq)) originais.set(arq, fs.readFileSync(arq, 'utf8'));
    const novo = aplica(fs.readFileSync(arq, 'utf8'), de, para, marca);
    if (novo === null) { aplicou = false; ruins.push(`NÃO APLICOU (${nome}): ${de.slice(0, 70)}`); break; }
    fs.writeFileSync(arq, novo);
  }
  let x;
  try {
    if (aplicou) x = rodaTudo();
  } finally {
    for (const [arq, s] of originais) fs.writeFileSync(arq, s);
  }
  if (!aplicou) continue;
  const morreuReal = x.r.fail > 0 && x.r.pass > 0 && x.r.nome;
  const morreuTela = x.t.fail > 0 && x.t.pass > 0 && x.t.nome && !x.t.pendente;
  if (morreuReal || morreuTela) { mortos += 1; console.log('morto |', nome, '|', morreuReal ? 'real: ' + x.r.nome : '', morreuTela ? 'tela: ' + x.t.nome : ''); }
  else ruins.push('VIVO: ' + nome + ' ' + JSON.stringify(x));
}
const fim = rodaTudo();
const verde = fim.r.fail === 0 && fim.r.pass === base.r.pass && fim.t.fail === 0 && fim.t.pass === base.t.pass;
console.log(`base real ${base.r.pass} · base tela ${base.t.pass} · mutantes ${M.length} · mortos ${mortos} · base no fim: ${verde ? 'verde' : 'RUIM'}`);
for (const x of ruins) console.log(x);
process.exit(ruins.length || !verde ? 1 : 0);
