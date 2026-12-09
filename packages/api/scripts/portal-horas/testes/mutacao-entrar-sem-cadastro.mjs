// Mutação da fatia "entrar no Horas sem cadastro".
// Cada mutante muda UM trecho (no literal do GET /users/me, decodificado e
// recodificado, ou num arquivo da tela), confere que aplicou exatamente uma vez,
// roda o teste e exige falha numa asserção com nome. Restaura byte a byte.
// node scripts/portal-horas/testes/mutacao-entrar-sem-cadastro.mjs   (de packages/api)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const API = path.resolve(aqui, '../../..');
const RAIZ = path.resolve(API, '../..');
const GEN = path.join(API, 'src/apps/portal-horas/routes.generated.ts');
const T_API = path.join(aqui, 'entrar-sem-cadastro.test.mjs');
const T_TELA = path.join(RAIZ, 'apps/portal-horas/src/lib/cadastro-incompleto.test.mjs');
const ARARA = path.join(RAIZ, 'apps/portal-horas/src/lib/arara.ts');
const FIN = path.join(RAIZ, 'apps/portal-horas/src/pages/Finance.jsx');
const HELP = path.join(RAIZ, 'apps/portal-horas/src/lib/cadastro-incompleto.js');

const MIN = "data: { id: String(requester.id), role: 'user', active: true, cadastro_incompleto: true },";

const mutantes = [
  // [nome, alvo, de, para, teste, asserção esperada]
  ['volta o 404', 'me', "if (!self) {\n    return ctx.reply.send({", "if (!self) {\n    return ctx.reply.status(404).send({", T_API, 'sem cadastro: status 200'],
  ['papel admin', 'me', MIN, MIN.replace("role: 'user'", "role: 'admin'"), T_API, 'sem cadastro: papel user'],
  ['papel do token', 'me', MIN, MIN.replace("role: 'user'", "role: (requester.roles || [])[0] || 'user'"), T_API, 'admin global continua user'],
  ['grava no GET', 'me', "if (!self) {\n", "if (!self) {\n    await Profile.create({ id: String(requester.id), role: 'user' });\n", T_API, 'sem cadastro: nenhuma gravação'],
  ['sem a marca', 'me', MIN, MIN.replace(', cadastro_incompleto: true', ''), T_API, 'sem cadastro: marca cadastro_incompleto'],
  ['campo de tarifa', 'me', MIN, MIN.replace('active: true,', 'active: true, hourly_rate: 0,'), T_API, 'sem cadastro: só os campos mínimos'],
  ['sem conferir a pessoa', 'me', "if (!requester || !requester.id) {", "if (!requester) {", T_API, 'sem pessoa: 401'],
  ['marca no perfil gravado', 'me', "return ctx.reply.send({ data: self });", "return ctx.reply.send({ data: Object.assign({}, self, { cadastro_incompleto: true }) });", T_API, 'com cadastro: o perfil gravado, inalterado'],
  ['tela: marca não chega', ARARA, 'cadastroIncompleto: appUser?.cadastro_incompleto === true,', 'cadastroIncompleto: false,', T_TELA, 'arara.ts: mapeamento'],
  ['tela: aceita marca não booleana', HELP, "return user?.cadastroIncompleto === true;", "return !!user?.cadastroIncompleto;", T_TELA, 'marca: falso para'],
  ['tela: pede o financeiro mesmo assim', FIN, "    if (semCadastro) {\n", "    if (false) {\n", T_TELA, 'Finance: saída e pedido presentes'],
  ['tela: fechamento sem cadastro', FIN, '{!semCadastro && (\n        <FechamentoMes', '{true && (\n        <FechamentoMes', T_TELA, 'Finance: FechamentoMes só com cadastro'],
  ['tela: sem o aviso', FIN, '{semCadastro && (', '{false && (', T_TELA, 'Finance: aviso renderizado'],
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
    if (n !== 1) throw new Error(`trecho aparece ${n} vezes no literal`);
    fs.writeFileSync(GEN, txt.slice(0, a) + JSON.stringify(codigo.replace(de, para)) + txt.slice(b));
    return { arq: GEN, orig: txt };
  }
  const orig = fs.readFileSync(alvo, 'utf8');
  const n = orig.split(de).length - 1;
  if (n !== 1) throw new Error(`trecho aparece ${n} vezes em ${path.basename(alvo)}`);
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

// A base tem de passar antes.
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
