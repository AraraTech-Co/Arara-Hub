// Onda 4, fatia 3: documentos (índice com versões e vigente), no handler carregado do gerado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mundo, A, B } from './_camada.mjs';

const LEITOR = 'usr-l-0004';
const D = 'usr-d-0005';
const comoA = { id: A, roles: [] };
const comoB = { id: B, roles: [] };
const comoD = { id: D, roles: [] };
const comoL = { id: LEITOR, roles: [] };

function m(x = {}) {
  const w = mundo(x);
  w.models.Profile.inserirCru('pkL', { id: LEITOR, name: 'Leitora', role: 'leitor', active: true });
  w.models.Profile.inserirCru('pkD', { id: D, name: 'Pessoa D', role: 'editor', active: true });
  return w;
}
const chave = () => crypto.randomUUID();
const pausa = () => new Promise((ok) => setTimeout(ok, 3));
const novo = (x = {}) => ({ chave_criacao: chave(), titulo: 'Contrato Alfa', tipo: 'contrato', versao_inicial: { nome: 'v1 assinada', url: 'https://drive.exemplo.test/alfa-v1' }, ...x });
async function criar(w, x = {}, user = comoA) {
  const r = await w.chamar('POST', '/documentos', { body: novo(x), user });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.documento;
}
const lista = (w, query = {}, user = comoA) => w.chamar('GET', '/documentos', { query, user });
const ver = (w, id, user = comoA) => w.chamar('GET', '/documentos/:id', { params: { id }, user });
const patch = (w, d, body, user = comoA) => w.chamar('PATCH', '/documentos/:id', { params: { id: d.id }, body: { versao: d.versao, ...body }, user });
const versao = (w, d, body, user = comoA) => w.chamar('POST', '/documentos/:id/versoes', { params: { id: d.id }, body: { versao: d.versao, ...body }, user });
const ROTAS = [['GET', '/documentos'], ['POST', '/documentos'], ['GET', '/documentos/:id'], ['PATCH', '/documentos/:id'], ['POST', '/documentos/:id/versoes']];

test('sem pessoa: 401 em todas as rotas, sem gravar', async () => {
  const w = m();
  const d = await criar(w);
  const antes = w.gravacoes();
  for (const [met, rota] of ROTAS) {
    const r = await w.chamar(met, rota, { user: { type: 'apiKey' }, params: { id: d.id }, body: novo({ versao: 1, nome: 'x', url: 'https://x.test/1' }) });
    assert.equal(r.status, 401, `${met} ${rota}`);
  }
  assert.equal(w.gravacoes(), antes);
});

test('tabela ainda não publicada: 503 nas rotas novas e o resto da Central segue', async () => {
  const w = m({ semModel: ['Documento'] });
  for (const [met, rota] of ROTAS) {
    const r = await w.chamar(met, rota, { params: { id: crypto.randomUUID() }, body: novo({ versao: 1 }) });
    assert.equal(r.status, 503, `${met} ${rota}`);
    assert.equal(r.body.erro, 'nao_configurado');
  }
  assert.equal((await w.chamar('GET', '/cartoes')).status, 200);
});

test('criar: primeira versão nasce vigente, dono é quem cria, visibilidade padrão é equipe', async () => {
  const w = m();
  const r = await w.chamar('POST', '/documentos', { body: novo({ titulo: '  PRD Central  ', tipo: 'prd' }), user: comoB });
  assert.equal(r.status, 201);
  const d = r.body.documento;
  assert.equal(d.titulo, 'PRD Central');
  assert.equal(d.tipo, 'prd');
  assert.equal(d.dono_id, B);
  assert.equal(d.visibilidade, 'equipe');
  assert.equal(d.total_versoes, 1);
  assert.equal(d.versoes.length, 1);
  assert.deepEqual(d.vigente, d.versoes[0]);
  assert.deepEqual({ ...d.vigente, id: 'x', em: 'x' }, { id: 'x', nome: 'v1 assinada', url: 'https://drive.exemplo.test/alfa-v1', autor_id: B, em: 'x' });
  assert.equal(d.versao, 1);
  const gravado = w.models.Documento.linhas[0].data;
  assert.equal(gravado.vigente_id, d.vigente.id);
  assert.equal(gravado.criado_por, B);
});

test('criar: chave repetida devolve o mesmo documento; de outra pessoa, 409; leitor não cria', async () => {
  const w = m();
  const body = novo();
  const r1 = await w.chamar('POST', '/documentos', { body });
  const r2 = await w.chamar('POST', '/documentos', { body });
  assert.equal(r2.status, 200);
  assert.equal(r2.body.repetido, true);
  assert.equal(r2.body.documento.id, r1.body.documento.id);
  const r3 = await w.chamar('POST', '/documentos', { body, user: comoB });
  assert.equal(r3.status, 409);
  assert.equal(r3.body.erro, 'chave_em_uso');
  const antes = w.gravacoes();
  const r4 = await w.chamar('POST', '/documentos', { body: novo(), user: comoL });
  assert.equal(r4.status, 403);
  assert.equal(w.gravacoes(), antes);
  assert.equal(w.models.Documento.linhas.length, 1);
});

test('criar: recusa campo inválido e não grava nada', async () => {
  const w = m();
  const casos = [
    [{ titulo: '  ' }, 'titulo'], [{ titulo: 'a\nb' }, 'titulo'], [{ titulo: 'x'.repeat(201) }, 'titulo'], [{ titulo: 7 }, 'titulo'],
    [{ tipo: 'ata' }, 'tipo'], [{ tipo: undefined }, 'tipo'], [{ visibilidade: 'publico' }, 'visibilidade'],
    [{ versao_inicial: undefined }, 'versao_inicial'], [{ versao_inicial: { nome: 'v1', url: 'http://inseguro.test/x' } }, 'versao_inicial'],
    [{ versao_inicial: { nome: 'v1', url: 'https://a.test/x y' } }, 'versao_inicial'], [{ versao_inicial: { nome: '', url: 'https://a.test/x' } }, 'versao_inicial'],
    [{ versao_inicial: { nome: 'n'.repeat(121), url: 'https://a.test/x' } }, 'versao_inicial'], [{ versao_inicial: { nome: 'v1', url: 'https://u:s@a.test/x' } }, 'versao_inicial'],
    [{ versao_inicial: { nome: 'v1' } }, 'versao_inicial'], [{ versao_inicial: [] }, 'versao_inicial'],
  ];
  for (const [x, campo] of casos) {
    const r = await w.chamar('POST', '/documentos', { body: novo(x) });
    assert.equal(r.status, 400, JSON.stringify(x));
    assert.equal(r.body.campo, campo, JSON.stringify(x));
  }
  assert.equal(w.gravacoes(), 0);
  // Contraste: os limites exatos passam.
  const ok = await w.chamar('POST', '/documentos', { body: novo({ titulo: 'x'.repeat(200), visibilidade: 'restrito', versao_inicial: { nome: 'n'.repeat(120), url: 'https://a.test/x' } }) });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.documento.visibilidade, 'restrito');
});

test('restrito: só o dono e os admins veem, na lista, no total, no endereço direto e nos ids', async () => {
  const w = m();
  const aberto = await criar(w, { titulo: 'Relatório aberto', tipo: 'relatorio' }, comoD);
  const fechado = await criar(w, { titulo: 'Contrato sigiloso', visibilidade: 'restrito' }, comoB);
  const ids = `${aberto.id},${fechado.id}`;
  for (const [user, vê] of [[comoB, true], [comoA, true], [comoD, false], [comoL, false]]) {
    const l = (await lista(w, {}, user)).body;
    assert.equal(l.total, vê ? 2 : 1, `total para ${user.id}`);
    assert.equal(l.itens.some((x) => x.id === fechado.id), vê, `lista para ${user.id}`);
    assert.equal((await lista(w, { ids }, user)).body.itens.length, vê ? 2 : 1, `ids para ${user.id}`);
    assert.equal((await lista(w, { q: 'sigiloso' }, user)).body.total, vê ? 1 : 0, `busca para ${user.id}`);
    const r = await ver(w, fechado.id, user);
    assert.equal(r.status, vê ? 200 : 404, `endereço para ${user.id}`);
  }
  const sem = await ver(w, fechado.id, comoD);
  const inexistente = await ver(w, crypto.randomUUID(), comoD);
  assert.deepEqual(sem.body, inexistente.body, 'sem acesso e inexistente respondem igual');
  assert.equal(JSON.stringify(sem.body).includes('sigiloso'), false);
});

test('lista: busca sem acento, tipo, ids, ordem pela última alteração e páginas de 200', async () => {
  const w = m();
  const a = await criar(w, { titulo: 'Ação de parceria', tipo: 'parceiro' });
  await pausa();
  const b = await criar(w, { titulo: 'Relatorio mensal', tipo: 'relatorio' });
  assert.deepEqual((await lista(w, { q: 'ACAO' })).body.itens.map((x) => x.id), [a.id]);
  assert.deepEqual((await lista(w, { q: 'relatório' })).body.itens.map((x) => x.id), [b.id]);
  assert.deepEqual((await lista(w, { tipo: 'parceiro' })).body.itens.map((x) => x.id), [a.id]);
  const r = await lista(w);
  assert.deepEqual(r.body.itens.map((x) => x.id), [b.id, a.id]);
  assert.equal(r.body.itens[0].versoes, undefined, 'a lista não carrega todas as versões');
  assert.equal(r.body.itens[0].vigente.url, 'https://drive.exemplo.test/alfa-v1');
  await pausa();
  await patch(w, a, { titulo: 'Ação de parceria 2' });
  assert.deepEqual((await lista(w)).body.itens.map((x) => x.id), [a.id, b.id], 'alterado sobe');
  for (const q of [{ tipo: 'ata' }, { ids: 'abc' }, { ids: Array(21).fill(a.id).join(',') }, { offset: '-1' }, { q: 'x'.repeat(201) }]) {
    assert.equal((await lista(w, q)).status, 400, JSON.stringify(q).slice(0, 60));
  }
  for (let i = 0; i < 205; i++) await criar(w, { titulo: `Doc ${i}`, versao_inicial: { nome: 'v1', url: `https://a.test/${i}` } });
  const p1 = (await lista(w)).body;
  assert.equal(p1.total, 207);
  assert.equal(p1.itens.length, 200);
  assert.equal(p1.proximo_offset, 200);
  const p2 = (await lista(w, { offset: '200' })).body;
  assert.equal(p2.itens.length, 7);
  assert.equal(p2.proximo_offset, null);
  assert.equal(new Set([...p1.itens, ...p2.itens].map((x) => x.id)).size, 207);
});

test('documento: versões da mais nova para a mais antiga e os cartões que o citam', async () => {
  const w = m();
  const d = await criar(w);
  const r2 = await versao(w, d, { nome: 'v2', url: 'https://drive.exemplo.test/alfa-v2' });
  const r3 = await versao(w, r2.body.documento, { nome: 'v3', url: 'https://drive.exemplo.test/alfa-v3' });
  const outro = await criar(w, { titulo: 'Outro' , versao_inicial: { nome: 'v1', url: 'https://a.test/o' } });
  const vinc = (id) => [{ tipo: 'documento', codigo: id, url: null }];
  const c1 = await w.criar({ titulo: 'Zeta usa', vinculos: vinc(d.id) });
  const c2 = await w.criar({ titulo: 'Alfa usa', vinculos: [{ tipo: 'tck', url: 'https://suporte.test/t' }, ...vinc(d.id)] });
  await w.criar({ titulo: 'Usa o outro', vinculos: vinc(outro.id) });
  await w.criar({ titulo: 'Link externo', vinculos: [{ tipo: 'documento', codigo: d.id, url: 'https://drive.exemplo.test/alfa-v1' }] });
  await w.chamar('POST', '/cartoes/:id/arquivar', { params: { id: c1.id } });
  const r = await ver(w, d.id, comoL);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.documento.versoes.map((v) => v.nome), ['v3', 'v2', 'v1 assinada']);
  assert.equal(r.body.documento.vigente.nome, 'v3');
  assert.equal(r.body.documento.versao, r3.body.documento.versao);
  assert.deepEqual(r.body.cartoes.map((c) => [c.titulo, c.arquivado]), [['Alfa usa', false], ['Link externo', false], ['Zeta usa', true]]);
  assert.equal(r.body.cartoes[0].id, c2.id);
});

test('versão nova vira a vigente; com vigente: false, não; link repetido e limite de 50 recusados', async () => {
  const w = m();
  let d = await criar(w);
  const v1 = d.vigente.id;
  let r = await versao(w, d, { nome: 'rascunho v2', url: 'https://a.test/v2', vigente: false });
  assert.equal(r.status, 201);
  d = r.body.documento;
  assert.equal(d.vigente.id, v1, 'vigente: false mantém a de antes');
  assert.equal(d.total_versoes, 2);
  r = await versao(w, d, { nome: 'v3', url: 'https://a.test/v3' });
  d = r.body.documento;
  assert.equal(d.vigente.nome, 'v3');
  assert.equal(d.versao, 3);
  const antes = w.gravacoes();
  for (const body of [{ nome: 'de novo', url: 'https://drive.exemplo.test/alfa-v1' }, { nome: '', url: 'https://a.test/x' }, { nome: 'x', url: 'ftp://a.test/x' }, { nome: 'x', url: 'https://a.test/9', vigente: 'sim' }]) {
    r = await versao(w, d, body);
    assert.equal(r.status, 400, JSON.stringify(body));
  }
  assert.equal(r.body.campo, 'vigente');
  assert.equal(w.gravacoes(), antes);
  for (let i = 4; i <= 50; i++) d = (await versao(w, d, { nome: `v${i}`, url: `https://a.test/v${i}` })).body.documento;
  assert.equal(d.total_versoes, 50);
  r = await versao(w, d, { nome: 'v51', url: 'https://a.test/v51' });
  assert.equal(r.status, 400);
  assert.equal(r.body.erro, 'limite');
  assert.equal((await ver(w, d.id)).body.documento.total_versoes, 50);
});

test('conflito: quem grava com a versão antiga recebe 409 e nada se perde', async () => {
  const w = m();
  const d = await criar(w);
  const r1 = await versao(w, d, { nome: 'v2 da Ana', url: 'https://a.test/ana' }, comoB);
  assert.equal(r1.status, 201);
  const r2 = await versao(w, d, { nome: 'v2 do Bruno', url: 'https://a.test/bruno' }, comoD);
  assert.equal(r2.status, 409);
  assert.equal(r2.body.erro, 'conflito');
  assert.equal(r2.body.atual.vigente.nome, 'v2 da Ana');
  const r3 = await patch(w, d, { vigente_id: d.vigente.id }, comoD);
  assert.equal(r3.status, 409);
  const final = (await ver(w, d.id)).body.documento;
  assert.deepEqual(final.versoes.map((v) => v.nome), ['v2 da Ana', 'v1 assinada']);
  assert.equal(final.vigente.nome, 'v2 da Ana');
});

test('editar: título, tipo e vigente; versão de outro documento é recusada; sem mudança não grava', async () => {
  const w = m();
  let d = await criar(w);
  const outro = await criar(w, { titulo: 'Outro', versao_inicial: { nome: 'v1', url: 'https://a.test/o' } });
  d = (await versao(w, d, { nome: 'v2', url: 'https://a.test/v2' })).body.documento;
  const v1 = d.versoes[1].id;
  let r = await patch(w, d, { titulo: 'Contrato Alfa revisado', tipo: 'outro', vigente_id: v1 }, comoD);
  assert.equal(r.status, 200);
  d = r.body.documento;
  assert.deepEqual([d.titulo, d.tipo, d.vigente.id, d.versao, d.alterado_por], ['Contrato Alfa revisado', 'outro', v1, 3, D]);
  const antes = w.gravacoes();
  for (const body of [{ vigente_id: outro.vigente.id }, { vigente_id: 7 }, { titulo: '' }, { tipo: 'ata' }, { tipo: null }, { visibilidade: 'todos' }]) {
    r = await patch(w, d, body);
    assert.equal(r.status, 400, JSON.stringify(body));
  }
  r = await patch(w, d, { titulo: 'Contrato Alfa revisado', tipo: 'outro' });
  assert.equal(r.status, 200);
  assert.equal(r.body.documento.versao, 3, 'sem mudança não sobe a versão');
  assert.equal(w.gravacoes(), antes);
  for (const body of [{}, { versao: 0 }, { versao: '3' }]) {
    r = await w.chamar('PATCH', '/documentos/:id', { params: { id: d.id }, body });
    assert.equal(r.status, 400);
  }
  assert.equal((await patch(w, d, { titulo: 'x' }, comoL)).status, 403);
  assert.equal(w.gravacoes(), antes);
});

test('visibilidade: só o dono ou um admin muda; quem não vê o restrito não altera nem descobre', async () => {
  const w = m();
  let d = await criar(w, {}, comoB);
  const antes = w.gravacoes();
  let r = await patch(w, d, { visibilidade: 'restrito' }, comoD);
  assert.equal(r.status, 403);
  assert.equal(r.body.erro, 'sem_permissao');
  assert.equal(w.gravacoes(), antes);
  r = await patch(w, d, { visibilidade: 'equipe', titulo: 'Mesmo título outro' }, comoD);
  assert.equal(r.status, 200, 'mandar o mesmo valor não é mudar');
  d = r.body.documento;
  r = await patch(w, d, { visibilidade: 'restrito' }, comoB);
  assert.equal(r.status, 200);
  d = r.body.documento;
  assert.equal(d.visibilidade, 'restrito');
  const antes2 = w.gravacoes();
  assert.equal((await patch(w, d, { titulo: 'tentativa' }, comoD)).status, 404);
  assert.equal((await versao(w, d, { nome: 'x', url: 'https://a.test/x' }, comoD)).status, 404);
  assert.equal(w.gravacoes(), antes2);
  r = await patch(w, d, { visibilidade: 'equipe' }, comoA);
  assert.equal(r.status, 200, 'admin muda');
  assert.equal(r.body.documento.visibilidade, 'equipe');
});

test('cartão: vínculo de documento pelo id, sem link; código que não é id de documento é recusado', async () => {
  const w = m();
  const d = await criar(w);
  const ok = await w.chamar('POST', '/cartoes', { body: { chave_criacao: chave(), titulo: 'Usa doc', vinculos: [{ tipo: 'documento', codigo: d.id, url: null }] } });
  assert.equal(ok.status, 201);
  assert.deepEqual(ok.body.cartao.vinculos.map((v) => [v.tipo, v.codigo, v.url, v.principal]), [['documento', d.id, null, true]]);
  for (const v of [{ tipo: 'documento', codigo: 'CONTRATO-1', url: null }, { tipo: 'documento', codigo: d.id.toUpperCase(), url: null }, { tipo: 'projeto', codigo: d.id, url: null }]) {
    const r = await w.chamar('POST', '/cartoes', { body: { chave_criacao: chave(), titulo: 'x', vinculos: [v] } });
    assert.equal(r.status, 400, JSON.stringify(v));
  }
  const repetido = await w.chamar('POST', '/cartoes', { body: { chave_criacao: chave(), titulo: 'x', vinculos: [{ tipo: 'documento', codigo: d.id }, { tipo: 'documento', codigo: d.id }] } });
  assert.equal(repetido.status, 400);
  const externo = await w.chamar('POST', '/cartoes', { body: { chave_criacao: chave(), titulo: 'x', vinculos: [{ tipo: 'documento', codigo: 'PRD v2', url: 'https://a.test/prd' }] } });
  assert.equal(externo.status, 201, 'documento com link externo continua como antes');
});

test('dono é sempre quem cria: dono_id no corpo é ignorado', async () => {
  const w = m();
  const r = await w.chamar('POST', '/documentos', { body: novo({ dono_id: B, visibilidade: 'restrito' }), user: comoA });
  assert.equal(r.status, 201);
  assert.equal(r.body.documento.dono_id, A);
  assert.equal(w.models.Documento.linhas[0].data.dono_id, A);
});

test('ids: só os pedidos voltam', async () => {
  const w = m();
  const a = await criar(w, { titulo: 'Um' });
  await criar(w, { titulo: 'Dois', versao_inicial: { nome: 'v1', url: 'https://a.test/2' } });
  const r = await lista(w, { ids: a.id });
  assert.deepEqual(r.body.itens.map((x) => x.titulo), ['Um']);
  assert.equal(r.body.total, 1);
});

test('endereço direto: a linha achada pela chave interna, com outro id, não é o documento', async () => {
  const w = m();
  const d = await criar(w);
  const chaveInterna = crypto.randomUUID();
  w.models.Documento.inserirCru(chaveInterna, { ...w.models.Documento.linhas[0].data, id: crypto.randomUUID(), chave_criacao: 'outra-chave-1' });
  assert.equal((await ver(w, d.id)).status, 200, 'contraste: o id certo abre');
  for (const r of [await ver(w, chaveInterna), await patch(w, { id: chaveInterna, versao: 1 }, { titulo: 'x' }), await versao(w, { id: chaveInterna, versao: 1 }, { nome: 'x', url: 'https://a.test/x' })]) {
    assert.equal(r.status, 404);
  }
});

test('versão que não é objeto: a mensagem pede nome e link', async () => {
  const w = m();
  for (const v of [[], 'v1', 5]) {
    const r = await w.chamar('POST', '/documentos', { body: novo({ versao_inicial: v }) });
    assert.equal(r.status, 400);
    assert.equal(r.body.mensagem, 'Informe o nome e o link da versão.', JSON.stringify(v));
  }
});

