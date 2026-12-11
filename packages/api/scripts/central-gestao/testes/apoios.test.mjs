// Onda 2 · M1 (parte 2): apoios do cartão. Só pessoas da Central, sem repetir, sem o
// responsável, até 10. Evento próprio no histórico e filtro por dono, apoio ou qualquer.
//   CG_SEM_PG=1 node --test packages/api/scripts/central-gestao/testes/apoios.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mundo, A, B, INATIVO, ESTRANHO } from './_camada.mjs';

const PLAT = [
  { id: A, name: 'Pessoa A' },
  { id: B, name: 'Pessoa B' },
  { id: INATIVO, name: 'Pessoa C' },
  { id: ESTRANHO, name: 'Zélia Sem Cadastro' },
];
const novo = (w, body) => w.chamar('POST', '/cartoes', { body: { chave_criacao: 'chave-apoio-' + Math.random().toString(36).slice(2, 10), titulo: 'T', ...body } });
const editar = (w, c, body) => w.chamar('PATCH', '/cartoes/:id', { params: { id: c.id }, body: { versao: c.versao, ...body } });
const lista = async (w, query) => (await w.chamar('GET', '/cartoes', { query })).body.itens.map((c) => c.titulo).sort();

test('criar: apoios de Profile ativo e de membership sem Profile, devolvidos em ordem', async () => {
  const w = mundo({ plataforma: PLAT });
  const r = await novo(w, { responsavel_id: A, apoios_ids: [ESTRANHO, B] });
  assert.equal(r.status, 201);
  assert.deepEqual(r.body.cartao.apoios_ids, [B, ESTRANHO].sort());
  const gravado = w.models.Cartao.chamadas.create.at(-1);
  assert.deepEqual(gravado.apoios_ids, [B, ESTRANHO].sort());
  const ev = w.models.CartaoEvento.chamadas.create.at(-1);
  assert.equal(ev.tipo, 'criado');
  assert.deepEqual(ev.depois.apoios_ids, [B, ESTRANHO].sort(), 'o evento de criação registra os apoios');
});

test('criar: sem apoios grava lista vazia e o cartão antigo (sem o campo) lê como lista vazia', async () => {
  const w = mundo({ plataforma: PLAT });
  const r = await novo(w, {});
  assert.deepEqual(r.body.cartao.apoios_ids, []);
  w.models.Cartao.inserirCru('pk-velho', { id: 'velho', titulo: 'Velho', status: 'para_decidir', arquivado: false, versao: 1, criado_em: '2026-11-01T10:00:00.000Z' });
  const l = await w.chamar('GET', '/cartoes', {});
  assert.deepEqual(l.body.itens.find((c) => c.id === 'velho').apoios_ids, []);
});

test('validação ao criar → 400 no campo apoios_ids e nada gravado', async () => {
  const w = mundo({ plataforma: PLAT });
  const ok = await novo(w, { apoios_ids: [B] });
  assert.equal(ok.status, 201, 'contraste: apoio válido grava');
  const antes = w.gravacoes();
  const casos = [
    [{ apoios_ids: 'usr-b-0002' }, 'texto em vez de lista'],
    [{ apoios_ids: [B, B] }, 'repetido'],
    [{ responsavel_id: B, apoios_ids: [B] }, 'o responsável como apoio'],
    [{ apoios_ids: [INATIVO] }, 'Profile inativo'],
    [{ apoios_ids: ['usr-fora-999'] }, 'fora da Central'],
    [{ apoios_ids: [42] }, 'id que não é texto'],
    [{ apoios_ids: [''] }, 'id vazio'],
    [{ apoios_ids: Array.from({ length: 11 }, (_, i) => 'usr-n-' + i) }, 'mais de 10'],
  ];
  for (const [body, nome] of casos) {
    const r = await novo(w, body);
    assert.equal(r.status, 400, nome);
    assert.equal(r.body.campo, 'apoios_ids', nome);
  }
  assert.equal(w.gravacoes(), antes);
});

test('validação: a mensagem diz o motivo (formato antes de procurar a pessoa)', async () => {
  const w = mundo({ plataforma: PLAT });
  const msg = async (body) => (await novo(w, body)).body.mensagem;
  assert.equal(await msg({ apoios_ids: 'usr-b-0002' }), 'Apoios devem ser uma lista.');
  assert.equal(await msg({ apoios_ids: [42] }), 'Apoio inválido.');
  assert.equal(await msg({ apoios_ids: [''] }), 'Apoio inválido.');
  assert.equal(await msg({ apoios_ids: ['x'.repeat(101)] }), 'Apoio inválido.');
  assert.equal(await msg({ apoios_ids: ['usr-fora-999'] }), 'Apoio não é membro ativo da Central.');
  const objeto = await novo(w, { apoios_ids: {} });
  assert.equal(objeto.status, 400, 'objeto sem itens não vira lista vazia');
});

test('dez apoios passam; onze não', async () => {
  const plat = [...PLAT, ...Array.from({ length: 11 }, (_, i) => ({ id: 'usr-n-' + String(i).padStart(2, '0'), name: 'N' + i }))];
  const w = mundo({ plataforma: plat });
  const dez = plat.slice(4, 14).map((p) => p.id);
  assert.equal((await novo(w, { apoios_ids: dez })).status, 201);
  assert.equal((await novo(w, { apoios_ids: plat.slice(4, 15).map((p) => p.id) })).status, 400);
});

test('falha da plataforma ao conferir apoio sem Profile → 503 e nada gravado; Profile ativo não consulta', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, {})).body.cartao;
  const antes = w.gravacoes();
  const quebra = { membrosDoApp: async () => { throw new Error('banco'); } };
  const r1 = await w.chamar('POST', '/cartoes', { users: quebra, body: { chave_criacao: 'chave-apoio-q1', titulo: 'T', apoios_ids: [ESTRANHO] } });
  assert.equal(r1.status, 503);
  const r2 = await w.chamar('PATCH', '/cartoes/:id', { users: quebra, params: { id: c.id }, body: { versao: c.versao, apoios_ids: [ESTRANHO] } });
  assert.equal(r2.status, 503);
  assert.equal(w.gravacoes(), antes);
  const lidas = w.leiturasPlataforma;
  const r3 = await w.chamar('PATCH', '/cartoes/:id', { users: quebra, params: { id: c.id }, body: { versao: c.versao, apoios_ids: [B] } });
  assert.equal(r3.status, 200, 'Profile ativo não depende da plataforma');
  assert.equal(w.leiturasPlataforma, lidas);
});

test('editar: troca os apoios, grava evento "apoios" com antes e depois', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, { apoios_ids: [B] })).body.cartao;
  const r = await editar(w, c, { apoios_ids: [ESTRANHO, A] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.cartao.apoios_ids, [A, ESTRANHO].sort());
  const ev = w.models.CartaoEvento.chamadas.create.at(-1);
  assert.equal(ev.tipo, 'apoios');
  assert.deepEqual(ev.antes, { apoios_ids: [B] });
  assert.deepEqual(ev.depois, { apoios_ids: [A, ESTRANHO].sort() });
  assert.equal(r.body.cartao.versao, c.versao + 1);
});

test('editar: mesma lista em outra ordem não grava; lista vazia ou null limpa', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, { apoios_ids: [B, ESTRANHO] })).body.cartao;
  const antes = w.gravacoes();
  const r = await editar(w, c, { apoios_ids: [ESTRANHO, B] });
  assert.equal(r.status, 200);
  assert.equal(w.gravacoes(), antes, 'mesma lista: nada gravado');
  const r2 = await editar(w, c, { apoios_ids: null });
  assert.deepEqual(r2.body.cartao.apoios_ids, []);
  const c3 = (await novo(w, { apoios_ids: [B] })).body.cartao;
  const r3 = await editar(w, c3, { apoios_ids: [] });
  assert.deepEqual(r3.body.cartao.apoios_ids, []);
});

test('editar outro campo não mexe nos apoios', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, { apoios_ids: [B] })).body.cartao;
  const r = await editar(w, c, { titulo: 'Outro título' });
  assert.deepEqual(r.body.cartao.apoios_ids, [B]);
  assert.equal(w.models.CartaoEvento.chamadas.create.at(-1).tipo, 'edicao');
});

test('editar: quem já é apoio e perdeu o acesso continua aceito; pessoa nova sem acesso, não', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, { apoios_ids: [ESTRANHO] })).body.cartao;
  const w2 = w; // mesma base, agora ESTRANHO sai da plataforma
  const sem = { membrosDoApp: async () => PLAT.filter((p) => p.id !== ESTRANHO) };
  const r = await w2.chamar('PATCH', '/cartoes/:id', { users: sem, params: { id: c.id }, body: { versao: c.versao, apoios_ids: [ESTRANHO, B] } });
  assert.equal(r.status, 200, 'quem já era apoio fica');
  assert.deepEqual(r.body.cartao.apoios_ids, [B, ESTRANHO].sort());
  const c2 = (await novo(w, {})).body.cartao;
  const r2 = await w2.chamar('PATCH', '/cartoes/:id', { users: sem, params: { id: c2.id }, body: { versao: c2.versao, apoios_ids: [ESTRANHO] } });
  assert.equal(r2.status, 400, 'contraste: em cartão onde não era apoio, é recusado');
});

test('editar: quem vira responsável sai dos apoios; mandar os dois juntos → 400', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, { responsavel_id: A, apoios_ids: [B, ESTRANHO] })).body.cartao;
  const r = await editar(w, c, { responsavel_id: B });
  assert.equal(r.status, 200);
  assert.equal(r.body.cartao.responsavel_id, B);
  assert.deepEqual(r.body.cartao.apoios_ids, [ESTRANHO]);
  const ev = w.models.CartaoEvento.chamadas.create.at(-1);
  assert.deepEqual(ev.depois.apoios_ids, [ESTRANHO]);
  const antes = w.gravacoes();
  const r2 = await editar(w, r.body.cartao, { apoios_ids: [B] });
  assert.equal(r2.status, 400, 'o responsável atual não entra como apoio');
  const r3 = await editar(w, r.body.cartao, { responsavel_id: ESTRANHO, apoios_ids: [ESTRANHO] });
  assert.equal(r3.status, 400);
  assert.equal(w.gravacoes(), antes);
});

test('leitor não muda apoios: 403 sem gravar', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, {})).body.cartao;
  const antes = w.gravacoes();
  const r = await w.chamar('PATCH', '/cartoes/:id', { user: { id: ESTRANHO }, params: { id: c.id }, body: { versao: c.versao, apoios_ids: [B] } });
  assert.equal(r.status, 403);
  assert.equal(w.gravacoes(), antes);
});

test('filtro: dono (padrão), apoio e qualquer', async () => {
  const w = mundo({ plataforma: PLAT });
  await novo(w, { titulo: 'B dono', responsavel_id: B });
  await novo(w, { titulo: 'B apoio', responsavel_id: A, apoios_ids: [B] });
  await novo(w, { titulo: 'Sem B', responsavel_id: A, apoios_ids: [ESTRANHO] });
  await novo(w, { titulo: 'Ninguém' });
  assert.deepEqual(await lista(w, { responsavel: B }), ['B dono']);
  assert.deepEqual(await lista(w, { responsavel: B, papel: 'dono' }), ['B dono']);
  assert.deepEqual(await lista(w, { responsavel: B, papel: '' }), ['B dono']);
  assert.deepEqual(await lista(w, { responsavel: B, papel: 'apoio' }), ['B apoio']);
  assert.deepEqual(await lista(w, { responsavel: B, papel: 'qualquer' }), ['B apoio', 'B dono']);
  assert.deepEqual(await lista(w, { responsavel: 'nenhum', papel: 'apoio' }), ['Ninguém'], '"sem responsável" ignora o papel');
  const r = await w.chamar('GET', '/cartoes', { query: { responsavel: B, papel: 'chefe' } });
  assert.equal(r.status, 400);
});

test('sentinela: 14 casos', () => {});
