// Mutação de quem-redefine-senha-real.test.mjs. Rode numa CÓPIA (altera e restaura os arquivos), com o
// mesmo DATABASE_URL do teste.
//   node mutacao-quem-redefine-senha.mjs   (de packages/api)
// Cada mutante é uma lista de trocas [arquivo, de, para, marca?]. Com `marca`, a troca vale só no literal
// do handler daquela rota, no texto codificado (os dois estilos de acento são tentados); `de` tem de
// aparecer exatamente uma vez no alvo.
// Sem mutante, de propósito: papéis vindos de `input.user.roles` (o núcleo não os recebe; o teste
// "papéis falsos no user" cobre a entrada).
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const N = 'src/lib/pode-agir-sobre.ts', B = 'src/lib/build-handler-ctx.ts';
const H = 'src/apps/portal-horas/routes.generated.ts', S = 'src/apps/portal-suporte/routes.generated.ts';
function roda() {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-isolation=none', '--test-timeout=300000', '--test-reporter=tap', 'scripts/testes/quem-redefine-senha-real.test.mjs'], { encoding: 'utf8', timeout: 1_800_000, killSignal: 'SIGKILL' });
  const n = (k) => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1]);
  return { pass: n('pass'), fail: n('fail'), skip: n('skipped'), canc: n('cancelled'), nome: (r.stdout.match(/^\s*not ok \d+ - (.+)$/m) || [])[1] };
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
  ['chave conta como pessoa', [[N, "  if ('type' in u) return null\n", '']]],
  ['o próprio não passa', [[N, '    if (quemPede === alvo) return true\n', '']]],
  ['admin global não passa', [[N, '    if (await ehAdminGlobal(prisma, quemPede)) return true\n', '']]],
  ['developer conta como admin global', [[N, "new Set(['admin', 'master'])", "new Set(['admin', 'master', 'developer'])"]]],
  ['papel global sem normalizar', [[N, 'l.role.name.trim().toLowerCase()', 'l.role.name']]],
  ['alvo admin global sem proteção', [[N, '    if (await ehAdminGlobal(prisma, alvo)) return false\n', '']]],
  ['app que chama não é descontado', [[N, '    deFora.delete(appQueChama)\n', '']]],
  ['alvo sem app de fora é recusado', [[N, '    if (deFora.size === 0) return true\n', '    if (deFora.size === 0) return false\n']]],
  ['qualquer membership administra', [[N, ".filter((m) => hasRole([m.role], 'admin'))", '.filter(() => true)']]],
  ['membership só com papel cru admin', [[N, "hasRole([m.role], 'admin')", "m.role === 'admin'"]]],
  ['dono não administra', [[N, '      ...meus.map((a) => a.id),\n', '']]],
  ['basta administrar um dos apps', [[N, 'return ids.every((id) => administrados.has(id))', 'return ids.some((id) => administrados.has(id))']]],
  ['erro libera', [[N, '  } catch {\n    return false\n  }\n}\n\n/**', '  } catch {\n    return true\n  }\n}\n\n/**']]],
  ['próprio telefone sempre pode', [[N, 'if (quemPede === alvoId.trim()) return await ehAdminGlobal(prisma, quemPede)', 'if (quemPede === alvoId.trim()) return true']]],
  ['quem pede lido na hora', [[B, '      return podeAgirSobre(input.prisma, quemPede, appQueChama, alvoId)\n', '      return podeAgirSobre(input.prisma, quemPedeDe(input.user), appQueChama, alvoId)\n']]],
  ['app vindo do argumento', [[B, '    async podeAgirSobre(alvoId: string) {\n      return podeAgirSobre(input.prisma, quemPede, appQueChama, alvoId)', '    async podeAgirSobre(alvoId: string, app?: string) {\n      return podeAgirSobre(input.prisma, quemPede, app || appQueChama, alvoId)']]],
  ['setPassword sem a regra', [[B, "      if (!(await podeAgirSobre(input.prisma, quemPede, appQueChama, userId))) {\n        throw new Error('users.setPassword: not allowed')\n      }\n", '']]],
  ['Horas POST: recusa vira 400', [[H, 'status: 403,', 'status: 400,', '81 users POST /users']]],
  ['Horas PATCH: recusa vira 400', [[H, 'status: 403,', 'status: 400,', '80 users PATCH /users/:id']]],
  ['490b sem a conferência no início', [[S, '  if (!_ehOProprio) {\n    var _alcance', '  if (false) {\n    var _alcance', '490b profiles POST /admin/membros']]],
  ['490b próprio telefone livre', [[S, 'if (_ehOProprio && tel && tel !==', 'if (false && _ehOProprio && tel && tel !==', '490b profiles POST /admin/membros']]],
  ['286 sem conferir o telefone', [[S, 'if (_foneAtual && _soDigitos(_corpo.phone) !== _soDigitos(_foneAtual.phone)) {', 'if (false) {', '286 profiles PUT /profiles/:id']]],
  ['286 compara sem tirar a máscara', [[S, 'if (_foneAtual && _soDigitos(_corpo.phone) !== _soDigitos(_foneAtual.phone)) {', 'if (_foneAtual && String(_corpo.phone) !== String(_foneAtual.phone)) {', '286 profiles PUT /profiles/:id']]],
  ['286 usa podeAgirSobre para o próprio', [[S, 'ctx.users.podeGravarTelefone === "function" && (await ctx.users.podeGravarTelefone(_contaDoAlvo))', 'ctx.users.podeAgirSobre === "function" && (await ctx.users.podeAgirSobre(_contaDoAlvo))', '286 profiles PUT /profiles/:id']]],
  ['286 alvo pelo id da URL', [[S, 'var _contaDoAlvo = String(_foneAtual.id || "");', 'var _contaDoAlvo = String(id);', '286 profiles PUT /profiles/:id']]],
];

const base = roda();
if (base.fail !== 0 || base.skip !== 0 || base.canc !== 0 || !(base.pass >= 46)) throw new Error('base ruim: ' + JSON.stringify(base));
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
