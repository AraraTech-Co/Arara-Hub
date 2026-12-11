// Onda 2 · M2: próximo passo, evidência obrigatória ao concluir, marco e o selo
// "legado a revisar" para concluído sem evidência.
//   CG_SEM_PG=1 node --test packages/api/scripts/central-gestao/testes/fechamento.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mundo, A, B, INATIVO, ESTRANHO } from './_camada.mjs';

const PLAT = [
  { id: A, name: 'Pessoa A' },
  { id: B, name: 'Pessoa B' },
  { id: ESTRANHO, name: 'Zélia Sem Cadastro' },
];
const novo = (w, body) => w.chamar('POST', '/cartoes', { body: { chave_criacao: 'chave-f-' + Math.random().toString(36).slice(2, 10), titulo: 'T', ...body } });
const editar = (w, c, body, extra = {}) => w.chamar('PATCH', '/cartoes/:id', { ...extra, params: { id: c.id }, body: { versao: c.versao, ...body } });
const ultimoEvento = (w) => w.models.CartaoEvento.chamadas.create.at(-1);

// ── evidência ──

test('concluir sem evidência → 400 evidencia_obrigatoria e nada gravado (criar e mover)', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, {})).body.cartao;
  const antes = w.gravacoes();
  const r1 = await novo(w, { status: 'concluido' });
  assert.equal(r1.status, 400);
  assert.equal(r1.body.erro, 'evidencia_obrigatoria');
  assert.equal(r1.body.campo, 'evidencia');
  const r2 = await editar(w, c, { status: 'concluido' });
  assert.equal(r2.status, 400);
  assert.equal(r2.body.erro, 'evidencia_obrigatoria');
  const r3 = await editar(w, c, { status: 'concluido', evidencia: '   ' });
  assert.equal(r3.status, 400, 'só espaço não é evidência');
  assert.equal(w.gravacoes(), antes);
});

test('concluir com evidência grava, carimba concluido_em e o evento é "fechamento"', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, {})).body.cartao;
  const r = await editar(w, c, { status: 'concluido', evidencia: '  Entregue no cliente em 10/12.  ' });
  assert.equal(r.status, 200);
  assert.equal(r.body.cartao.evidencia, 'Entregue no cliente em 10/12.');
  assert.ok(r.body.cartao.concluido_em);
  assert.equal(r.body.cartao.legado_a_revisar, false);
  const ev = ultimoEvento(w);
  assert.equal(ev.tipo, 'fechamento');
  assert.equal(ev.depois.evidencia, 'Entregue no cliente em 10/12.');
  assert.equal(ev.depois.status, 'concluido');
  const criado = await novo(w, { status: 'concluido', evidencia: 'Já veio pronto.' });
  assert.equal(criado.status, 201);
  assert.equal(criado.body.cartao.evidencia, 'Já veio pronto.');
  assert.equal(w.models.CartaoEvento.chamadas.create.at(-1).depois.evidencia, 'Já veio pronto.');
});

test('evidência registrada antes basta para concluir; reabrir mantém a evidência', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, { evidencia: 'Rascunho do que foi feito' })).body.cartao;
  const fim = await editar(w, c, { status: 'concluido' });
  assert.equal(fim.status, 200, 'a evidência já gravada vale');
  const reaberto = await editar(w, fim.body.cartao, { status: 'em_andamento' });
  assert.equal(reaberto.body.cartao.concluido_em, null);
  assert.equal(reaberto.body.cartao.evidencia, 'Rascunho do que foi feito');
  assert.equal(ultimoEvento(w).tipo, 'status');
});

test('apagar a evidência de um concluído → 400; fora do concluído pode', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, { status: 'concluido', evidencia: 'Feito.' })).body.cartao;
  const antes = w.gravacoes();
  const r = await editar(w, c, { evidencia: null });
  assert.equal(r.status, 400);
  assert.equal(r.body.erro, 'evidencia_obrigatoria');
  const r2 = await editar(w, c, { evidencia: '' });
  assert.equal(r2.status, 400);
  assert.equal(w.gravacoes(), antes);
  const reaberto = (await editar(w, c, { status: 'aguardando' })).body.cartao;
  const r3 = await editar(w, reaberto, { evidencia: null });
  assert.equal(r3.status, 200, 'contraste: fora do concluído a evidência pode sair');
  assert.equal(r3.body.cartao.evidencia, null);
});

test('reabrir e apagar a evidência na mesma chamada pode', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, { status: 'concluido', evidencia: 'Feito.' })).body.cartao;
  const r = await editar(w, c, { status: 'em_andamento', evidencia: null });
  assert.equal(r.status, 200);
  assert.equal(r.body.cartao.evidencia, null);
});

test('evidência: texto, até 2000, multilinha; acima ou não-texto → 400', async () => {
  const w = mundo({ plataforma: PLAT });
  const ok = await novo(w, { evidencia: 'linha 1\nlinha 2' });
  assert.equal(ok.body.cartao.evidencia, 'linha 1\nlinha 2');
  assert.equal((await novo(w, { evidencia: 'x'.repeat(2000) })).status, 201);
  const longo = await novo(w, { evidencia: 'x'.repeat(2001) });
  assert.equal(longo.status, 400);
  assert.equal(longo.body.campo, 'evidencia');
  const num = await novo(w, { evidencia: 5 });
  assert.equal(num.status, 400);
  assert.equal(num.body.campo, 'evidencia');
});

// ── legado a revisar ──

test('concluído antigo sem evidência: selo "legado a revisar"; editar outro campo não exige evidência', async () => {
  const w = mundo({ plataforma: PLAT });
  w.models.Cartao.inserirCru('pk-leg', { id: 'leg', chave_criacao: 'chave-legado-1', titulo: 'Antigo', status: 'concluido', concluido_em: '2026-11-20T10:00:00.000Z', arquivado: false, versao: 3, criado_por: A, criado_em: '2026-11-01T10:00:00.000Z', alterado_por: A, alterado_em: '2026-11-20T10:00:00.000Z' });
  w.models.Cartao.inserirCru('pk-ab', { id: 'ab', titulo: 'Aberto', status: 'em_andamento', arquivado: false, versao: 1, criado_em: '2026-11-02T10:00:00.000Z' });
  const l = await w.chamar('GET', '/cartoes', {});
  const leg = l.body.itens.find((c) => c.id === 'leg');
  assert.equal(leg.legado_a_revisar, true);
  assert.equal(leg.evidencia, null);
  assert.equal(leg.proximo_passo, null);
  assert.equal(leg.marco, null);
  assert.equal(l.body.itens.find((c) => c.id === 'ab').legado_a_revisar, false, 'contraste: aberto sem evidência não é legado');
  const r = await editar(w, leg, { titulo: 'Antigo, renomeado' });
  assert.equal(r.status, 200, 'não se exige evidência para mexer no legado');
  assert.equal(r.body.cartao.legado_a_revisar, true);
  const rev = await editar(w, r.body.cartao, { evidencia: 'Revisado: entregue em novembro.' });
  assert.equal(rev.status, 200);
  assert.equal(rev.body.cartao.legado_a_revisar, false);
  assert.equal(ultimoEvento(w).tipo, 'fechamento');
  assert.equal(w.models.Cartao.chamadas.update.at(-1).data.concluido_em, undefined, 'não inventa data de conclusão');
});

// ── próximo passo ──

test('próximo passo: grava texto, quem faz e data; devolve na ordem fixa', async () => {
  const w = mundo({ plataforma: PLAT });
  const r = await novo(w, { proximo_passo: { data: '2026-12-20', texto: '  Ligar para o cliente ', responsavel_id: ESTRANHO } });
  assert.equal(r.status, 201);
  assert.deepEqual(r.body.cartao.proximo_passo, { texto: 'Ligar para o cliente', responsavel_id: ESTRANHO, data: '2026-12-20' });
  assert.deepEqual(Object.keys(r.body.cartao.proximo_passo), ['texto', 'responsavel_id', 'data']);
  const so = await novo(w, { proximo_passo: { texto: 'Só o texto' } });
  assert.deepEqual(so.body.cartao.proximo_passo, { texto: 'Só o texto', responsavel_id: null, data: null });
});

test('próximo passo: validação → 400 no campo proximo_passo e nada gravado', async () => {
  const w = mundo({ plataforma: PLAT });
  const antes = w.gravacoes();
  const casos = [
    [{ proximo_passo: 'ligar' }, 'Próximo passo inválido.'],
    [{ proximo_passo: ['ligar'] }, 'Próximo passo inválido.'],
    [{ proximo_passo: {} }, 'Descreva o próximo passo.'],
    [{ proximo_passo: { texto: '   ' } }, 'Descreva o próximo passo.'],
    [{ proximo_passo: { texto: 'x'.repeat(281) } }, 'Próximo passo passa de 280 caracteres.'],
    [{ proximo_passo: { texto: 'a\nb' } }, 'Próximo passo tem caractere inválido.'],
    [{ proximo_passo: { texto: 'ok', data: '20/12/2026' } }, 'Data do próximo passo inválida (AAAA-MM-DD).'],
    [{ proximo_passo: { texto: 'ok', data: '2026-02-30' } }, 'Data do próximo passo inválida (AAAA-MM-DD).'],
    [{ proximo_passo: { texto: 'ok', responsavel_id: INATIVO } }, 'Quem faz o próximo passo não é membro ativo da Central.'],
    [{ proximo_passo: { texto: 'ok', responsavel_id: 'usr-fora' } }, 'Quem faz o próximo passo não é membro ativo da Central.'],
  ];
  for (const [body, msg] of casos) {
    const r = await novo(w, body);
    assert.equal(r.status, 400, msg);
    assert.equal(r.body.campo, 'proximo_passo', msg);
    assert.equal(r.body.mensagem, msg);
  }
  assert.equal(w.gravacoes(), antes);
  assert.equal((await novo(w, { proximo_passo: { texto: 'x'.repeat(280) } })).status, 201, 'contraste: 280 passa');
});

test('próximo passo: editar grava evento "proximo_passo"; o mesmo passo (chaves em outra ordem) não grava; null limpa', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, {})).body.cartao;
  const r = await editar(w, c, { proximo_passo: { texto: 'Enviar proposta', responsavel_id: B, data: '2026-12-15' } });
  assert.equal(r.status, 200);
  const ev = ultimoEvento(w);
  assert.equal(ev.tipo, 'proximo_passo');
  assert.equal(ev.antes.proximo_passo, null);
  assert.deepEqual(ev.depois.proximo_passo, { texto: 'Enviar proposta', responsavel_id: B, data: '2026-12-15' });
  // O banco (jsonb) devolve as chaves em outra ordem: simula regravando o cartão cru.
  const atual = r.body.cartao;
  const linha = w.models.Cartao.linhas.find((l) => l.data.id === c.id);
  linha.data.proximo_passo = { data: '2026-12-15', texto: 'Enviar proposta', responsavel_id: B };
  assert.deepEqual(Object.keys((await w.models.Cartao.findById(c.id)).proximo_passo), ['data', 'texto', 'responsavel_id']);
  const antes = w.gravacoes();
  const igual = await editar(w, atual, { proximo_passo: { responsavel_id: B, data: '2026-12-15', texto: 'Enviar proposta' } });
  assert.equal(igual.status, 200);
  assert.equal(w.gravacoes(), antes, 'mesmo passo: nada gravado');
  const limpa = await editar(w, atual, { proximo_passo: null });
  assert.equal(limpa.body.cartao.proximo_passo, null);
});

test('próximo passo: quem já estava no passo e perdeu o acesso continua aceito; pessoa nova não', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, { proximo_passo: { texto: 'Passo', responsavel_id: ESTRANHO } })).body.cartao;
  const sem = { membrosDoApp: async () => PLAT.filter((p) => p.id !== ESTRANHO) };
  const r = await editar(w, c, { proximo_passo: { texto: 'Passo revisto', responsavel_id: ESTRANHO } }, { users: sem });
  assert.equal(r.status, 200);
  const c2 = (await novo(w, {})).body.cartao;
  const r2 = await editar(w, c2, { proximo_passo: { texto: 'Passo', responsavel_id: ESTRANHO } }, { users: sem });
  assert.equal(r2.status, 400, 'contraste: em cartão sem esse passo, é recusado');
});

test('próximo passo: falha da plataforma → 503 e nada gravado; Profile ativo não depende dela', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, {})).body.cartao;
  const quebra = { membrosDoApp: async () => { throw new Error('banco'); } };
  const antes = w.gravacoes();
  const r1 = await w.chamar('POST', '/cartoes', { users: quebra, body: { chave_criacao: 'chave-f-q1', titulo: 'T', proximo_passo: { texto: 'x', responsavel_id: ESTRANHO } } });
  assert.equal(r1.status, 503);
  const r2 = await editar(w, c, { proximo_passo: { texto: 'x', responsavel_id: ESTRANHO } }, { users: quebra });
  assert.equal(r2.status, 503);
  assert.equal(w.gravacoes(), antes);
  const r3 = await editar(w, c, { proximo_passo: { texto: 'x', responsavel_id: B } }, { users: quebra });
  assert.equal(r3.status, 200);
});

// ── marco ──

test('marco: as três opções gravam, null limpa, outro valor → 400; só marco é evento "fechamento"', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, {})).body.cartao;
  let atual = c;
  for (const m of ['adiado', 'aplicado_no_cliente', 'aceito_pelo_cliente']) {
    const r = await editar(w, atual, { marco: m });
    assert.equal(r.status, 200, m);
    assert.equal(r.body.cartao.marco, m);
    assert.equal(ultimoEvento(w).tipo, 'fechamento');
    atual = r.body.cartao;
  }
  const limpa = await editar(w, atual, { marco: null });
  assert.equal(limpa.body.cartao.marco, null);
  const ruim = await novo(w, { marco: 'entregue' });
  assert.equal(ruim.status, 400);
  assert.equal(ruim.body.campo, 'marco');
  w.models.Cartao.inserirCru('pk-m', { id: 'm', titulo: 'Marco estranho', status: 'em_andamento', marco: 'qualquer', arquivado: false, versao: 1, criado_em: '2026-11-01T10:00:00.000Z' });
  const l = await w.chamar('GET', '/cartoes', {});
  assert.equal(l.body.itens.find((x) => x.id === 'm').marco, null, 'valor gravado fora da lista não vai para a tela');
});

test('editar título continua "edicao"; leitor não conclui (403 sem gravar)', async () => {
  const w = mundo({ plataforma: PLAT });
  const c = (await novo(w, {})).body.cartao;
  await editar(w, c, { titulo: 'Novo' });
  assert.equal(ultimoEvento(w).tipo, 'edicao');
  const antes = w.gravacoes();
  const r = await editar(w, c, { status: 'concluido', evidencia: 'x' }, { user: { id: ESTRANHO } });
  assert.equal(r.status, 403);
  assert.equal(w.gravacoes(), antes);
});

test('sentinela: 15 casos', () => {});
