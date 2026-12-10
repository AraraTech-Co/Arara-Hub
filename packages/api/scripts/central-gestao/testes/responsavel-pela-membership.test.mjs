// Onda 1 · M1 (parte 1): quem entra na Central pela membership, sem Profile, aparece na
// lista de responsáveis e pode ser responsável. Profile inativo continua fora.
//   CG_SEM_PG=1 node --test packages/api/scripts/central-gestao/testes/responsavel-pela-membership.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mundo, A, B, INATIVO, ESTRANHO } from './_camada.mjs';

const PLAT = [
  { id: A, name: 'Nome na plataforma A' },
  { id: B, name: 'Pessoa B' },
  { id: INATIVO, name: 'Pessoa C' },
  { id: ESTRANHO, name: 'Zélia Sem Cadastro' },
];
const ids = (r) => r.body.map((m) => m.id);

test('lista: membro sem Profile entra, com o nome da plataforma', async () => {
  const w = mundo({ plataforma: PLAT });
  const r = await w.chamar('GET', '/membros');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.find((m) => m.id === ESTRANHO), { id: ESTRANHO, name: 'Zélia Sem Cadastro' });
});

test('lista: Profile inativo fica fora mesmo com membership', async () => {
  const w = mundo({ plataforma: PLAT });
  const r = await w.chamar('GET', '/membros');
  assert.ok(!ids(r).includes(INATIVO));
});

test('lista: quem tem Profile ativo aparece uma vez, com o nome do Profile', async () => {
  const w = mundo({ plataforma: PLAT });
  const r = await w.chamar('GET', '/membros');
  assert.equal(ids(r).filter((x) => x === A).length, 1);
  assert.equal(r.body.find((m) => m.id === A).name, 'Pessoa A');
});

test('lista: Profile ativo sem membership continua (o Profile basta)', async () => {
  const w = mundo({ plataforma: [] });
  const r = await w.chamar('GET', '/membros');
  assert.deepEqual(ids(r), [A, B]);
});

test('lista: em ordem de nome, juntando as duas origens', async () => {
  const w = mundo({ plataforma: [...PLAT, { id: 'usr-d-0004', name: 'Ana Primeira' }] });
  const r = await w.chamar('GET', '/membros');
  assert.deepEqual(r.body.map((m) => m.name), ['Ana Primeira', 'Pessoa A', 'Pessoa B', 'Zélia Sem Cadastro']);
});

test('lista: só {id, name}', async () => {
  const w = mundo({ plataforma: [{ id: ESTRANHO, name: 'X', email: 'x@exemplo.test', role: 'membro' }] });
  const r = await w.chamar('GET', '/membros');
  for (const m of r.body) assert.deepEqual(Object.keys(m).sort(), ['id', 'name']);
});

test('lista: falha ao consultar a plataforma → 503, sem lista parcial', async () => {
  const w = mundo({ plataforma: PLAT });
  const r = await w.chamar('GET', '/membros', {});
  assert.equal(r.status, 200, 'contraste: com a plataforma respondendo');
  const falha = await chamarComUsers(w, 'GET', '/membros', { membrosDoApp: async () => { throw new Error('banco'); } });
  assert.equal(falha.status, 503);
  assert.equal(falha.body.erro, 'falha_leitura');
});

test('responsável: membro sem Profile pode ser escolhido ao criar e ao editar', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = await w.criar({ responsavel_id: ESTRANHO });
  assert.equal(c.responsavel_id, ESTRANHO);
  const c2 = await w.criar({ titulo: 'Outro' });
  const r = await w.chamar('PATCH', '/cartoes/:id', { params: { id: c2.id }, body: { versao: c2.versao, responsavel_id: ESTRANHO } });
  assert.equal(r.status, 200);
  assert.equal(r.body.cartao.responsavel_id, ESTRANHO);
});

test('responsável: fora da plataforma e sem Profile → 400 e nada gravado', async () => {
  const w = mundo({ plataforma: PLAT.filter((m) => m.id !== ESTRANHO) });
  const antes = w.gravacoes();
  const r = await w.chamar('POST', '/cartoes', { body: { chave_criacao: 'chave-m1-0001', titulo: 'T', responsavel_id: ESTRANHO } });
  assert.equal(r.status, 400);
  assert.equal(r.body.campo, 'responsavel_id');
  assert.equal(w.gravacoes(), antes);
});

test('responsável: Profile inativo com membership → 400', async () => {
  const w = mundo({ plataforma: PLAT });
  const r = await w.chamar('POST', '/cartoes', { body: { chave_criacao: 'chave-m1-0002', titulo: 'T', responsavel_id: INATIVO } });
  assert.equal(r.status, 400);
  assert.equal(r.body.campo, 'responsavel_id');
});

test('responsável: falha ao consultar a plataforma → 503 e nada gravado (criar e editar)', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = await w.criar({ titulo: 'Base' });
  const antes = w.gravacoes();
  const quebra = { membrosDoApp: async () => { throw new Error('banco'); } };
  const r1 = await chamarComUsers(w, 'POST', '/cartoes', quebra, { body: { chave_criacao: 'chave-m1-0003', titulo: 'T', responsavel_id: ESTRANHO } });
  assert.equal(r1.status, 503);
  const r2 = await chamarComUsers(w, 'PATCH', '/cartoes/:id', quebra, { params: { id: c.id }, body: { versao: c.versao, responsavel_id: ESTRANHO } });
  assert.equal(r2.status, 503);
  assert.equal(w.gravacoes(), antes);
});

test('marketing: membro sem Profile pode ser responsável; falha da plataforma → 503 sem gravar', async () => {
  const w = mundo({ plataforma: PLAT });
  const ok = await w.chamar('POST', '/marketing', { body: { chave_criacao: 'chave-m1-mkt-1', titulo: 'Post', data_referencia: '2026-12-01', responsavel_id: ESTRANHO } });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.registro.responsavel_id, ESTRANHO);
  const antes = w.gravacoes();
  const quebra = { membrosDoApp: async () => { throw new Error('banco'); } };
  const r1 = await chamarComUsers(w, 'POST', '/marketing', quebra, { body: { chave_criacao: 'chave-m1-mkt-2', titulo: 'T', data_referencia: '2026-12-01', responsavel_id: ESTRANHO } });
  assert.equal(r1.status, 503);
  const r2 = await chamarComUsers(w, 'PATCH', '/marketing/:id', quebra, { params: { id: ok.body.registro.id }, body: { versao: ok.body.registro.versao, responsavel_id: B } });
  assert.equal(r2.status, 200, 'Profile ativo não depende da plataforma');
  const r3 = await chamarComUsers(w, 'PATCH', '/marketing/:id', quebra, { params: { id: ok.body.registro.id }, body: { versao: r2.body.registro.versao, responsavel_id: ESTRANHO } });
  assert.equal(r3.status, 503);
  assert.equal(w.gravacoes(), antes + 1, 'só o PATCH para B gravou');
});

test('responsável: Profile ativo não consulta a plataforma', async () => {
  const w = mundo({ plataforma: PLAT });
  await w.criar({ responsavel_id: B });
  assert.equal(w.leiturasPlataforma, 0);
});

test('sem a função da plataforma: lista e escolha como antes (só Profile)', async () => {
  const w = mundo({ plataforma: null });
  const r = await w.chamar('GET', '/membros');
  assert.deepEqual(ids(r), [A, B]);
  const x = await w.chamar('POST', '/cartoes', { body: { chave_criacao: 'chave-m1-0004', titulo: 'T', responsavel_id: ESTRANHO } });
  assert.equal(x.status, 400);
});

// Chama a rota com um `ctx.users` próprio (para simular a falha da plataforma).
async function chamarComUsers(w, method, rota, users, extra = {}) {
  const orig = w.chamar;
  return orig.call(w, method, rota, { ...extra, users });
}

test('sentinela: 15 casos', () => {});
