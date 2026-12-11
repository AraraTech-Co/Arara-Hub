// Formulários do site direto na API (`POST /site/formulario` do portal-crm).
// Sem banco: o handler roda com um ctx falso e models em memória.
//   npx tsx --test scripts/testes/site-formulario.test.mjs
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as F from '../../src/apps/portal-crm/site-formulario.ts';
import { PortalCrmRoutes } from '../../src/apps/portal-crm/index.ts';
import { rotasDoSiteContato } from '../../src/apps/portal-crm/site-contato.ts';

const ORIGEM = 'https://arara-tech.com';
const T0 = Date.UTC(2026, 11, 8, 15);
const CNPJ = '11.222.333/0001-81';
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

function models({ perfis = [], falhaPerfis = false } = {}) {
  const linhas = [];
  const Client = {
    linhas,
    async findById(id) { return linhas.find((l) => l.id === id) ?? null; },
    async findMany(f = {}) {
      const { limit = 500, offset = 0, ...filtro } = f;
      return linhas.filter((l) => Object.entries(filtro).every(([k, v]) => l[k] === v)).reverse().slice(offset, offset + Math.min(limit, 500));
    },
    async create(d) { linhas.push(structuredClone(d)); return d; },
  };
  const Profile = {
    async findMany(f = {}) {
      if (falhaPerfis) throw new Error('falha de leitura');
      const { limit = 500, ...filtro } = f;
      return perfis.filter((p) => Object.entries(filtro).every(([k, v]) => p[k] === v)).slice(0, limit);
    },
    async findById(id) { return perfis.find((p) => p.id === id) ?? null; },
  };
  return { Client, Profile };
}

function ctxDe(body, { headers = {}, m = models(), avisos = [], falhaAviso = () => false } = {}) {
  let resposta = null;
  const reply = {
    status: (s) => ({ send: (b) => (resposta = { status: s, body: b }) }),
    send: (b) => (resposta = { status: 200, body: b }),
  };
  const ctx = {
    method: 'POST', params: {}, query: { token: 'x' }, body, rawBody: JSON.stringify(body), files: null,
    headers: { origin: ORIGEM, 'x-forwarded-for': '203.0.113.9', ...headers },
    user: { type: 'webhook', appSlug: 'portal-crm', secretName: F.SEGREDO_DO_SITE },
    app: { id: 'a', slug: 'portal-crm', name: 'CRM' },
    models: m,
    async notify(p) { if (falhaAviso(p)) throw new Error('user not found'); avisos.push(p); return p; },
    reply,
  };
  return { ctx, resposta: () => resposta, m, avisos };
}

const espiada = (dados = {}, extra = {}) => ({
  formulario: 'espiada', envio_id: uuid(), tempo_ms: 8000,
  dados: { nome: 'Ana Souza', whatsapp: '(19) 99999-0000', email: '', empresa: 'Loja da Ana', cidade: 'Campinas', segmento: 'pet', consentimento: 'sim', texto_consentimento: 'Autorizo', pagina: '/espiada/', 'bot-field': '', ...dados },
  ...extra,
});
const contato = (dados = {}, extra = {}) => ({
  formulario: 'contato', envio_id: uuid(), tempo_ms: 20000,
  dados: { nome: 'Beto Lima', empresa: 'Mercado Beto', cnpj: CNPJ, cidade: 'Limeira', segmento: 'utilidades', caixas: '3', sistema_atual: 'Planilha', whatsapp: '', email: 'beto@mercado.com.br', mensagem: 'Quero conhecer', consentimento: 'sim', texto_consentimento: 'Autorizo', pagina: '/contato/', 'bot-field': '', ...dados },
  ...extra,
});

async function enviar(body, opcoes = {}, agora = T0) {
  const x = ctxDe(body, opcoes);
  await F.receberFormulario(x.ctx, agora);
  return { ...x.resposta(), linhas: x.m.Client.linhas, avisos: x.avisos };
}

beforeEach(() => F.zerarLimites());

test('espiada válida: grava o lead no pool com etiqueta e nota de espiada', async () => {
  const body = espiada();
  const r = await enviar(body);
  assert.equal(r.status, 201);
  assert.equal(r.body.id, `site-${body.envio_id}`);
  assert.equal(r.linhas.length, 1);
  const l = r.linhas[0];
  assert.equal(l.id, `site-${body.envio_id}`);
  assert.equal(l.type, 'lead');
  assert.equal(l.ownerId, null);
  assert.equal(l.source, 'site');
  assert.equal(l.formularioSite, 'espiada');
  assert.deepEqual(l.tags, ['site', 'espiada', 'Pet shop']);
  assert.equal(l.notes.split('\n')[0], 'Pedido de espiada pelo site (arara-tech.com).');
  assert.equal(l.name, 'Loja da Ana');
  assert.equal(l.contatoNome, 'Ana Souza');
  assert.equal(l.phone, '(19) 99999-0000');
  assert.equal(l.consentimento, true);
  assert.equal(l.consentimentoEm, new Date(T0).toISOString());
});

test('contato válido: mesmo lead do webhook, com CNPJ normalizado', async () => {
  const r = await enviar(contato());
  assert.equal(r.status, 201);
  const l = r.linhas[0];
  assert.equal(l.formularioSite, 'contato');
  assert.equal(l.cnpj, '11222333000181');
  assert.deepEqual(l.tags, ['site', 'Utilidades e bazar']);
  assert.equal(l.notes.split('\n')[0], 'Contato pelo site (arara-tech.com).');
  assert.equal(l.caixas, '3');
  assert.equal(l.sistemaAtual, 'Planilha');
});

test('aviso no sino: cada gestor (gerente e admin) uma vez; vendedor e leitura não', async () => {
  const m = models({ perfis: [
    { id: 'u-ger', role: 'gerente' }, { id: 'u-adm', role: 'admin' }, { id: 'u-vend', role: 'vendedor' }, { id: 'u-leit', role: 'leitura' },
  ] });
  const r = await enviar(espiada(), { m });
  assert.equal(r.status, 201);
  assert.deepEqual(r.avisos.map((a) => a.userId).sort(), ['u-adm', 'u-ger']);
  for (const a of r.avisos) {
    assert.equal(a.title, 'Novo lead pelo site');
    assert.equal(a.href, F.LINK_DA_PROSPECCAO);
    assert.equal(a.sourceApp, 'portal-crm');
    assert.match(a.body, /^Loja da Ana pediu uma espiada de 2 minutos\./);
  }
});

test('aviso que falha (perfil sem conta, leitura de perfis com erro) não desfaz o lead', async () => {
  const m = models({ perfis: [{ id: 'u-sem-conta', role: 'gerente' }, { id: 'u-ok', role: 'admin' }] });
  const r = await enviar(espiada(), { m, falhaAviso: (p) => p.userId === 'u-sem-conta' });
  assert.equal(r.status, 201);
  assert.equal(r.linhas.length, 1);
  assert.deepEqual(r.avisos.map((a) => a.userId), ['u-ok']);
  const r2 = await enviar(espiada(), { m: models({ falhaPerfis: true }) });
  assert.equal(r2.status, 201);
  assert.equal(r2.linhas.length, 1);
});

test('reenvio do mesmo envio_id: 200 sem gravar de novo e sem novo aviso', async () => {
  const m = models({ perfis: [{ id: 'u-ger', role: 'gerente' }] });
  const avisos = [];
  const body = espiada();
  const r1 = await enviar(body, { m, avisos });
  const r2 = await enviar(body, { m, avisos });
  assert.equal(r1.status, 201);
  assert.equal(r2.status, 200);
  assert.equal(r2.body.repetido, true);
  assert.equal(m.Client.linhas.length, 1);
  assert.equal(avisos.length, 1);
});

test('origem: só arara-tech.com e www; sem origem ou outra → 403 sem gravar', async () => {
  for (const origin of ['https://www.arara-tech.com', ORIGEM]) {
    assert.equal((await enviar(espiada(), { headers: { origin } })).status, 201, origin);
  }
  for (const origin of ['', 'https://arara-tech.com.evil.test', 'http://arara-tech.com', 'null', 'https://crm.arara-tech.com']) {
    const r = await enviar(espiada(), { headers: { origin } });
    assert.equal(r.status, 403, origin || '(sem origem)');
    assert.equal(r.linhas.length, 0);
  }
});

test('corpo acima de 10 KB → 413 sem gravar; logo abaixo passa', async () => {
  const base = espiada();
  const folga = F.TAMANHO_MAXIMO - Buffer.byteLength(JSON.stringify(base));
  const cabe = espiada({ pagina: 'x'.repeat(folga - 300) });
  assert.ok(Buffer.byteLength(JSON.stringify(cabe)) <= F.TAMANHO_MAXIMO);
  assert.equal((await enviar(cabe)).status, 201);
  const grande = espiada({ mensagem: 'x'.repeat(F.TAMANHO_MAXIMO) });
  const r = await enviar(grande);
  assert.equal(r.status, 413);
  assert.equal(r.linhas.length, 0);
});

test('campo-isca preenchido → 200 sem gravar e sem aviso', async () => {
  const m = models({ perfis: [{ id: 'u-ger', role: 'gerente' }] });
  const r = await enviar(espiada({ 'bot-field': 'http://spam' }), { m });
  assert.equal(r.status, 200);
  assert.equal(r.linhas.length, 0);
  assert.equal(r.avisos.length, 0);
});

test('tempo de preenchimento: abaixo de 3 s ou ausente → 200 sem gravar; 3 s grava', async () => {
  for (const tempo_ms of [0, 2999, undefined, 'rapido', -1]) {
    const r = await enviar(espiada({}, { tempo_ms }));
    assert.equal(r.status, 200, String(tempo_ms));
    assert.equal(r.linhas.length, 0, String(tempo_ms));
  }
  assert.equal((await enviar(espiada({}, { tempo_ms: F.TEMPO_MINIMO_MS }))).status, 201);
});

test('formulário desconhecido e envio_id fora do formato → 400 sem gravar', async () => {
  for (const body of [
    espiada({}, { formulario: 'outro' }),
    espiada({}, { formulario: 'constructor' }),
    espiada({}, { formulario: '__proto__' }),
    espiada({}, { envio_id: 'abc' }),
    espiada({}, { envio_id: '' }),
    espiada({}, { envio_id: { $ne: 1 } }),
  ]) {
    const r = await enviar(body);
    assert.equal(r.status, 400, JSON.stringify(body.formulario) + ' ' + JSON.stringify(body.envio_id));
    assert.equal(r.linhas.length, 0);
  }
  for (const body of [null, [], 'x', 42]) {
    const r = await enviar(body);
    assert.equal(r.status, 400, JSON.stringify(body));
  }
});

test('espiada: nome, um contato válido e o consentimento são obrigatórios', async () => {
  const casos = [
    [{ nome: '' }, 'nome'],
    [{ nome: '   ' }, 'nome'],
    [{ whatsapp: '', email: '' }, 'contato'],
    [{ whatsapp: '123' }, 'whatsapp'],
    [{ whatsapp: '', email: 'sem-arroba' }, 'email'],
    [{ consentimento: '' }, 'consentimento'],
    [{ consentimento: 'false' }, 'consentimento'],
    [{ nome: { a: 1 } }, 'nome'],
  ];
  for (const [dados, campo] of casos) {
    const r = await enviar(espiada(dados));
    assert.equal(r.status, 400, JSON.stringify(dados));
    assert.ok(r.body.campos.includes(campo), `${JSON.stringify(dados)} → ${r.body.campos}`);
    assert.equal(r.linhas.length, 0);
  }
  // Opcionais da espiada vazios: grava.
  assert.equal((await enviar(espiada({ empresa: '', cidade: '', segmento: '', email: 'ana@x.com.br', whatsapp: '' }))).status, 201);
});

test('contato: CNPJ válido e tipo de negócio também são obrigatórios', async () => {
  for (const [dados, campo] of [[{ cnpj: '' }, 'cnpj'], [{ cnpj: '11.222.333/0001-82' }, 'cnpj'], [{ segmento: '' }, 'segmento']]) {
    const r = await enviar(contato(dados));
    assert.equal(r.status, 400, JSON.stringify(dados));
    assert.ok(r.body.campos.includes(campo), `${JSON.stringify(dados)} → ${r.body.campos}`);
    assert.equal(r.linhas.length, 0);
  }
});

test('contato: empresa e cidade são opcionais; sem empresa o lead leva o nome da pessoa', async () => {
  const r = await enviar(contato({ empresa: '', cidade: '', segmento: 'comercio' }));
  assert.equal(r.status, 201);
  const l = r.linhas[0];
  assert.equal(l.name, 'Beto Lima');
  assert.equal(l.company, null);
  assert.equal(l.cidade, null);
  assert.equal(l.cnpj, '11222333000181');
  assert.equal(l.segmento, 'Comércio');
  assert.deepEqual(l.tags, ['site', 'Comércio']);
  const ind = await enviar(contato({ segmento: 'industria' }));
  assert.equal(ind.linhas[0].segmento, 'Indústria');
});

test('limite por endereço: 5 em 10 minutos; o 6º → 429 sem gravar; outro endereço segue; depois da janela volta', async () => {
  const m = models();
  const de = (ip, agora = T0) => enviar(espiada(), { m, headers: { 'x-forwarded-for': `198.51.100.1, ${ip}` } }, agora);
  for (let i = 0; i < F.ENVIOS_POR_ENDERECO; i++) assert.equal((await de('203.0.113.1')).status, 201);
  const sexto = await de('203.0.113.1');
  assert.equal(sexto.status, 429);
  assert.equal(m.Client.linhas.length, F.ENVIOS_POR_ENDERECO);
  assert.equal((await de('203.0.113.2')).status, 201);
  assert.equal((await de('203.0.113.1', T0 + F.JANELA_MS + 1)).status, 201);
});

test('endereço: x-real-ip vence; senão o ÚLTIMO do x-forwarded-for (o primeiro é do cliente)', async () => {
  assert.equal(F.enderecoDe({ 'x-real-ip': '1.1.1.1', 'x-forwarded-for': '2.2.2.2' }), '1.1.1.1');
  assert.equal(F.enderecoDe({ 'x-forwarded-for': '9.9.9.9, 2.2.2.2' }), '2.2.2.2');
  assert.equal(F.enderecoDe({}), null);
  // Trocar o primeiro item a cada envio não escapa do limite.
  const m = models();
  for (let i = 0; i < F.ENVIOS_POR_ENDERECO; i++) {
    await enviar(espiada(), { m, headers: { 'x-forwarded-for': `10.0.0.${i}, 203.0.113.7` } });
  }
  assert.equal((await enviar(espiada(), { m, headers: { 'x-forwarded-for': '10.0.0.99, 203.0.113.7' } })).status, 429);
});

test('teto geral: 60 em 10 minutos, mesmo sem endereço conhecido', async () => {
  const m = models();
  for (let i = 0; i < F.ENVIOS_NA_JANELA; i++) {
    const r = await enviar(espiada(), { m, headers: { 'x-forwarded-for': '' } });
    assert.equal(r.status, 201, `envio ${i + 1}`);
  }
  const r = await enviar(espiada(), { m, headers: { 'x-forwarded-for': '203.0.113.50' } });
  assert.equal(r.status, 429);
  assert.equal(m.Client.linhas.length, F.ENVIOS_NA_JANELA);
});

test('envio recusado (campos, isca, tempo) não gasta o limite do endereço', async () => {
  const m = models();
  for (let i = 0; i < 10; i++) await enviar(espiada({ nome: '' }), { m });
  for (let i = 0; i < 10; i++) await enviar(espiada({ 'bot-field': 'x' }), { m });
  assert.equal((await enviar(espiada(), { m })).status, 201);
});

test('rota registrada: POST /site/formulario, webhook_secret com o segredo público, e as guardas do CRM deixam passar', async () => {
  const rota = PortalCrmRoutes.find((r) => r.method === 'POST' && r.path === '/site/formulario');
  assert.ok(rota, 'rota não registrada no portal-crm');
  assert.equal(rota.authMode, 'webhook_secret');
  assert.equal(rota.webhookSecretName, 'site_publico_token');
  const x = ctxDe(espiada());
  await rota.handler(x.ctx);
  assert.equal(x.resposta().status, 201);
  assert.equal(x.m.Client.linhas.length, 1);
});

test('webhook antigo da Netlify continua gravando o mesmo lead (sem campos novos)', async () => {
  const rota = rotasDoSiteContato.find((r) => r.path === '/webhook/site-contato');
  const m = models();
  const x = ctxDe({ form_name: 'contato', id: 'abc123', created_at: '2026-12-01T10:00:00.000Z', data: { ...contato().dados } }, { m });
  await rota.handler(x.ctx);
  assert.equal(x.resposta().status, 201);
  const l = m.Client.linhas[0];
  assert.equal(l.id, 'site-abc123');
  assert.deepEqual(l.tags, ['site', 'Utilidades e bazar']);
  assert.equal(l.notes.split('\n')[0], 'Contato pelo site (arara-tech.com).');
  assert.equal(l.consentimentoEm, '2026-12-01T10:00:00.000Z');
  assert.equal('formularioSite' in l, false);
});
