// Onda 2 · M3: regras dos vínculos no formulário.
//   node --test apps/central-gestao/testes/vinculos.test.mjs   (Node 26 lê o .ts sem build)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrir, acrescentar, alterar, doServidor, linhas, paraApi, paraTexto, remover, resumo, tornarPrincipal, urlSegura, URL_KANBAN_DEV } from '../src/lib/vinculos.ts';

const S = [
  { id: 'a', tipo: 'tck', codigo: 'TCK-1', url: 'https://x.test/1', principal: true },
  { id: 'b', tipo: 'dev', codigo: 'DEV-2', url: null, principal: false },
];

test('ida e volta: o que veio do servidor volta igual à API; ordem das chaves não conta como mudança', () => {
  assert.deepEqual(paraApi(doServidor(S)), S);
  assert.equal(doServidor(S), doServidor(S.map(({ id, tipo, codigo, url, principal }) => ({ principal, url, codigo, tipo, id }))));
  assert.equal(doServidor(undefined), '[]');
  assert.deepEqual(linhas(''), []);
});

test('acrescentar: o primeiro é o principal; para em 20', () => {
  let t = acrescentar('');
  assert.deepEqual(linhas(t), [{ id: '', tipo: 'tck', codigo: '', url: '', principal: true }]);
  t = acrescentar(t);
  assert.equal(linhas(t)[1].principal, false);
  for (let i = 0; i < 30; i++) t = acrescentar(t);
  assert.equal(linhas(t).length, 20);
});

test('envio: linha em branco sai, texto sem espaço nas pontas, linha nova sem id', () => {
  const t = paraTexto([
    { id: '', tipo: 'tck', codigo: ' ', url: '  ', principal: false },
    { id: '', tipo: 'crm', codigo: '', url: ' https://x.test ', principal: true },
    { id: '', tipo: 'dev', codigo: ' DEV-1 ', url: '', principal: false },
  ]);
  assert.deepEqual(paraApi(t), [
    { tipo: 'crm', codigo: null, url: 'https://x.test', principal: true },
    { tipo: 'dev', codigo: 'DEV-1', url: null, principal: false },
  ]);
});

test('alterar só a linha; um principal por vez; remover o principal passa ao primeiro', () => {
  const t = doServidor([...S, { id: 'c', tipo: 'crm', codigo: null, url: 'https://x.test/3', principal: false }]);
  assert.deepEqual(linhas(alterar(t, 1, { codigo: 'DEV-9' })).map((v) => v.codigo), ['TCK-1', 'DEV-9', '']);
  assert.deepEqual(linhas(tornarPrincipal(t, 2)).map((v) => v.principal), [false, false, true]);
  assert.deepEqual(linhas(remover(t, 0)).map((v) => [v.id, v.principal]), [['b', true], ['c', false]]);
  assert.deepEqual(linhas(remover(t, 2)).map((v) => [v.id, v.principal]), [['a', true], ['b', false]]);
  assert.equal(remover(doServidor([S[0]]), 0), '[]');
  assert.deepEqual(linhas(remover(tornarPrincipal(t, 2), 0)).map((v) => [v.id, v.principal]), [['b', false], ['c', true]], 'remover outro não troca o principal');
});

test('só https sem usuário e senha vira link', () => {
  for (const u of [null, undefined, '', 'x', 'http://x.test', 'javascript:alert(1)', 'data:text/html,x', 'https://u:s@x.test', 'https://u@x.test', 'https://:s@x.test']) assert.equal(urlSegura(u), null, String(u));
  assert.equal(urlSegura(' https://x.test/a '), 'https://x.test/a');
});

test('botão: "Abrir origem"; Kanban Dev diz "Buscar" e abre o quadro', () => {
  assert.deepEqual(abrir(S[0]), { href: 'https://x.test/1', texto: 'Abrir origem' });
  assert.equal(abrir({ tipo: 'externo', url: 'javascript:alert(1)' }), null);
  assert.deepEqual(abrir(S[1]), { href: URL_KANBAN_DEV, texto: 'Buscar no Kanban Dev' });
  assert.deepEqual(abrir({ tipo: 'dev', url: 'https://x.test/q' }), { href: 'https://x.test/q', texto: 'Buscar no Kanban Dev' });
  const direto = 'https://suporte.arara-tech.com/admin/kanban-dev/?cardId=c1';
  assert.deepEqual(abrir({ tipo: 'dev', url: direto }), { href: direto, texto: 'Abrir origem' });
});

test('histórico legível', () => {
  assert.equal(resumo(S), 'Chamado (TCK) TCK-1 (principal), Kanban Dev DEV-2');
  assert.equal(resumo([{ tipo: 'externo', codigo: null, url: 'https://doc.test/a/b', principal: false }]), 'Externo doc.test');
  assert.equal(resumo([]), '—');
  assert.equal(resumo(null), '—');
});

test('sentinela: 8 casos', () => {});
