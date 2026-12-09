// Perfil mínimo do GET /users/me (tem a entrada no Horas, sem cadastro):
// a marca chega à tela e o Financeiro mostra o aviso em vez de pedir dados.
// node --test src/lib/cadastro-incompleto.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AVISO_CADASTRO_INCOMPLETO, cadastroIncompleto } from './cadastro-incompleto.js';

const aqui = path.dirname(fileURLToPath(import.meta.url));
/** Código sem comentários: o comentário que explica a correção não pode contar como código. */
function semComentarios(f) {
  return fs
    .readFileSync(path.join(aqui, f), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}
function umaVez(texto, trecho, nome) {
  assert.equal(texto.split(trecho).length - 1, 1, `${nome}: aparece exatamente uma vez`);
}

test('cadastroIncompleto: só com a marca true', () => {
  assert.equal(cadastroIncompleto({ cadastroIncompleto: true }), true, 'marca: true');
  for (const u of [null, undefined, {}, { cadastroIncompleto: false }, { cadastroIncompleto: 'true' }, { cadastro_incompleto: true }]) {
    assert.equal(cadastroIncompleto(u), false, `marca: falso para ${JSON.stringify(u)}`);
  }
});

test('aviso: diz onde completar o cadastro', () => {
  assert.match(AVISO_CADASTRO_INCOMPLETO, /Usuários/, 'aviso: cita a tela Usuários');
});

test('arara.ts: leva cadastro_incompleto do /users/me para user.cadastroIncompleto', () => {
  const s = semComentarios('arara.ts');
  umaVez(s, 'cadastroIncompleto: appUser?.cadastro_incompleto === true,', 'arara.ts: mapeamento');
});

test('Finance: sem cadastro, sai antes de pedir o financeiro e mostra o aviso', () => {
  const s = semComentarios('../pages/Finance.jsx');
  umaVez(s, 'const semCadastro = cadastroIncompleto(user);', 'Finance: semCadastro');
  const saida = s.indexOf('if (semCadastro) {');
  const pedido = s.indexOf("api.get('/api/finance/investment-calculator'");
  assert.ok(saida > 0 && pedido > 0, 'Finance: saída e pedido presentes');
  assert.ok(saida < pedido, 'Finance: a saída vem antes do pedido');
  const bloco = s.slice(saida, s.indexOf('(async () => {', saida));
  assert.match(bloco, /return\s*\(\)\s*=>/, 'Finance: a saída retorna antes do pedido');
  umaVez(s, "}, [month, isAdmin, recarga, semCadastro]);", 'Finance: semCadastro nas dependências');
  umaVez(s, '{semCadastro && (', 'Finance: aviso renderizado');
  // O FechamentoMes lê /month-closures/:mes, que recusa quem não tem cadastro.
  umaVez(s, '<FechamentoMes ', 'Finance: um FechamentoMes');
  const fm = s.indexOf('<FechamentoMes ');
  assert.match(s.slice(fm - 40, fm), /\{!semCadastro && \(\s*$/, 'Finance: FechamentoMes só com cadastro');
});
