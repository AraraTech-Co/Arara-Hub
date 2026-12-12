// Onda 2 · M3: vínculos do cartão (chamado, Kanban Dev, projeto, documento, CRM, horas, externo).
//   CG_SEM_PG=1 node --test packages/api/scripts/central-gestao/testes/vinculos.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mundo, A, ESTRANHO } from './_camada.mjs';

const PLAT = [{ id: A, name: 'Pessoa A' }, { id: ESTRANHO, name: 'Zélia Sem Cadastro' }];
const U = 'https://suporte.exemplo.test/t/';
const novo = (w, body) => w.chamar('POST', '/cartoes', { body: { chave_criacao: 'chave-v-' + Math.random().toString(36).slice(2, 10), titulo: 'T', ...body } });
const editar = (w, c, body, extra = {}) => w.chamar('PATCH', '/cartoes/:id', { ...extra, params: { id: c.id }, body: { versao: c.versao, ...body } });
const ultimoEvento = (w) => w.models.CartaoEvento.chamadas.create.at(-1);
const semId = (l) => l.map(({ id, ...r }) => r);

test('criar com vínculos: campos conhecidos, ordem fixa, id do servidor e evento', async () => {
  const w = mundo({ plataforma: PLAT });
  const r = await novo(w, { vinculos: [
    { tipo: 'tck', codigo: '  TCK-12 ', url: U + '12', dono: 'x', id: 'inventado' },
    { tipo: 'dev', codigo: 'DEV-7', url: '', principal: true },
    { tipo: 'externo', url: 'https://exemplo.test/doc' },
  ] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const v = r.body.cartao.vinculos;
  assert.deepEqual(semId(v), [
    { tipo: 'tck', codigo: 'TCK-12', url: U + '12', principal: false },
    { tipo: 'dev', codigo: 'DEV-7', url: null, principal: true },
    { tipo: 'externo', codigo: null, url: 'https://exemplo.test/doc', principal: false },
  ]);
  assert.deepEqual(Object.keys(v[0]), ['id', 'tipo', 'codigo', 'url', 'principal']);
  assert.equal(new Set(v.map((x) => x.id)).size, 3);
  assert.ok(v.every((x) => /^[0-9a-f-]{36}$/.test(x.id)), 'id desconhecido não é aceito do corpo');
  assert.deepEqual(w.models.Cartao.linhas[0].data.vinculos, v, 'gravou o que respondeu');
  assert.deepEqual(ultimoEvento(w).depois.vinculos, v);
});

test('sem vínculos: lista vazia; null limpa', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, {})).body.cartao;
  assert.deepEqual(c.vinculos, []);
  const com = (await editar(w, c, { vinculos: [{ tipo: 'crm', url: U }] })).body.cartao;
  assert.equal(com.vinculos.length, 1);
  const sem = await editar(w, com, { vinculos: null });
  assert.equal(sem.status, 200);
  assert.deepEqual(sem.body.cartao.vinculos, []);
});

test('principal: sem escolha vira o primeiro; dois → 400', async () => {
  const w = mundo({ plataforma: PLAT });
  const r = await novo(w, { vinculos: [{ tipo: 'tck', url: U + 1 }, { tipo: 'tck', url: U + 2 }] });
  assert.deepEqual(r.body.cartao.vinculos.map((v) => v.principal), [true, false]);
  const antes = w.gravacoes();
  const r2 = await novo(w, { vinculos: [{ tipo: 'tck', url: U + 1, principal: true }, { tipo: 'tck', url: U + 2, principal: true }] });
  assert.equal(r2.status, 400);
  assert.equal(r2.body.mensagem, 'Só um vínculo pode ser o principal.');
  assert.equal(w.gravacoes(), antes);
});

const RUINS = [
  ['não é lista', { tipo: 'tck', url: U }, 'Vínculos devem ser uma lista.'],
  ['item texto', ['x'], 'Vínculo 1 inválido.'],
  ['item nulo', [null], 'Vínculo 1 inválido.'],
  ['item lista', [[]], 'Vínculo 1 inválido.'],
  ['sem tipo', [{ url: U }], 'Vínculo 1: escolha o tipo.'],
  ['tipo fora da lista', [{ tipo: 'jira', url: U }], 'Vínculo 1: escolha o tipo.'],
  ['tipo herdado', [{ tipo: 'constructor', url: U }], 'Vínculo 1: escolha o tipo.'],
  ['sem link', [{ tipo: 'tck', codigo: 'TCK-1' }], 'Vínculo 1: informe o link.'],
  ['dev sem código', [{ tipo: 'dev', url: U }], 'Vínculo 1: informe o código do Kanban Dev.'],
  ['http', [{ tipo: 'tck', url: U }, { tipo: 'crm', url: 'http://exemplo.test/' }], 'Vínculo 2: o link deve ser um endereço https://.'],
  ['javascript', [{ tipo: 'externo', url: 'javascript:alert(1)' }], 'Vínculo 1: o link deve ser um endereço https://.'],
  ['usuário e senha', [{ tipo: 'externo', url: 'https://u:s@exemplo.test/' }], 'Vínculo 1: o link não pode ter usuário ou senha no endereço.'],
  ['link não texto', [{ tipo: 'externo', url: { a: 1 } }], 'Vínculo 1: o link deve ser texto.'],
  ['dev com link ruim', [{ tipo: 'dev', codigo: 'DEV-1', url: 'ftp://exemplo.test' }], 'Vínculo 1: o link deve ser um endereço https://.'],
  ['código longo', [{ tipo: 'tck', codigo: 'x'.repeat(61), url: U }], 'Vínculo 1: código passa de 60 caracteres.'],
  ['código não texto', [{ tipo: 'tck', codigo: 12, url: U }], 'Vínculo 1: código deve ser texto.'],
  ['principal não booleano', [{ tipo: 'tck', url: U, principal: 'sim' }], 'Vínculo 1: principal inválido.'],
  ['tipo + código repetido', [{ tipo: 'tck', codigo: 'TCK-1', url: U + 1 }, { tipo: 'tck', codigo: 'tck-1', url: U + 2 }], 'Vínculo 2: repetido neste cartão.'],
  ['mesmo link sem código', [{ tipo: 'externo', url: U }, { tipo: 'externo', url: U }], 'Vínculo 2: repetido neste cartão.'],
];
test('vínculo inválido → 400 com a posição, sem gravar (criar e editar)', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, {})).body.cartao;
  const antes = w.gravacoes();
  for (const [nome, vinculos, msg] of RUINS) {
    for (const r of [await novo(w, { vinculos }), await editar(w, c, { vinculos })]) {
      assert.equal(r.status, 400, nome);
      assert.equal(r.body.mensagem, msg, nome);
      assert.equal(r.body.campo, 'vinculos', nome);
    }
  }
  assert.equal(w.gravacoes(), antes);
});

test('mesmo código em tipos diferentes e código de 60 são aceitos', async () => {
  const w = mundo({ plataforma: PLAT });
  const r = await novo(w, { vinculos: [{ tipo: 'tck', codigo: '1', url: U }, { tipo: 'crm', codigo: '1', url: U }, { tipo: 'projeto', codigo: 'x'.repeat(60), url: U }] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.cartao.vinculos.length, 3);
});

test('20 vínculos cabem; 21 → 400', async () => {
  const w = mundo({ plataforma: PLAT });
  const n = (q) => Array.from({ length: q }, (_, i) => ({ tipo: 'tck', url: U + i }));
  const ok = await novo(w, { vinculos: n(20) });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.cartao.vinculos.length, 20);
  const antes = w.gravacoes();
  const r = await novo(w, { vinculos: n(21) });
  assert.equal(r.status, 400);
  assert.equal(r.body.mensagem, 'No máximo 20 vínculos.');
  assert.equal(w.gravacoes(), antes);
});

test('editar: mantém o id conhecido, dá id ao novo e ao repetido; evento "vinculo" com antes e depois', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, { vinculos: [{ tipo: 'tck', codigo: 'TCK-1', url: U + 1 }] })).body.cartao;
  const [v] = c.vinculos;
  const r = await editar(w, c, { vinculos: [{ ...v, codigo: 'TCK-9' }, { id: v.id, tipo: 'crm', url: U }] });
  assert.equal(r.status, 200);
  const l = r.body.cartao.vinculos;
  assert.equal(l[0].id, v.id);
  assert.equal(l[0].codigo, 'TCK-9');
  assert.notEqual(l[1].id, v.id);
  const ev = ultimoEvento(w);
  assert.equal(ev.tipo, 'vinculo');
  assert.deepEqual(ev.antes, { vinculos: c.vinculos });
  assert.deepEqual(ev.depois, { vinculos: l });
  const junto = await editar(w, r.body.cartao, { titulo: 'Outro', vinculos: [] });
  assert.equal(junto.status, 200);
  assert.equal(ultimoEvento(w).tipo, 'edicao', 'contraste: com outro campo junto é edição');
});

test('reenviar a mesma lista não grava, mesmo com as chaves reordenadas pelo jsonb', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, { vinculos: [{ tipo: 'tck', codigo: 'TCK-1', url: U + 1 }, { tipo: 'dev', codigo: 'DEV-2' }] })).body.cartao;
  const linha = w.models.Cartao.linhas.find((x) => x.data.id === c.id);
  linha.data.vinculos = linha.data.vinculos.map(({ id, tipo, codigo, url, principal }) => ({ url, principal, codigo, tipo, id }));
  const antes = w.gravacoes();
  const r = await editar(w, c, { vinculos: c.vinculos });
  assert.equal(r.status, 200);
  assert.equal(r.body.cartao.versao, c.versao);
  assert.equal(w.gravacoes(), antes);
  const troca = await editar(w, c, { vinculos: c.vinculos.map((v) => ({ ...v, principal: !v.principal })) });
  assert.equal(troca.body.cartao.versao, c.versao + 1, 'contraste: trocar o principal grava');
});

test('editar outro campo não mexe nos vínculos nem na referência antiga', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, { referencia_url: 'https://antigo.exemplo.test/', vinculos: [{ tipo: 'tck', url: U }] })).body.cartao;
  const r = await editar(w, c, { titulo: 'Novo título' });
  assert.equal(c.vinculos.length, 1);
  assert.deepEqual(r.body.cartao.vinculos, c.vinculos);
  assert.equal(r.body.cartao.referencia_url, 'https://antigo.exemplo.test/');
  const grava = w.models.Cartao.chamadas.update.at(-1).data;
  assert.equal('vinculos' in grava || 'referencia_url' in grava, false);
  assert.equal(ultimoEvento(w).tipo, 'edicao');
});

test('dado estranho gravado não chega à tela como link', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, {})).body.cartao;
  const linha = w.models.Cartao.linhas.find((x) => x.data.id === c.id);
  linha.data.vinculos = [null, 'x', { id: 'a', tipo: 'jira', url: U }, { id: 'b', tipo: 'externo', url: 'javascript:alert(1)', codigo: 5, principal: 'sim' }, { id: 'c', tipo: 'crm', url: U, codigo: 'C', principal: true }];
  const l = (await w.chamar('GET', '/cartoes')).body.itens[0].vinculos;
  assert.deepEqual(l, [
    { id: 'b', tipo: 'externo', codigo: null, url: null, principal: false },
    { id: 'c', tipo: 'crm', codigo: 'C', url: U, principal: true },
  ]);
  linha.data.vinculos = 'texto';
  assert.deepEqual((await w.chamar('GET', '/cartoes')).body.itens[0].vinculos, []);
});

test('leitor → 403 e chave sem pessoa → 401, sem gravar; editor grava', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, {})).body.cartao;
  const antes = w.gravacoes();
  const corpo = { vinculos: [{ tipo: 'tck', url: U }] };
  assert.equal((await editar(w, c, corpo, { user: { id: ESTRANHO, email: 'z@exemplo.test', roles: [] } })).status, 403);
  assert.equal((await editar(w, c, corpo, { user: { type: 'apiKey' } })).status, 401);
  assert.equal(w.gravacoes(), antes);
  assert.equal((await editar(w, c, corpo)).status, 200, 'contraste');
});

test('sentinela: 12 casos', () => {});
