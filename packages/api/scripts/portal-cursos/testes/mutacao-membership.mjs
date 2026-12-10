// Mutação: troca um trecho (no literal decodificado de cada rota, ou no acesso.ts da tela),
// grava a cópia em $TMPDIR e roda o teste apontando para ela. Tem de morrer em asserção com nome.
//   node packages/api/scripts/portal-cursos/testes/mutacao-membership.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const GEN = path.resolve(AQUI, '../../../src/apps/portal-cursos/routes.generated.ts');
const LIB = path.resolve(AQUI, '../../../../../apps/portal-cursos/src/lib/acesso.ts');
const T_API = path.join(AQUI, 'entrar-pela-membership.test.mjs');
const T_LIB = path.resolve(AQUI, '../../../../../apps/portal-cursos/src/lib/acesso.test.mjs');
const ORIG = { api: fs.readFileSync(GEN, 'utf8'), lib: fs.readFileSync(LIB, 'utf8') };

const COMENTARIO = '  // A plataforma já conferiu o acesso ao app (membership, dono ou admin global).\n  return null;';
const MUTANTES = [
  ['api', 'aceita chave sem pessoa', 'if (!u || !u.id) {', 'if (false) {'],
  ['api', '401 vira 403', 'return ctx.reply.status(401).send({ error: "JWT required (staff only)" });', 'return ctx.reply.status(403).send({ error: "JWT required (staff only)" });'],
  ['api', 'volta a exigir papel global', COMENTARIO, '  var roles = u.roles || [];\n  if (!roles.some(function (r) { return ["support", "developer", "admin", "master"].indexOf(String(r).toLowerCase()) >= 0; })) return ctx.reply.status(403).send({ error: "x" });\n  return null;'],
  ['api', 'exige algum papel global', COMENTARIO, '  if (!(u.roles || []).length) return ctx.reply.status(403).send({ error: "x" });\n  return null;'],
  ['lib', '403 vira ok', "if (status === 401 || status === 403) return 'sem_acesso'", "if (status === 401) return 'sem_acesso'"],
  ['lib', '401 vira erro', "if (status === 401 || status === 403) return 'sem_acesso'", "if (status === 403) return 'sem_acesso'"],
  ['lib', 'erro vira sem acesso', "  return 'erro'\n}\n\ntype Buscar", "  return 'sem_acesso'\n}\n\ntype Buscar"],
  ['lib', '4xx vira ok', 'if (status >= 200 && status < 300) return', 'if (status >= 200 && status < 500 && status !== 401 && status !== 403) return'],
  ['lib', 'rede falhou vira ok', "  } catch {\n    return 'erro'", "  } catch {\n    return 'ok'"],
  ['lib', 'sem token chama', "if (!token) return 'sem_acesso'\n", ''],
  ['lib', 'sem Bearer', 'Authorization: `Bearer ${token}`', 'Authorization: `${token}`'],
];

function mutarApi(texto, de, para) {
  let total = 0;
  const novo = texto.replace(/compileController\(("(?:[^"\\]|\\.)*")\)/g, (m, lit) => {
    const c = JSON.parse(lit);
    const n = c.split(de).length - 1;
    if (!n) return m;
    total += n;
    return 'compileController(' + JSON.stringify(c.split(de).join(para)) + ')';
  });
  return { novo, total };
}

const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'cursos-mut-'));
let mortos = 0; const vivos = []; const naoAplicados = [];
for (const [alvo, nome, de, para] of MUTANTES) {
  let novo, total, env, teste;
  if (alvo === 'api') {
    ({ novo, total } = mutarApi(ORIG.api, de, para));
    env = { CURSOS_GEN: path.join(tmp, 'routes.generated.ts') }; teste = T_API;
    if (total) fs.writeFileSync(env.CURSOS_GEN, novo);
  } else {
    total = ORIG.lib.split(de).length - 1;
    novo = ORIG.lib.split(de).join(para);
    env = { ACESSO_TS: path.join(tmp, 'acesso.ts') }; teste = T_LIB;
    if (total) fs.writeFileSync(env.ACESSO_TS, novo);
  }
  if (!total) { naoAplicados.push(nome); continue; }
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', teste], { env: { ...process.env, ...env }, encoding: 'utf8' });
  const falhas = [...r.stdout.matchAll(/^not ok \d+ - (.+)$/gm)].map((m) => m[1]).filter((n) => !n.endsWith('.mjs'));
  if (r.status !== 0 && falhas.length) { mortos++; console.log(`morto (${total}x) ${nome}  ← ${falhas[0]}`); }
  else { vivos.push(nome); console.log(`VIVO  (${total}x) ${nome}${r.status !== 0 ? ' (falhou sem asserção com nome)' : ''}`); }
}
fs.rmSync(tmp, { recursive: true, force: true });
if (fs.readFileSync(GEN, 'utf8') !== ORIG.api || fs.readFileSync(LIB, 'utf8') !== ORIG.lib) throw new Error('arquivo real mudou');
console.log(`\nmutantes ${MUTANTES.length} · mortos ${mortos} · vivos ${vivos.length} · não aplicados ${naoAplicados.length}${naoAplicados.length ? ': ' + naoAplicados.join(' | ') : ''}`);
process.exit(vivos.length || naoAplicados.length ? 1 : 0);
