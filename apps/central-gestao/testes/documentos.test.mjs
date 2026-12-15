// Onda 4 · fatia 3: regras de documento da tela, e o contrato com o handler real do servidor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { conferirVersao, ehDocDaCentral, estadoDoDoc, faltaLer, idsDosVinculos, numerarVisiveis, podeMudarQuemVe, registrarLidos } from '../src/lib/documentos.ts';
import { paraApi, paraTexto, resumo } from '../src/lib/vinculos.ts';
import { mundo, A, B } from '../../../packages/api/scripts/central-gestao/testes/_camada.mjs';

const ID = '0b6d3c1e-2f4a-4b5c-8d9e-0f1a2b3c4d5e';
const ID2 = '1c7e4d2f-3a5b-4c6d-9e0f-1a2b3c4d5e6f';
const v = (x) => ({ tipo: 'documento', codigo: '', url: '', ...x });

test('documento da Central: tipo documento, código é id e não há link', () => {
  assert.equal(ehDocDaCentral(v({ codigo: ID })), true);
  assert.equal(ehDocDaCentral(v({ codigo: ` ${ID} ` })), true);
  assert.equal(ehDocDaCentral(v({ codigo: ID, url: 'https://a.test/x' })), false, 'com link é externo');
  assert.equal(ehDocDaCentral(v({ codigo: ID, url: '   ' })), true, 'link em branco não conta');
  assert.equal(ehDocDaCentral(v({ codigo: ID.toUpperCase() })), false, 'o servidor só aceita minúsculas');
  assert.equal(ehDocDaCentral(v({ codigo: 'PRD v2' })), false);
  assert.equal(ehDocDaCentral(v({ tipo: 'projeto', codigo: ID })), false);
});

test('ids a consultar: sem repetir, só documentos da Central', () => {
  assert.deepEqual(idsDosVinculos([v({ codigo: ID }), v({ codigo: ID }), v({ codigo: ID2 }), v({ codigo: 'x', url: 'https://a.test' }), { tipo: 'tck', codigo: 'TCK1', url: '' }]), [ID, ID2]);
  const muitos = Array.from({ length: 25 }, () => v({ codigo: crypto.randomUUID() }));
  assert.equal(idsDosVinculos(muitos).length, 20);
});

test('leitura: o que a resposta não traz fica oculto; sem resposta, aviso', () => {
  const doc = { id: ID, titulo: 'Contrato' };
  assert.deepEqual(faltaLer([ID, ID2], {}), [ID, ID2]);
  const lidos = registrarLidos({}, [ID, ID2], [doc]);
  assert.deepEqual(lidos, { [ID]: doc, [ID2]: 'oculto' });
  assert.deepEqual(faltaLer([ID, ID2], lidos), []);
  assert.deepEqual(estadoDoDoc(ID, lidos, false), { doc });
  assert.deepEqual(estadoDoDoc(ID2, lidos, false), { oculto: true });
  assert.deepEqual(estadoDoDoc('outro', lidos, false), { aviso: 'Carregando o documento…' });
  assert.deepEqual(estadoDoDoc('outro', lidos, true), { aviso: 'Não foi possível ler o documento agora.' });
  assert.deepEqual(estadoDoDoc(ID, lidos, true), { doc }, 'falha depois não apaga o que já foi lido');
  const antes = { [ID]: doc };
  registrarLidos(antes, [ID2], []);
  assert.deepEqual(antes, { [ID]: doc }, 'não altera o objeto recebido');
});

test('numeração conta só as linhas visíveis, sem buraco', () => {
  assert.deepEqual(numerarVisiveis([false, true, false, false]), [1, 0, 2, 3]);
  assert.deepEqual(numerarVisiveis([true, true]), [0, 0]);
  assert.deepEqual(numerarVisiveis([]), []);
});

test('versão: as mesmas recusas do servidor', () => {
  assert.equal(conferirVersao('v1', 'https://a.test/x'), null);
  assert.equal(conferirVersao('  ', 'https://a.test/x'), 'Informe o nome da versão.');
  assert.equal(conferirVersao('n'.repeat(120), 'https://a.test/x'), null);
  assert.equal(conferirVersao('n'.repeat(121), 'https://a.test/x'), 'Nome da versão passa de 120 caracteres.');
  assert.equal(conferirVersao('v1', ' '), 'Informe o link da versão.');
  assert.equal(conferirVersao('v1', 'https://a.test/x y'), 'O link não pode ter espaço.');
  assert.equal(conferirVersao('v1', 'a.test/x'), 'O link não é um endereço válido.');
  assert.equal(conferirVersao('v1', 'http://a.test/x'), 'O link deve ser um endereço https://.');
  assert.equal(conferirVersao('v1', 'https://u:s@a.test/x'), 'O link não pode ter usuário ou senha no endereço.');
  assert.equal(conferirVersao('v1', 'https://u@a.test/x'), 'O link não pode ter usuário ou senha no endereço.', 'só usuário');
});

test('quem vê: só o dono ou um admin muda', () => {
  assert.equal(podeMudarQuemVe({ dono_id: B }, { id: B, role: 'editor' }), true);
  assert.equal(podeMudarQuemVe({ dono_id: B }, { id: A, role: 'admin' }), true);
  assert.equal(podeMudarQuemVe({ dono_id: B }, { id: A, role: 'editor' }), false);
});

test('histórico do cartão não mostra o id do documento', () => {
  assert.equal(resumo([{ tipo: 'documento', codigo: ID, url: null, principal: true }]), 'Documento da Central (principal)');
  assert.equal(resumo([{ tipo: 'documento', codigo: 'PRD v2', url: 'https://a.test/prd', principal: false }]), 'Documento PRD v2');
});

// Contrato: o que a tela monta e lê é o que o handler real aceita e devolve.
async function criarDoc(w, x = {}, user = { id: A, roles: [] }) {
  const r = await w.chamar('POST', '/documentos', { user, body: { chave_criacao: crypto.randomUUID(), titulo: 'Contrato Alfa', tipo: 'contrato', versao_inicial: { nome: 'v1', url: 'https://a.test/v1' }, ...x } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.documento;
}

test('contrato: o vínculo que a tela monta ao escolher um documento é aceito, e a leitura por ids o devolve', async () => {
  const w = mundo();
  const d = await criarDoc(w);
  const texto = paraTexto([{ id: '', tipo: 'documento', codigo: d.id, url: '', principal: true }]);
  const r = await w.chamar('POST', '/cartoes', { body: { chave_criacao: crypto.randomUUID(), titulo: 'Cita o contrato', vinculos: paraApi(texto) } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const salvo = r.body.cartao.vinculos.map((x) => ({ tipo: x.tipo, codigo: x.codigo ?? '', url: x.url ?? '' }));
  assert.deepEqual(idsDosVinculos(salvo), [d.id], 'a tela reconhece o vínculo que o servidor devolve');
  const lidos = await w.chamar('GET', '/documentos', { query: { ids: idsDosVinculos(salvo).join(',') } });
  assert.equal(lidos.status, 200);
  const estado = estadoDoDoc(d.id, registrarLidos({}, [d.id], lidos.body.itens), false);
  assert.equal(estado.doc.titulo, 'Contrato Alfa');
  assert.equal(estado.doc.vigente.url, 'https://a.test/v1');
  const aberto = await w.chamar('GET', '/documentos/:id', { params: { id: d.id } });
  assert.deepEqual(aberto.body.cartoes.map((c) => c.titulo), ['Cita o contrato']);
});

test('contrato: restrito de outra pessoa fica oculto no cartão de quem não vê', async () => {
  const w = mundo();
  const d = await criarDoc(w, { visibilidade: 'restrito' }, { id: A, roles: [] });
  w.models.Profile.inserirCru('pkE', { id: 'usr-e-0009', name: 'Pessoa E', role: 'editor', active: true });
  const r = await w.chamar('GET', '/documentos', { query: { ids: d.id }, user: { id: 'usr-e-0009', roles: [] } });
  assert.equal(r.status, 200);
  assert.deepEqual(estadoDoDoc(d.id, registrarLidos({}, [d.id], r.body.itens), false), { oculto: true });
  const dono = await w.chamar('GET', '/documentos', { query: { ids: d.id } });
  assert.equal(estadoDoDoc(d.id, registrarLidos({}, [d.id], dono.body.itens), false).doc.id, d.id, 'contraste: o dono vê');
});

test('contrato: as recusas da tela batem com as mensagens do servidor', async () => {
  const w = mundo();
  for (const [nome, url] of [['', 'https://a.test/x'], ['n'.repeat(121), 'https://a.test/x'], ['v1', ''], ['v1', 'https://a.test/x y'], ['v1', 'http://a.test/x'], ['v1', 'https://u:s@a.test/x'], ['v1', 'https://u@a.test/x'], ['v1', 'a.test/x']]) {
    const tela = conferirVersao(nome, url);
    const r = await w.chamar('POST', '/documentos', { body: { chave_criacao: crypto.randomUUID(), titulo: 'X', tipo: 'outro', versao_inicial: { nome, url } } });
    assert.equal(r.status, 400, `${nome.slice(0, 5)} ${url}`);
    assert.equal(tela, r.body.mensagem, `${nome.slice(0, 5)} ${url}`);
  }
});
