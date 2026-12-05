// Mutação de ficha-admin-global-real.test.mjs. Rode numa CÓPIA (altera e restaura os arquivos),
// com o mesmo DATABASE_URL do teste.
//   node scripts/testes/mutacao-ficha-admin-global.mjs   (de packages/api)
// Cada mutante é uma lista de trocas [arquivo, de, para]; `de` tem de aparecer exatamente uma vez.
// Sem mutante, de propósito:
// - `ids.delete(uid)`: sem ele, o id de quem pede entra no laço e é conferido; quem pede que não é
//   admin global não recusa a si mesmo, e quem é admin global já passou antes. Só poupa leituras.
// - PATCH/PUT /Profile/:id em FICHA_PELO_CORPO (ficam no conjunto de propósito): com a linha
//   carregada, `id` do corpo diferente do dono já é 400; igual ao dono, não entra id novo; sem
//   linha, o update dá 404 sem gravar.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const GP = 'src/apps/portal-crm/guarda-permissoes.ts', PA = 'src/lib/pode-agir-sobre.ts', HC = 'src/lib/build-handler-ctx.ts';
function roda() {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-isolation=none', '--test-timeout=300000', '--test-reporter=tap', 'scripts/testes/ficha-admin-global-real.test.mjs'], { encoding: 'utf8', timeout: 1_800_000, killSignal: 'SIGKILL' });
  const n = (k) => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1]);
  return { pass: n('pass'), fail: n('fail'), skip: n('skipped'), canc: n('cancelled'), nome: (r.stdout.match(/^\s*not ok \d+ - (.+)$/m) || [])[1] };
}
const aplica = (s, de, para) => (s.split(de).length === 2 ? s.replace(de, () => para) : null);
const ENVOLVE = '    if (FICHA.has(rota)) handler = fichaDeAdminGlobal(rota, handler)\n';
const SO_ADMIN_LINHA = '    if (SO_ADMIN.has(rota) || FICHA.has(rota)) handler = soAdmin(handler)\n';
// Total exato: 121 da matriz + 12 de dono da ficha + 1 contraste + 3 ehAdminGlobal + 3 guarda + 1 sentinela.
const TOTAL = 141;
const M = [
  ['sem a guarda da ficha', [[GP, ENVOLVE, '']]],
  ['ordem invertida (guarda por fora do soAdmin)', [[GP, ENVOLVE, ''], [GP, SO_ADMIN_LINHA, SO_ADMIN_LINHA + ENVOLVE]]],
  ['46 e 51 sem o soAdmin por fora', [[GP, SO_ADMIN_LINHA, '    if (SO_ADMIN.has(rota)) handler = soAdmin(handler)\n']]],
  ['sem "a ficha não muda de dono"', [[GP, 'if (linha && GRAVA_CORPO_NA_FICHA.has(rota) && corpo.id !== undefined && corpo.id !== dono) {', 'if (false) {']]],
  ['guarda só pela linha carregada', [[GP, '        ids.add(peloCaminho)\n', ''], [GP, '        ids.add(peloCorpo)\n', '']]],
  ['sem carregar a linha do caminho', [[GP, '        if (dono) ids.add(dono)\n        if (linha &&', '        if (linha &&']]],
  ['sem carregar a linha do corpo', [[GP, '        if (dono) ids.add(dono)\n      }\n      ids.delete(uid)', '      }\n      ids.delete(uid)']]],
  ['própria ficha decidida só pela URL', [[GP, "    if (!uid) return ctx.reply.status(401).send({ error: 'Auth necessaria' })\n    const corpo", "    if (!uid) return ctx.reply.status(401).send({ error: 'Auth necessaria' })\n    if ((ctx.params as Record<string, unknown> | undefined)?.id === uid) return handler(ctx)\n    const corpo"]]],
  ['admin global que pede não passa', [[GP, 'if (ids.size > 0 && !(await ehAdminGlobal(uid))) {', 'if (ids.size > 0) {']]],
  ['guarda com falha aberta', [[GP, "    } catch {\n      return ctx.reply.status(503).send({ error: 'Não foi possível conferir a ficha", "    } catch {\n      return handler(ctx)\n      return ctx.reply.status(503).send({ error: 'Não foi possível conferir a ficha"]]],
  ['guarda sem ehAdminGlobal segue', [[GP, "if (!Profile || typeof ehAdminGlobal !== 'function') {", 'if (!Profile) {']]],
  ['ehAdminGlobal com falha aberta', [[PA, "  if (typeof userId !== 'string' || !userId.trim()) return true\n  return ehAdminGlobal", "  if (typeof userId !== 'string' || !userId.trim()) return false\n  return ehAdminGlobal"]]],
  ['ctx.users.ehAdminGlobal sempre não', [[HC, '      return ehAdminGlobalParaGuarda(input.prisma, userId)', '      return false']]],
];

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
  if (r.fail > 0 && r.pass > 0 && r.nome) { mortos += 1; console.log('morto |', nome, '|', r.fail, 'falhas | ex.:', r.nome); }
  else ruins.push('VIVO: ' + nome + ' ' + JSON.stringify(r));
}
const fim = roda();
console.log(`base ${base.pass} · mutantes ${M.length} · mortos ${mortos} · base no fim: ${fim.fail === 0 && fim.pass === base.pass ? 'verde' : 'RUIM'}`);
for (const x of ruins) console.log(x);
process.exit(ruins.length || fim.fail ? 1 : 0);
