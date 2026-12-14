// Onda 3: situação do vínculo na origem. GET /origens (Central) falando com o GET /tickets/origens REAL do Portal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mundo, A, B, INATIVO } from './_camada.mjs';
import { fontes } from './_fontes.mjs';
import { todosHandlers, compilar, arqGerado } from './_carregar.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(AQUI, '../../../../..');
const codigo = () => todosHandlers(fs.readFileSync(arqGerado('portal-suporte'), 'utf8')).filter((h) => h.method === 'GET' && h.path === '/tickets/origens');
const SITE = 'https://suporte.arara-tech.com/admin/';
const UP = '2026-12-10T12:00:00.000Z';
const SEM = { data: null, fonte: null };

const perfis = () => [
  { id: A, role: 'support', full_name: 'Pessoa A' },
  { id: B, role: 'user' },
  { id: 'dev1', role: 'developer', name: 'Dev Um' },
  { id: 'linha9', user_id: 'conta9', role: 'support', full_name: 'Pessoa Nove' },
  { id: 'semnome', role: 'support', email: 'privado@exemplo.test' },
];
const dev = (id, extra) => ({ id, quadro: 'dev', status: 'em_desenvolvimento', updated_at: UP, ...extra });
const tickets = () => [
  { id: 't1', ticket_number: 'TCK001002', title: 'SEGREDO titulo', description: 'SEGREDO desc', company_name: 'SEGREDO cliente', status: 'em_atendimento', assigned_to: A, updated_at: UP },
  { id: 't2', ticket_number: 'TCK000007', status: 'fechado', updated_at: UP },
  { id: 't3', ticket_number: 'TCK000008', status: 'triagem', assignedTo: 'conta9' },
  { id: 't4', ticket_number: 'TCK000009', status: 'triagem', assigned_to: 'sumiu' },
  { id: 't5', ticket_number: 'TCK000010', status: 'triagem', assigned_to: 'semnome' },
  { id: 'r1', ticket_number: 'TCK000050', status: 'triagem' },
  { id: 'r2', ticket_number: 'TCK000050', status: 'triagem' },
  dev('d1', { dev_ticket_number: 'DEV-00194', ticket_number: 'DEV-00194', origem_ticket_id: 't1', previsao_entrega: '2026-12-30', assigned_to: 'dev1' }),
  dev('d2', { dev_ticket_number: 'DEV-00195', ticket_number: 'TCK000195', projeto_id: 'p1', origem_ticket_id: 't1', previsao_entrega: '2026-12-20', esforco_entrega: 'asap' }),
  dev('d3', { dev_ticket_number: 'DEV-00196', esforco_entrega: 'asap', previsao_entrega: '2026-12-20' }),
  dev('d4', { dev_ticket_number: 'DEV-00197', origem_ticket_id: 't2', previsao_entrega: '2026-12-21' }),
  dev('d5', { dev_ticket_number: 'DEV-00198', status: 'aplicado_no_cliente', previsao_entrega: '2026-12-01' }),
  dev('d6', { ticket_number: 'TCK000300' }), // antigo, sem número próprio: o quadro mostra DEV-00300
  dev('d7', { dev_ticket_number: 'DEV-00400', ticket_number: 'TCK000301' }), // número próprio manda: não é o DEV-00301
];
const slas = () => [
  { id: 's1', ticket_id: 't1', resolution_deadline: '2026-12-15T21:00:00.000Z' },
  { id: 's2', ticket_id: 't2', resolution_deadline: null },
];
const TODOS = { 'portal-suporte': [A, B, 'sem-perfil', 'fora'] };
function cena(op = {}) {
  const f = fontes({ membros: TODOS, ...op, suporte: { perfis: perfis(), tickets: tickets(), slas: slas(), ...op.suporte } });
  const w = mundo({ fetch: f.fetch });
  return { f, w, ler: (query, user) => w.chamar('GET', '/origens', { query, user }) };
}
// Direto no handler do Portal, como a plataforma chama.
function portal(op = {}) {
  const { f } = cena(op);
  const h = compilar(codigo()[0].code);
  return { m: f.modelos.suporte, ler: (query, user = { id: A, roles: [] }, headers = {}) => h({ method: 'GET', params: {}, headers, query, user, models: f.modelos.suporte }) };
}
const um = async (c, pedido) => (await c.ler(pedido)).body.itens[0];

test('o literal do Portal aparece uma vez e é igual à fonte legível', { skip: !!process.env.CG_GEN_PORTAL_SUPORTE }, () => {
  const h = codigo();
  assert.equal(h.length, 1);
  assert.equal(h[0].authMode, 'actor');
  assert.equal(h[0].code, fs.readFileSync(path.join(AQUI, '../fontes/suporte-tickets-origens.js'), 'utf8'));
});

test('chamado pelo código: situação, link e só os campos combinados', async () => {
  const c = cena();
  const r = await c.ler({ codigos: 'TCK001002' });
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.state, r.body.reason_code], ['ok', null]);
  assert.ok(!Number.isNaN(Date.parse(r.body.lido_em)));
  assert.deepEqual(r.body.itens, [{
    pedido: { codigo: 'TCK001002', id: null }, estado: 'ok', tipo: 'tck', id: 't1', codigo: 'TCK001002', url: SITE + 'tickets/view/?id=t1',
    status: 'em_atendimento', status_nome: 'Em Atendimento', responsavel: 'Pessoa A', prazo: { data: '2026-12-15T21:00:00.000Z', fonte: 'sla' }, atualizado_em: UP,
  }]);
  assert.equal(JSON.stringify((await portal().ler({ codigos: 'TCK001002' })).body).includes('SEGREDO'), false, 'a origem também não devolve');
});

test('cartão Dev pelo código: link direto do cartão e nome do status do quadro', async () => {
  const x = await um(cena(), { codigos: 'DEV-00194' });
  assert.deepEqual([x.tipo, x.id, x.codigo, x.url, x.status_nome, x.responsavel], ['dev', 'd1', 'DEV-00194', SITE + 'kanban-dev/?cardId=d1', 'Em Desenvolvimento', 'Dev Um']);
});

test('código em minúscula ou sem zeros acha o mesmo registro; sem prefixo ou com lixo é inválido', async () => {
  const p = portal();
  for (const [cod, id] of [['tck1002', 't1'], ['TCK-1002', 't1'], ['dev194', 'd1'], ['Dev-194', 'd1']]) assert.equal((await um(p, { codigos: cod })).id, id, cod);
  for (const cod of ['1002', 'TCK', 'PRJ-004', 'TCK10020x', 'DEV-1234567890']) assert.equal((await um(p, { codigos: cod })).estado, 'invalido', cod);
});

test('TCK é chamado e DEV é quadro dev; cartão antigo responde pelo número que o quadro mostra', async () => {
  const p = portal();
  assert.equal((await um(p, { codigos: 'TCK000195' })).estado, 'nao_encontrado', 'número de chamado gravado num cartão Dev não é chamado');
  assert.deepEqual([(await um(p, { codigos: 'DEV-00300' })).id, (await um(p, { codigos: 'DEV-00300' })).codigo], ['d6', 'DEV-00300']);
  assert.equal((await um(p, { codigos: 'DEV-00301' })).estado, 'nao_encontrado', 'o número próprio manda');
  assert.equal((await um(p, { codigos: 'DEV-00400' })).id, 'd7');
  assert.equal((await um(p, { codigos: 'DEV-01002' })).estado, 'nao_encontrado');
  const q = portal({ suporte: { tickets: [{ id: 'z', ticket_number: 'DEV-00500', status: 'triagem' }] } });
  assert.equal((await um(q, { codigos: 'DEV-00500' })).estado, 'nao_encontrado', 'registro do suporte não responde por código DEV');
});

test('dois registros com o código: não escolhe; um só registro achado por dois caminhos não é ambíguo', async () => {
  const p = portal();
  assert.deepEqual(await um(p, { codigos: 'TCK000050' }), { pedido: { codigo: 'TCK000050' }, estado: 'ambiguo' });
  assert.equal((await um(p, { codigos: 'DEV-00194' })).estado, 'ok');
});

test('pelo id: acha, não acha, e id fora do formato nem chega ao banco', async () => {
  const p = portal();
  const r = await p.ler({ ids: 'd1,nada,x y' });
  assert.deepEqual(r.body.itens.map((x) => [x.pedido.id, x.estado]), [['d1', 'ok'], ['nada', 'nao_encontrado'], ['x y', 'invalido']]);
  assert.deepEqual(p.m.Ticket.chamadas.findById, ['d1', 'nada']);
});

test('prazo: SLA no chamado; no Dev, projeto, ASAP, SLA da origem e previsão, nessa ordem; encerrado não tem', async () => {
  const p = portal();
  const prazo = async (ids) => (await um(p, { ids })).prazo;
  assert.deepEqual(await prazo('t1'), { data: '2026-12-15T21:00:00.000Z', fonte: 'sla' });
  assert.deepEqual(await prazo('t3'), SEM);
  assert.deepEqual(await prazo('d1'), { data: '2026-12-15T21:00:00.000Z', fonte: 'sla' });
  assert.deepEqual(await prazo('d2'), { data: '2026-12-20', fonte: 'previsao' });
  assert.deepEqual(await prazo('d3'), { data: null, fonte: 'asap' });
  assert.deepEqual(await prazo('d4'), { data: '2026-12-21', fonte: 'previsao' });
  assert.deepEqual(await prazo('d5'), SEM);
  const q = portal({ suporte: { slas: [{ ticket_id: 't2', resolution_deadline: UP }] } });
  assert.deepEqual((await um(q, { ids: 't2' })).prazo, SEM, 'chamado fechado');
});

test('falha ao ler SLA ou pessoa não derruba e não parece ausência', async () => {
  const p = portal();
  p.m.SLATracking.falhar.findMany = true;
  assert.deepEqual((await um(p, { ids: 't1' })).prazo, { data: null, fonte: 'indisponivel' });
  p.m.Profile.findMany = async () => { throw new Error('x'); };
  assert.equal((await um(p, { ids: 't4' })).responsavel, 'Responsável não identificado');
});

test('responsável: por id, por conta, sem cadastro, sem nome (nunca o e-mail) e ninguém', async () => {
  const r = await portal().ler({ ids: 't1,t3,t4,t5,t2' });
  assert.deepEqual(r.body.itens.map((x) => x.responsavel), ['Pessoa A', 'Pessoa Nove', 'Responsável não identificado', 'Responsável não identificado', null]);
});

test('Portal: sem pessoa 401; cliente, sem perfil e desativado 403; suporte 200', async () => {
  const p = portal({ suporte: { perfis: [...perfis(), { id: 'fora', role: 'admin', active: false }] } });
  const st = async (user) => (await p.ler({ ids: 't1' }, user)).status;
  assert.equal(await st({ type: 'apiKey', scopes: [] }), 401);
  assert.equal(await st({ id: B, roles: ['admin'] }), 403, 'nível do cliente, mesmo com papel de plataforma');
  assert.equal(await st({ id: 'sem-perfil' }), 403);
  assert.equal(await st({ id: 'fora' }), 403);
  assert.equal(p.m.Ticket.chamadas.findById.length, 0, 'recusa não lê o registro');
  assert.equal(await st({ id: A }), 200);
});

test('Portal: de 1 a 20 por chamada, somando códigos e ids, na ordem pedida', async () => {
  const p = portal();
  const ids = (n) => Array.from({ length: n }, (_, i) => 'x' + i).join(',');
  for (const q of [{}, { codigos: '' }, { ids: ' , ' }, { ids: ids(21) }, { ids: ids(20), codigos: 'TCK1' }, { codigos: ['TCK1', 'TCK2'], ids: 't1' }]) assert.equal((await p.ler(q)).status, 400, JSON.stringify(q).slice(0, 60));
  const r = await p.ler({ ids: ids(19), codigos: 'TCK1002' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.itens.map((x) => x.pedido.codigo || x.pedido.id), ['TCK1002', ...ids(19).split(',')]);
  assert.equal(r.body.complete, true);
});

test('Central: filtro inválido é recusado sem consultar a origem', async () => {
  const c = cena();
  const ids = (n) => Array.from({ length: n }, (_, i) => 'x' + i).join(',');
  for (const q of [{}, { codigos: '' }, { codigos: 'a b' }, { codigos: 'TCK1,' }, { ids: 'x&mes=1' }, { ids: ['a'] }, { ids: ['a'], codigos: 'TCK1' }, { ids: ids(21) }, { ids: ids(20), codigos: 'TCK1' }]) {
    const r = await c.ler(q);
    assert.deepEqual([r.status, r.body.erro], [400, 'filtro_invalido'], JSON.stringify(q).slice(0, 60));
  }
  assert.equal(c.f.chamadas.length, 0);
  assert.equal((await c.ler({ ids: ids(19), codigos: 'TCK1' })).body.itens.length, 20);
});

test('Central: usa o login de quem consulta; cadastro desativado e chave sem pessoa não passam', async () => {
  const c = cena();
  assert.equal((await c.ler({ ids: 't1' }, { id: INATIVO, roles: [] })).status, 403);
  assert.equal((await c.ler({ ids: 't1' }, { type: 'apiKey' })).status, 401);
  assert.equal(c.f.chamadas.length, 0);
  await c.ler({ ids: 't1', codigos: 'TCK1' });
  assert.equal(c.f.chamadas[0].url, 'https://api.arara-tech.com/v1/r/portal-suporte/tickets/origens?codigos=TCK1&ids=t1');
  assert.equal(c.f.chamadas[0].init.headers.authorization, 'Bearer ' + A);
});

test('Central: sem permissão na origem, origem fora, rota ausente e corpo estranho viram estado, sem itens', async () => {
  const ver = async (c, user) => { const r = await c.ler({ ids: 't1' }, user); return [r.status, r.body.state, r.body.reason_code, r.body.itens.length]; };
  assert.deepEqual(await ver(cena(), { id: B, roles: [] }), [200, 'sem_permissao', 'sem_permissao', 0]);
  assert.deepEqual(await ver(cena({ falhar: { 'portal-suporte': 'throw' } })), [200, 'erro', 'falha_leitura', 0]);
  assert.deepEqual(await ver(cena({ falhar: { 'portal-suporte': 'truncated' } })), [200, 'erro', 'falha_leitura', 0]);
  assert.deepEqual(await ver(cena({ suporte: { semRota: true } })), [200, 'sem_configuracao', 'fonte_nao_configurada', 0]);
  const w = mundo({ fetch: async () => ({ status: 200, headers: {}, body: '{"complete":true}' }) });
  const r = await w.chamar('GET', '/origens', { query: { ids: 't1' } });
  assert.deepEqual([r.body.state, r.body.reason_code, r.body.itens], ['erro', 'falha_leitura', []]);
});

test('Central: campo a mais e link sem https da origem não passam', async () => {
  const w = mundo({ fetch: async () => ({ status: 200, headers: {}, body: JSON.stringify({ complete: true, itens: [{ pedido: { id: 't1' }, estado: 'ok', tipo: 'tck', id: 't1', url: 'javascript:alert(1)', titulo: 'x', responsavel: { nome: 'y' } }] }) }) });
  const [x] = (await w.chamar('GET', '/origens', { query: { ids: 't1' } })).body.itens;
  assert.deepEqual([x.url, x.responsavel, 'titulo' in x, x.prazo], [null, null, false, SEM]);
});

test('nada é gravado, nem no Portal nem na Central', async () => {
  const c = cena();
  assert.equal((await c.ler({ ids: 't1,d1,nada', codigos: 'TCK1002,DEV-1' })).body.itens.length, 5);
  assert.equal(c.w.gravacoes() + Object.values(c.f.modelos.suporte).reduce((s, m) => s + m.gravacoes(), 0), 0);
});

test('nomes de status iguais aos da tela do Portal', () => {
  const fonte = codigo()[0].code;
  const pares = (texto, nome) => {
    const i = texto.indexOf(nome);
    assert.ok(i >= 0, nome);
    return Object.fromEntries([...texto.slice(i, texto.indexOf('}', i)).matchAll(/(\w+):\s*['"]([^'"]+)['"]/g)].map((m) => [m[1], m[2]]));
  };
  const lib = path.join(REPO, 'apps/portal-suporte/app/lib');
  const tck = pares(fs.readFileSync(path.join(lib, 'ticket-status.ts'), 'utf8'), 'export const STATUS_LABELS');
  const devs = pares(fs.readFileSync(path.join(lib, 'kanban-dev.ts'), 'utf8'), 'export const DEV_LABELS');
  assert.ok(Object.keys(tck).length === 16 && Object.keys(devs).length === 11);
  assert.deepEqual(pares(fonte, 'tck: {\n      novos'), tck);
  assert.deepEqual(pares(fonte, 'dev: {\n      no_status'), devs);
});

test('sentinela: 18 casos', () => {});
