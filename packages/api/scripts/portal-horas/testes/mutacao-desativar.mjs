// Mutação da fatia "desativar tira a entrada" do Gestão de Horas.
// Cada mutante muda UM trecho (no literal do GET /users/me, decodificado e
// recodificado, ou num arquivo da tela), confere que aplicou exatamente uma vez,
// roda o teste e exige falha numa asserção com nome. Restaura byte a byte.
// node scripts/portal-horas/testes/mutacao-desativar.mjs   (de packages/api)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const API = path.resolve(aqui, '../../..');
const RAIZ = path.resolve(API, '../..');
const GEN = path.join(API, 'src/apps/portal-horas/routes.generated.ts');
const T_API = path.join(aqui, 'desativado-barrado.test.mjs');
const T_TELA = path.join(RAIZ, 'apps/portal-horas/src/lib/desativar-usuario.test.mjs');
const LIB = path.join(RAIZ, 'apps/portal-horas/src/lib/desativar-usuario.js');
const USERS = path.join(RAIZ, 'apps/portal-horas/src/pages/Users.jsx');

const mutantes = [
  // [nome, alvo, de, para, teste, asserção esperada]
  ['servidor: desativado entra', 'me', 'if (self.active === false) {', 'if (false) {', T_API, 'desativado: status 403'],
  ['servidor: sem o campo active barra', 'me', 'if (self.active === false) {', 'if (!self.active) {', T_API, 'ativo: status 200'],
  ['servidor: 403 devolve o perfil', 'me', "error: 'cadastro_desativado',", "error: 'cadastro_desativado', data: self,", T_API, 'desativado: não devolve o perfil'],
  ['tela: grava antes de tirar', LIB, "  // 1) tira a entrada.", "  await api.gravarAtivo(alvo.id, false);\n  // 1) tira a entrada.", T_TELA, 'desativar: ordem fechada'],
  ['tela: ignora falha ao tirar', LIB, "    if (st !== 404 && !(st >= 200 && st < 300)) {", "    if (false) {", T_TELA, 'tirar 500: lança tirar_falhou'],
  ['tela: 404 no DELETE vira falha', LIB, "    if (st !== 404 && !(st >= 200 && st < 300)) {", "    if (!(st >= 200 && st < 300)) {", T_TELA, 'DELETE 404'],
  ['tela: sem confirmação de admin', LIB, "if (papel !== null && papel !== PAPEL_DE_ENTRADA && !confirmado) {", "if (false) {", T_TELA, 'admin: pede confirmação'],
  ['tela: desativa a si mesmo', LIB, "  if (String(alvo.id) === String(eu.id)) {", "  if (false) {", T_TELA, 'a si mesmo'],
  ['tela: sem aviso de dono', LIB, "aviso: dono && String(dono) === String(alvo.id) ? AVISO_DONO : null", "aviso: null", T_TELA, 'dono: aviso'],
  ['tela: reativar devolve antes de gravar', LIB, "export async function reativarUsuario(api, alvo) {\n", "export async function reativarUsuario(api, alvo) {\n  await api.dar(alvo.id, PAPEL_DE_ENTRADA);\n", T_TELA, 'reativar: ordem fechada'],
  ['tela: reativar regrava membro', LIB, "  if (papel !== null) return { feito: true, jaEraMembro: true };", "", T_TELA, 'reativar membro: sem POST'],
  ['tela: 403 da lista vira indisponível', LIB, "  if (r && r.status === 403) throw erro(`${quando}${MSG_PLATAFORMA_403}`, 'plataforma_403');", "", T_TELA, 'plataforma 403 na lista'],
  ['tela: reativa como admin', LIB, "    st = await api.dar(alvo.id, PAPEL_DE_ENTRADA);", "    st = await api.dar(alvo.id, 'admin');", T_TELA, 'reativar: ordem fechada'],
  ['tela: Users reativa sem a lib', USERS, "const r = await reativarUsuario(apiEntrada(), u);", "const r = (await api.patch(`/api/users/${u.id}`, { active: true }), { jaEraMembro: true });", T_TELA, 'Users: reativar pela lib'],
];

function litDoMe(txt) {
  const cab = txt.indexOf('path: "/users/me"');
  if (cab < 0) throw new Error('rota /users/me não achada');
  const i = txt.indexOf('compileController("', cab);
  const a = i + 'compileController('.length;
  const fimLinha = txt.indexOf('\n', a);
  const b = txt.lastIndexOf(')', fimLinha);
  return { a, b, codigo: JSON.parse(txt.slice(a, b)) };
}

function aplica(alvo, de, para) {
  if (alvo === 'me') {
    const txt = fs.readFileSync(GEN, 'utf8');
    const { a, b, codigo } = litDoMe(txt);
    const n = codigo.split(de).length - 1;
    if (n !== 1) throw new Error(`trecho aparece ${n} vezes no literal: ${de}`);
    fs.writeFileSync(GEN, txt.slice(0, a) + JSON.stringify(codigo.replace(de, para)) + txt.slice(b));
    return { arq: GEN, orig: txt };
  }
  const orig = fs.readFileSync(alvo, 'utf8');
  const n = orig.split(de).length - 1;
  if (n !== 1) throw new Error(`trecho aparece ${n} vezes em ${path.basename(alvo)}: ${de}`);
  fs.writeFileSync(alvo, orig.replace(de, para));
  return { arq: alvo, orig };
}

function roda(teste) {
  try {
    execFileSync(process.execPath, ['--test', teste], { encoding: 'utf8', stdio: 'pipe' });
    return { falhou: false, saida: '' };
  } catch (e) {
    return { falhou: true, saida: String(e.stdout || '') + String(e.stderr || '') };
  }
}

for (const t of [T_API, T_TELA]) {
  if (roda(t).falhou) {
    console.error('BASE FALHA em', path.basename(t));
    process.exit(2);
  }
}

let mortos = 0;
const vivos = [];
for (const [nome, alvo, de, para, teste, esperado] of mutantes) {
  const { arq, orig } = aplica(alvo, de, para);
  try {
    const r = roda(teste);
    const morreuCerto = r.falhou && r.saida.includes(esperado) && /AssertionError/.test(r.saida);
    if (morreuCerto) mortos += 1;
    else vivos.push(`${nome} (${r.falhou ? 'falhou sem a asserção esperada' : 'passou'})`);
    console.log(`${morreuCerto ? 'morto' : 'VIVO '}  ${nome}`);
  } finally {
    fs.writeFileSync(arq, orig);
    if (fs.readFileSync(arq, 'utf8') !== orig) throw new Error(`restauração falhou em ${arq}`);
  }
}
console.log(`\nmutantes mortos: ${mortos}/${mutantes.length}`);
if (vivos.length) {
  console.log('vivos:\n- ' + vivos.join('\n- '));
  process.exit(1);
}
