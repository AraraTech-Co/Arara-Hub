// Mutação da fatia "custo das horas na Central de Gestão".
// Cada mutante muda UM trecho na FONTE legível (rota do Horas ou resumo da Central), regera o
// routes.generated.ts pelo gerador do próprio app, roda as duas suítes e exige falha numa
// asserção com nome. Depois restaura fonte e gerado byte a byte.
//   node packages/api/scripts/portal-horas/testes/mutacao-custo-gestao.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = path.resolve(aqui, '../..');
const API = path.resolve(SCRIPTS, '..');
const ALVOS = {
  horas: {
    fonte: path.join(SCRIPTS, 'portal-horas/finance-resumo-gestao-controller.js'),
    gerado: path.join(API, 'src/apps/portal-horas/routes.generated.ts'),
    gerar: [path.join(SCRIPTS, 'portal-horas/gerar-finance-resumo-gestao.mjs')],
  },
  central: {
    fonte: path.join(SCRIPTS, 'central-gestao/resumo-controller.js'),
    gerado: path.join(API, 'src/apps/central-gestao/routes.generated.ts'),
    gerar: [path.join(SCRIPTS, 'central-gestao/gerar-rotas.mjs')],
  },
};
const TESTES = [
  path.join(aqui, 'finance-resumo-gestao.test.mjs'),
  path.join(SCRIPTS, 'central-gestao/testes/resumo-fontes.test.mjs'),
  path.join(SCRIPTS, 'central-gestao/testes/resumo.test.mjs'),
];

// Equivalente, provado pela leitura do finance-controller.js e por isso fora da lista:
// - `cap.status !== 200 ||` no wrapper: toda saída do Financeiro com status diferente de 200 manda
//   só `{ error }`, sem `totals`; o `!t` seguinte já recusa. Fica como defesa caso isso mude.
// - `ok &&` no `detail` do `ind()` da Central: a contagem de analistas só existe quando o Horas
//   respondeu completo (`rh.corpo`), e aí o estado já é "ok". Fica como defesa.
const H = 'horas';
const C = 'central';
const mutantes = [
  // Rota do Horas
  [H, 'aceita sem pessoa', "if (!requester || !requester.id) {\n    return ctx.reply.status(401)", "if (false) {\n    return ctx.reply.status(401)"],
  [H, 'aceita mês inválido', "if (typeof month !== 'string' || !/^\\d{4}-(0[1-9]|1[0-2])$/.test(month)) {", 'if (typeof month !== \'string\') {'],
  [H, 'perfil comum passa', "  if (!gestor) return ctx.reply.status(403).send({ error: 'Admin only' });\n", ''],
  [H, 'gestor não conta', ' || profile.manager_role || profile.managerRole', ''],
  [H, 'perfil admin não conta', "profile.role === 'admin' || ", ''],
  [H, 'sem authorization segue', "  if (!auth) return ctx.reply.status(403).send({ error: 'fora_da_central' });\n", ''],
  [H, 'não consulta a Central', "  if (rc.status === 401 || rc.status === 403) return ctx.reply.status(403).send({ error: 'fora_da_central' });\n  if (rc.status !== 200)", '  if (false)'],
  [H, '403 da Central vira 503', "if (rc.status === 401 || rc.status === 403) return ctx.reply.status(403)", "if (rc.status === 401 || rc.status === 403) return ctx.reply.status(503)"],
  [H, '401 da Central não recusa', 'rc.status === 401 || rc.status === 403', 'rc.status === 403'],
  [H, 'outro status da Central passa', "  if (rc.status !== 200) return ctx.reply.status(503).send({ error: 'central_indisponivel' });\n", ''],
  [H, 'falha de rede vira 403', "  } catch (e) {\n    return ctx.reply.status(503).send({ error: 'central_indisponivel' });\n  }\n  if (!rc", "  } catch (e) {\n    return ctx.reply.status(403).send({ error: 'central_indisponivel' });\n  }\n  if (!rc"],
  [H, '/me de outro lugar', "BASE + '/v1/r/central-gestao/me'", "BASE + '/v1/r/central-gestao/membros'"],
  [H, 'não repassa o JWT', 'headers: { authorization: auth,', 'headers: {'],
  [H, 'visão do próprio usuário', "roles: ['admin'] };", 'roles: requester.roles || [] };'],
  [H, 'extras sem prontidão/backup', 'custo_extras: t.incrementalTotal,', 'custo_extras: t.extraAndAttendanceValue,'],
  [H, 'total trocado pelo base', 'custo_total: t.totalCost,', 'custo_total: t.basePayment,'],
  [H, 'exceção do Financeiro vaza', "  } catch (e) {\n    return ctx.reply.status(503).send({ error: 'leitura_incompleta' });\n  }\n  var t", "  } catch (e) {\n    throw e;\n  }\n  var t"],
  [H, 'congelado sempre falso', 'congelado: !!cap.body.congelado,', 'congelado: false,'],
  [H, 'devolve as linhas', '    congelado: !!cap.body.congelado,\n', '    congelado: !!cap.body.congelado,\n    rows: cap.body.rows,\n'],
  // Resumo da Central
  [C, 'título antigo', "label: 'Tickets de Suporte',", "label: 'Tickets',"],
  [C, 'card de analistas volta', "      hInd(rh.corpo && hc.avg_approved_minutes_per_analyst == null", "      hInd({ key: 'horas.analistas', label: 'Analistas', unit: 'pessoas', valor: hc.analysts, universo: 'x' }),\n      hInd(rh.corpo && hc.avg_approved_minutes_per_analyst == null"],
  [C, 'média sem a contagem', "detalhe: typeof hc.analysts === 'number' ? (hc.analysts === 1 ? '1 analista' : hc.analysts + ' analistas') : undefined,", ''],
  [C, 'contagem com o número errado', "hc.analysts + ' analistas'", "(hc.analysts - 1) + ' analistas'"],
  [C, 'não consulta o custo', "    consultar('/v1/r/portal-horas/finance/resumo-gestao?month=' + mes),\n", "    Promise.resolve({ corpo: null, motivo: 'fonte_nao_configurada' }),\n"],
  [C, 'custo extras com o total', "valor: fc.custo_extras,", 'valor: fc.custo_total,'],
  [C, 'custo total com o extras', "valor: fc.custo_total,", 'valor: fc.custo_extras,'],
  [C, 'custo com o estado das horas', "    o.state = fEstado;\n    o.reason = rf.motivo;\n", "    o.state = hEstado;\n    o.reason = rh.motivo;\n"],
  [C, 'custo em minutos', "label: 'Custo total', unit: 'BRL'", "label: 'Custo total', unit: 'minutos'"],
];

function roda(teste) {
  try {
    execFileSync(process.execPath, ['--test', teste], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, CG_SEM_PG: '1' } });
    return { falhou: false, saida: '' };
  } catch (e) {
    return { falhou: true, saida: String(e.stdout || '') + String(e.stderr || '') };
  }
}
function gerar(alvo) {
  execFileSync(process.execPath, alvo.gerar, { stdio: 'pipe' });
}

const ORIG = Object.fromEntries(Object.entries(ALVOS).map(([k, a]) => [k, { fonte: fs.readFileSync(a.fonte, 'utf8'), gerado: fs.readFileSync(a.gerado, 'utf8') }]));
for (const t of TESTES) if (roda(t).falhou) { console.error('BASE FALHA em', path.basename(t)); process.exit(2); }

let mortos = 0;
const vivos = [];
for (const [onde, nome, de, para] of mutantes) {
  const a = ALVOS[onde];
  const n = ORIG[onde].fonte.split(de).length - 1;
  if (n !== 1) { vivos.push(`${nome} (trecho aparece ${n} vezes)`); console.log(`NÃO APLICOU ${nome}`); continue; }
  try {
    fs.writeFileSync(a.fonte, ORIG[onde].fonte.replace(de, para));
    gerar(a);
    if (fs.readFileSync(a.gerado, 'utf8') === ORIG[onde].gerado) throw new Error('o gerado não mudou: ' + nome);
    let morto = null;
    for (const t of TESTES) {
      const r = roda(t);
      const m = r.saida.match(/^not ok \d+ - (.+)$/m) || r.saida.match(/^✖ (.+?) \(\d/m);
      if (r.falhou && /AssertionError|ERR_ASSERTION/.test(r.saida) && m) { morto = `${path.basename(t)}: ${m[1]}`; break; }
    }
    if (morto) { mortos += 1; console.log(`morto  ${nome}  ← ${morto}`); }
    else { vivos.push(nome); console.log(`VIVO   ${nome}`); }
  } finally {
    fs.writeFileSync(a.fonte, ORIG[onde].fonte);
    fs.writeFileSync(a.gerado, ORIG[onde].gerado);
  }
}
for (const [k, a] of Object.entries(ALVOS)) {
  if (fs.readFileSync(a.fonte, 'utf8') !== ORIG[k].fonte || fs.readFileSync(a.gerado, 'utf8') !== ORIG[k].gerado) throw new Error('restauração falhou: ' + k);
}
console.log(`\nmutantes: ${mutantes.length} · mortos: ${mortos} · vivos: ${vivos.length}`);
if (vivos.length) console.log('VIVOS: ' + vivos.join(' | '));
process.exit(vivos.length ? 1 : 0);
