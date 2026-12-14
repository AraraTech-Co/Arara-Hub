// Onda 3, fatia 3: número que abre a lista. GET /lista (Central) com o GET /tickets/lista-gestao REAL do Portal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mundo, A, B, INATIVO, hojeSP } from './_camada.mjs';
import { fontes } from './_fontes.mjs';
import { todosHandlers, compilar, arqGerado } from './_carregar.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const fonte = (n) => fs.readFileSync(path.join(AQUI, '../fontes/' + n), 'utf8');
const literais = () => todosHandlers(fs.readFileSync(arqGerado('portal-suporte'), 'utf8')).filter((h) => h.method === 'GET' && h.path === '/tickets/lista-gestao');
const SITE = 'https://suporte.arara-tech.com/admin/';
const MES = '2026-11';
const PORTAL = ['tickets.ativos', 'tickets.sem_responsavel', 'tickets.criados_periodo', 'dev.ativos', 'dev.sem_responsavel', 'dev.previsao_vencida'];
const PROPRIOS = ['marketing.criados_periodo', 'marketing.nao_concluidos', 'kanban.para_decidir', 'kanban.em_andamento', 'kanban.aguardando', 'kanban.concluidos_periodo', 'kanban.vencidos'];

const perfis = () => [
  { id: A, role: 'support', full_name: 'Pessoa A' },
  { id: B, role: 'user' },
  { id: 'linha9', user_id: 'conta9', role: 'support', full_name: 'Pessoa Nove' },
  { id: 'semnome', role: 'support', email: 'privado@exemplo.test' },
];
const tk = (id, status, x = {}) => ({ id, status, title: 'Título ' + id, company_name: 'SEGREDO', description: 'SEGREDO', created_at: '2026-10-01T12:00:00.000Z', updated_at: '2026-11-01T12:00:00.000Z', ...x });
const dev = (id, status, x = {}) => tk(id, status, { quadro: 'dev', ...x });
const tickets = () => [
  tk('t1', 'em_atendimento', { ticket_number: 'TCK000001', assigned_to: A, updated_at: '2026-11-05T12:00:00.000Z' }),
  tk('t2', 'triagem', { ticket_number: 'TCK000002', updated_at: '2026-11-09T12:00:00.000Z', quadro: 'suporte' }),
  tk('t3', 'pendencia_dev', { assignedTo: 'conta9', created_at: '2026-12-01T02:00:00.000Z', updated_at: '2026-11-07T12:00:00.000Z' }), // 30/11 em SP
  tk('t4', 'fechado', { created_at: '2026-11-02T12:00:00.000Z' }),
  tk('t5', 'triagem', { is_archived: true, created_at: '2026-11-02T12:00:00.000Z' }),
  tk('t6', 'resolvido', { created_at: '2026-12-01T12:00:00.000Z' }),
  dev('d1', 'em_desenvolvimento', { dev_ticket_number: 'DEV-00010', assigned_to: 'semnome', previsao_entrega: hojeSP(-1) + 'T12:00:00' }),
  dev('d2', 'backlog', { dev_ticket_number: 'DEV-00011', previsao_entrega: hojeSP(-5), created_at: '2026-11-02T12:00:00.000Z' }),
  dev('d3', 'no_status', { dev_ticket_number: 'DEV-00012', previsao_entrega: hojeSP(0) }),
  dev('d4', 'pausado', { ticket_number: 'TCK000300', assignedTo: A, previsao_entrega: null }),
  dev('d5', 'aplicado_no_cliente', { previsao_entrega: hojeSP(-5) }),
  dev('d6', 'descartado', { previsao_entrega: hojeSP(-5) }),
  dev('d7', 'fechado', { previsao_entrega: hojeSP(-5) }),
  dev('d8', 'em_testes', { assigned_to: 'sumiu', previsao_entrega: 'sem data' }),
];
const TODOS = { 'portal-suporte': [A, B, 'sem-perfil'], 'portal-crm': [A, B], 'portal-horas': [A, B], 'central-gestao': [A, B] };
function cena(op = {}) {
  const f = fontes({ membros: TODOS, ...op, suporte: { perfis: perfis(), tickets: tickets(), ...op.suporte } });
  const w = mundo({ fetch: f.fetch });
  return {
    f, w,
    ler: (query, user) => w.chamar('GET', '/lista', { query, user }),
    resumo: (user) => w.chamar('GET', '/resumo', { query: { mes: MES }, user }),
  };
}
const ids = (r) => r.body.itens.map((i) => i.id);
const valor = (r, k) => r.body.areas.flatMap((a) => a.indicadores).find((i) => i.metric_key === k);

function proprios(w) {
  const c = (id, x) => w.models.Cartao.inserirCru('pk-' + id, { id, chave_criacao: 'k' + id, titulo: id, status: 'para_decidir', responsavel_id: null, prazo: null, criado_por: A, criado_em: '2026-01-01T00:00:00.000Z', alterado_por: A, alterado_em: '2026-01-01T00:00:00.000Z', concluido_em: null, arquivado: false, versao: 1, ...x });
  c('pd', {});
  c('v1', { prazo: hojeSP(-1) });
  c('v9', { status: 'em_andamento', prazo: hojeSP(-9) });
  c('hoje', { status: 'em_andamento', prazo: hojeSP(0), alterado_em: '2026-02-01T00:00:00.000Z' });
  c('ag', { status: 'aguardando' });
  c('nov', { status: 'concluido', concluido_em: '2026-11-10T15:00:00.000Z', prazo: hojeSP(-30) });
  c('virada', { status: 'concluido', concluido_em: '2026-12-01T02:00:00.000Z' });
  c('out', { status: 'concluido', concluido_em: '2026-10-10T15:00:00.000Z' });
  c('dez', { status: 'concluido', concluido_em: '2026-12-01T12:00:00.000Z' });
  c('ruim', { status: 'concluido', concluido_em: 'não é data' });
  c('arq', { status: 'aguardando', arquivado: true, prazo: hojeSP(-3) });
  const m = (id, x) => w.models.RegistroMarketing.inserirCru('pm-' + id, { id, chave_criacao: 'm' + id, titulo: id, status: 'planejado', responsavel_id: null, data_referencia: '2026-11-10', criado_por: A, criado_em: '2026-10-01T00:00:00.000Z', alterado_por: A, alterado_em: '2026-01-01T00:00:00.000Z', versao: 1, ...x });
  m('m1', {});
  m('m2', { status: 'concluido' });
  m('m3', { status: 'em_andamento', data_referencia: '2026-12-01' });
  m('m4', { status: 'cancelado', data_referencia: null, criado_em: '2026-12-01T02:00:00.000Z' });
  m('m5', { titulo: 5 });
}

test('o literal da lista aparece uma vez e é igual à fonte legível', { skip: !!process.env.CG_GEN_PORTAL_SUPORTE }, () => {
  assert.equal(literais().length, 1);
  assert.equal(literais()[0].code, fonte('suporte-tickets-lista.js'));
  assert.equal(literais()[0].authMode, 'actor');
});

test('a regra dos indicadores e os nomes são os mesmos nas rotas do Portal', () => {
  const entre = (s, a, b) => { assert.equal(s.split(a).length, 2, a); return s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a))); };
  const [res, lis, ori] = ['resumo', 'lista', 'origens'].map((n) => fonte(`suporte-tickets-${n}.js`));
  const regra = ['  // ── Regra dos indicadores', '  // ── Fim da regra'];
  assert.ok(entre(res, ...regra).length > 1500);
  assert.equal(entre(lis, ...regra), entre(res, ...regra));
  for (const t of [entre(ori, '  var NOMES = {', '  // Encerrado'), entre(ori, '  function tipoDe', '  async function porCodigo'), entre(ori, '  var pessoas = {}', '  // Prazo do SLA')]) {
    assert.ok(t.length > 300 && lis.includes(t.trimEnd()), t.slice(0, 40));
  }
});

test('cada número do Resumo é igual ao total e às linhas da sua lista', async () => {
  const c = cena();
  proprios(c.w);
  const r = await c.resumo();
  const esperado = {
    'tickets.ativos': 3, 'tickets.sem_responsavel': 1, 'tickets.criados_periodo': 2,
    'dev.ativos': 5, 'dev.sem_responsavel': 2, 'dev.previsao_vencida': 2,
    'marketing.criados_periodo': 3, 'marketing.nao_concluidos': 2,
    'kanban.para_decidir': 2, 'kanban.em_andamento': 2, 'kanban.aguardando': 1, 'kanban.concluidos_periodo': 2, 'kanban.vencidos': 2,
  };
  assert.deepEqual(Object.keys(esperado), [...PORTAL, ...PROPRIOS]);
  for (const [k, n] of Object.entries(esperado)) {
    const l = await c.ler({ indicador: k, mes: MES });
    assert.equal(l.status, 200, k);
    assert.equal(valor(r, k).value, n, k + ' no Resumo');
    assert.equal(valor(r, k).tem_lista, true, k);
    assert.equal(l.body.total, n, k + ' na lista');
    assert.equal(l.body.itens.length, n, k + ' em linhas');
    assert.equal(l.body.label, valor(r, k).label);
    assert.equal(l.body.universe, valor(r, k).universe);
    assert.equal(l.body.proximo_offset, null);
  }
  const semLista = r.body.areas.flatMap((a) => a.indicadores).filter((i) => !i.tem_lista).map((i) => i.metric_key);
  assert.deepEqual(semLista.filter((k) => !/^(vendas|horas)\./.test(k)), ['tickets.resolvidos_periodo']);
  assert.equal(semLista.length, 1 + 4 + 5);
  assert.equal(c.w.gravacoes() + Object.values(c.f.modelos.suporte).reduce((s, m) => s + m.gravacoes(), 0), 0);
});

test('o bloco Kanban Dev diz quantos estão sem data de previsão', async () => {
  const r = await cena().resumo();
  const a = r.body.areas.find((x) => x.area_key === 'dev');
  assert.deepEqual([a.label, a.state, a.reason_code], ['Kanban Dev', 'ok', null]);
  assert.deepEqual(a.indicadores.map((i) => [i.metric_key, i.value, i.detail]), [['dev.ativos', 5, null], ['dev.sem_responsavel', 2, null], ['dev.previsao_vencida', 2, '2 sem data de previsão']]);
  const um = await cena({ suporte: { tickets: [dev('x', 'backlog')] } }).resumo();
  assert.equal(valor(um, 'dev.previsao_vencida').detail, '1 sem data de previsão');
  const zero = await cena({ suporte: { tickets: [] } }).resumo();
  assert.equal(valor(zero, 'dev.previsao_vencida').detail, null);
  assert.equal(valor(zero, 'dev.ativos').value, 0, 'zero real');
});

test('quem entra em cada lista do Portal, e em que ordem', async () => {
  const { ler } = cena();
  assert.deepEqual(ids(await ler({ indicador: 'tickets.ativos' })), ['t2', 't3', 't1'], 'o que mudou por último primeiro');
  assert.deepEqual(ids(await ler({ indicador: 'tickets.sem_responsavel' })), ['t2']);
  assert.deepEqual(ids(await ler({ indicador: 'tickets.criados_periodo', mes: MES })), ['t3', 't4'], 'virada do mês em São Paulo; o mais novo primeiro');
  assert.deepEqual(ids(await ler({ indicador: 'dev.ativos' })), ['d1', 'd2', 'd3', 'd4', 'd8'], 'empate pelo id');
  assert.deepEqual(ids(await ler({ indicador: 'dev.sem_responsavel' })), ['d2', 'd3']);
  assert.deepEqual(ids(await ler({ indicador: 'dev.previsao_vencida' })), ['d2', 'd1'], 'a mais atrasada primeiro; a de hoje não venceu');
});

test('a linha do Portal: campos, nomes e nada além', async () => {
  const { ler } = cena();
  const por = Object.fromEntries((await ler({ indicador: 'tickets.ativos' })).body.itens.map((i) => [i.id, i]));
  assert.deepEqual(por.t1, { tipo: 'tck', id: 't1', codigo: 'TCK000001', titulo: 'Título t1', status_nome: 'Em Atendimento', responsavel: 'Pessoa A', previsao: null, criado_em: '2026-10-01T12:00:00.000Z', atualizado_em: '2026-11-05T12:00:00.000Z', url: SITE + 'tickets/view/?id=t1' });
  assert.equal(por.t2.responsavel, null);
  assert.equal(por.t3.responsavel, 'Pessoa Nove', 'pelo id da conta');
  assert.equal(por.t3.codigo, null);
  const r = await ler({ indicador: 'dev.ativos' });
  const d = Object.fromEntries(r.body.itens.map((i) => [i.id, i]));
  assert.equal(d.d1.url, SITE + 'kanban-dev/?cardId=d1');
  assert.deepEqual([d.d1.tipo, d.d1.codigo, d.d1.previsao, d.d1.responsavel], ['dev', 'DEV-00010', hojeSP(-1), 'Responsável não identificado']);
  assert.deepEqual([d.d4.codigo, d.d4.previsao, d.d3.status_nome], ['DEV-00300', null, 'Backlog']);
  assert.equal(d.d8.responsavel, 'Responsável não identificado');
  assert.doesNotMatch(JSON.stringify(r.body), /SEGREDO|exemplo\.test/);
});

test('listas da Central: quem entra, ordem e o registro inteiro', async () => {
  const { w, ler } = cena();
  proprios(w);
  assert.deepEqual(ids(await ler({ indicador: 'kanban.concluidos_periodo', mes: MES })), ['nov', 'virada'], 'só os do mês');
  assert.deepEqual(ids(await ler({ indicador: 'kanban.concluidos_periodo', mes: '2026-12' })), ['dez']);
  assert.deepEqual(ids(await ler({ indicador: 'kanban.vencidos' })), ['v9', 'v1'], 'o mais atrasado primeiro');
  assert.deepEqual(ids(await ler({ indicador: 'kanban.em_andamento' })), ['hoje', 'v9'], 'o que mudou por último primeiro');
  assert.deepEqual(ids(await ler({ indicador: 'kanban.para_decidir' })), ['pd', 'v1']);
  assert.deepEqual(ids(await ler({ indicador: 'kanban.aguardando' })), ['ag']);
  const mk = await ler({ indicador: 'marketing.criados_periodo', mes: MES });
  assert.deepEqual(ids(mk), ['m1', 'm2', 'm4']);
  assert.deepEqual(ids(await ler({ indicador: 'marketing.nao_concluidos' })), ['m1', 'm3']);
  assert.equal(mk.body.itens[0].tipo, 'marketing');
  assert.equal(mk.body.itens[0].registro.data_referencia, '2026-11-10');
  const v = (await ler({ indicador: 'kanban.vencidos' })).body.itens[0];
  const direto = (await w.chamar('GET', '/cartoes', { query: { vencidos: '1' } })).body.itens[0];
  assert.equal(v.tipo, 'cartao');
  assert.deepEqual(v.registro, direto, 'o mesmo cartão que o quadro recebe');
  assert.equal('chave_criacao' in v.registro || 'chave_criacao' in mk.body.itens[0].registro, false);
});

test('envelope: área, período só no que é do período, hora da leitura', async () => {
  const { w, ler } = cena();
  proprios(w);
  const p = (await ler({ indicador: 'kanban.concluidos_periodo', mes: MES })).body;
  assert.deepEqual([p.area, p.tipo, p.state, p.reason_code], ['Kanban da gestão', 'periodo', 'ok', null]);
  assert.deepEqual(p.periodo, { mes: MES, inicio: '2026-11-01', fim: '2026-12-01' });
  assert.ok(Math.abs(Date.now() - new Date(p.lido_em).getTime()) < 60000);
  const a = (await ler({ indicador: 'dev.ativos', mes: MES })).body;
  assert.deepEqual([a.area, a.tipo, a.periodo], ['Kanban Dev', 'agora', null]);
  assert.equal((await ler({ indicador: 'kanban.concluidos_periodo' })).body.periodo.mes, hojeSP().slice(0, 7), 'sem mês, o corrente');
});

test('mais de 500 registros: total inteiro, páginas de 50 sem repetir nem faltar', async () => {
  const muitos = [];
  for (let i = 0; i < 1130; i++) muitos.push(tk('n' + i, i % 2 ? 'triagem' : 'fechado'));
  const { w, ler, resumo } = cena({ suporte: { tickets: muitos } });
  for (let i = 0; i < 620; i++) w.models.Cartao.inserirCru('c' + i, { id: 'c' + i, titulo: 'c' + i, status: 'aguardando', arquivado: false, alterado_em: '2026-01-01T00:00:00.000Z' });
  for (const [k, n] of [['tickets.ativos', 565], ['kanban.aguardando', 620]]) {
    const vistos = new Set();
    let offset = 0, paginas = 0;
    while (offset !== null) {
      const r = await ler({ indicador: k, offset: String(offset) });
      assert.equal(r.body.total, n, k);
      assert.ok(r.body.itens.length <= 50);
      if (r.body.proximo_offset !== null) assert.equal(r.body.itens.length, 50);
      ids(r).forEach((i) => vistos.add(i));
      offset = r.body.proximo_offset;
      paginas += 1;
    }
    assert.equal(vistos.size, n, k);
    assert.equal(paginas, Math.ceil(n / 50));
    assert.equal(valor(await resumo(), k).value, n);
  }
  assert.deepEqual(ids(await ler({ indicador: 'tickets.ativos', offset: '9999' })), []);
});

test('página cheia exata não anuncia outra', async () => {
  const { f, w, ler } = cena({ suporte: { tickets: Array.from({ length: 50 }, (_, i) => tk('n' + i, 'triagem')) } });
  for (let i = 0; i < 50; i++) w.models.Cartao.inserirCru('c' + i, { id: 'c' + i, titulo: 'c', status: 'aguardando', arquivado: false });
  for (const k of ['tickets.ativos', 'kanban.aguardando']) {
    const r = await ler({ indicador: k });
    assert.deepEqual([r.body.total, r.body.itens.length, r.body.proximo_offset], [50, 50, null], k);
  }
  const h = compilar(literais()[0].code);
  const portal = async () => (await h({ method: 'GET', params: {}, query: { indicador: 'tickets.ativos' }, headers: {}, user: { id: A }, models: f.modelos.suporte })).body.proximo_offset;
  assert.equal(await portal(), null, 'no Portal também');
  f.modelos.suporte.Ticket.inserirCru('mais', tk('mais', 'triagem'));
  assert.equal(await portal(), 50);
});

test('quem pode: cliente do Portal vê os totais de chamados, sem Dev e sem lista', async () => {
  const c = cena();
  const eu = { id: B, roles: [] };
  const r = await c.resumo(eu);
  assert.deepEqual([valor(r, 'tickets.ativos').value, valor(r, 'tickets.ativos').tem_lista], [3, false]);
  const d = r.body.areas.find((a) => a.area_key === 'dev');
  assert.deepEqual([d.state, d.reason_code], ['sem_permissao', 'sem_permissao']);
  assert.ok(d.indicadores.every((i) => i.value === null && i.detail === null && i.tem_lista === false));
  for (const k of PORTAL) {
    const l = (await c.ler({ indicador: k, mes: MES }, eu)).body;
    assert.deepEqual([l.state, l.reason_code, l.total, l.proximo_offset, l.itens], ['sem_permissao', 'sem_permissao', null, null, []], k);
  }
  assert.equal((await c.ler({ indicador: 'kanban.aguardando' }, eu)).body.state, 'ok', 'o que é da Central ele vê');
});

test('quem não pode entrar na Central', async () => {
  const { ler, f } = cena();
  assert.equal((await ler({ indicador: 'dev.ativos' }, { type: 'apiKey' })).status, 401);
  assert.equal((await ler({ indicador: 'dev.ativos' }, { id: INATIVO })).status, 403);
  assert.equal(f.chamadas.length, 0);
});

test('rota do Portal direto: 401, 403, 400 e contraste', async () => {
  const h = compilar(literais()[0].code);
  const { f } = cena();
  const ir = (user, query, headers = {}) => h({ method: 'GET', params: {}, query, headers, user, models: f.modelos.suporte });
  assert.equal((await ir({ type: 'apiKey' }, { indicador: 'dev.ativos' })).status, 401);
  assert.equal((await ir({ id: B, roles: ['admin'] }, { indicador: 'dev.ativos' })).status, 403);
  assert.equal((await ir({ id: 'sem-perfil', roles: [] }, { indicador: 'dev.ativos' })).status, 403);
  assert.equal(f.modelos.suporte.Ticket.chamadas.findMany.length, 0, 'recusou sem ler');
  for (const q of [{}, { indicador: 'dev.sem_previsao' }, { indicador: ['dev.ativos'] }, { indicador: 'tickets.criados_periodo' }, { indicador: 'tickets.criados_periodo', mes: '2026-13' }, { indicador: 'dev.ativos', offset: '-1' }, { indicador: 'dev.ativos', offset: ['0'] }]) {
    assert.equal((await ir({ id: A }, q)).status, 400, JSON.stringify(q));
  }
  const ok = await ir({ id: A }, { indicador: 'dev.ativos' });
  assert.deepEqual([ok.status, ok.body.complete, ok.body.total], [200, true, 5]);
  f.modelos.suporte.Profile.inserirCru('off', { id: 'off', role: 'admin', active: false });
  assert.equal((await ir({ id: 'off' }, { indicador: 'dev.ativos' })).status, 403, 'desativado');
});

test('pedido inválido na Central → 400, sem consultar ninguém', async () => {
  const { ler, f } = cena();
  for (const q of [{}, { indicador: 'vendas.vendido' }, { indicador: 'tickets.resolvidos_periodo' }, { indicador: 'constructor' }, { indicador: ['dev.ativos'] }, { indicador: 'dev.ativos', offset: 'x' }, { indicador: 'dev.ativos', offset: ['0'] }, { indicador: 'dev.ativos', mes: '2026-13' }]) {
    assert.equal((await ler(q)).status, 400, JSON.stringify(q));
  }
  assert.equal(f.chamadas.length, 0);
});

test('consulta ao Portal: só leitura, com o login de quem pede e o mês só quando conta', async () => {
  const { ler, f } = cena();
  await ler({ indicador: 'tickets.criados_periodo', mes: MES, offset: '50' });
  await ler({ indicador: 'dev.ativos', mes: MES });
  const base = 'https://api.arara-tech.com/v1/r/portal-suporte/tickets/lista-gestao?indicador=';
  assert.deepEqual(f.chamadas.map((c) => c.url), [base + 'tickets.criados_periodo&mes=2026-11&offset=50', base + 'dev.ativos&offset=0']);
  assert.ok(f.chamadas.every((c) => c.init.method === 'GET' && c.init.headers.authorization === 'Bearer ' + A));
});

test('Portal fora, sem a rota ou com leitura incompleta: estado no corpo, sem lista parcial', async () => {
  const casos = [
    [{ falhar: { 'portal-suporte': 'throw' } }, 'erro', 'falha_leitura'],
    [{ falhar: { 'portal-suporte': 'truncated' } }, 'erro', 'falha_leitura'],
    [{ suporte: { semRota: true } }, 'sem_configuracao', 'fonte_nao_configurada'],
    [{ suporte: { tickets: Array.from({ length: 20000 }, (_, i) => tk('n' + i, 'triagem')) } }, 'erro', 'leitura_incompleta'],
  ];
  for (const [op, state, reason] of casos) {
    const r = await cena(op).ler({ indicador: 'tickets.ativos' });
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.state, r.body.reason_code, r.body.total, r.body.itens], [state, reason, null, []]);
  }
  const s = await cena(casos[3][0]).resumo();
  assert.deepEqual(['tickets.ativos', 'dev.ativos'].map((k) => [valor(s, k).value, valor(s, k).reason_code, valor(s, k).tem_lista]), [[null, 'leitura_incompleta', false], [null, 'leitura_incompleta', false]], 'o Resumo também não publica número parcial');
});

test('corpo estranho do Portal: falha de leitura; link que não é https não passa', async () => {
  const com = (corpo) => mundo({ fetch: async () => ({ status: 200, headers: {}, body: JSON.stringify(corpo) }) }).chamar('GET', '/lista', { query: { indicador: 'dev.ativos' } });
  for (const c of [{ complete: true }, { complete: true, total: 1 }, { complete: true, total: '1', itens: [] }]) assert.equal((await com(c)).body.reason_code, 'falha_leitura', JSON.stringify(c));
  const r = await com({ complete: true, total: 1, itens: [{ tipo: 'dev', id: 'x', url: 'http://a.test', titulo: 7, email: 'a@b.test' }] });
  assert.deepEqual(r.body.itens, [{ tipo: 'dev', id: 'x', codigo: null, titulo: null, status_nome: null, responsavel: null, previsao: null, criado_em: null, atualizado_em: null, url: null }]);
});

test('base da Central sem leitura: estado no corpo, sem lista parcial', async () => {
  const c = cena();
  proprios(c.w);
  c.w.models.Cartao.falhar.findMany = true;
  assert.deepEqual(((b) => [b.state, b.reason_code, b.total])((await c.ler({ indicador: 'kanban.vencidos' })).body), ['erro', 'falha_leitura', null]);
  const s = mundo({ semModel: ['RegistroMarketing'] });
  assert.equal((await s.chamar('GET', '/lista', { query: { indicador: 'marketing.nao_concluidos' } })).body.reason_code, 'fonte_nao_configurada');
  const g = mundo();
  for (let i = 0; i < 10000; i++) g.models.Cartao.inserirCru('c' + i, { id: 'c' + i, titulo: 'c', status: 'aguardando', arquivado: false });
  const r = (await g.chamar('GET', '/lista', { query: { indicador: 'kanban.aguardando' } })).body;
  assert.deepEqual([r.reason_code, r.total, r.itens], ['leitura_incompleta', null, []]);
});
