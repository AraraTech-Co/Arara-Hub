// Onda 2 · M7: papéis leitor < editor < admin, conferidos no servidor, e a tela de Acessos (só admin).
// Também: data de referência obrigatória no marketing (resposta 5 do desenho da onda 2).
//   CG_SEM_PG=1 node --test packages/api/scripts/central-gestao/testes/papeis.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mundo, A, B, INATIVO, ESTRANHO } from './_camada.mjs';
import { ROTAS } from '../gerar-rotas.mjs';

const LEITOR = 'usr-l-0005';
const PLAT = [
  { id: A, name: 'Pessoa A' }, { id: B, name: 'Pessoa B' }, { id: INATIVO, name: 'Pessoa C' },
  { id: ESTRANHO, name: 'Nova Pessoa' }, { id: LEITOR, name: 'Leitora' },
];
const eu = (id) => ({ id, email: id + '@exemplo.test', roles: [] });
function mundoComLeitor(opts = {}) {
  const w = mundo({ plataforma: PLAT, ...opts });
  w.models.Profile.inserirCru('pkL', { id: LEITOR, name: 'Leitora', role: 'leitor', active: true });
  return w;
}
const ESCRITAS = ROTAS.filter((r) => r.method !== 'GET' && !r.path.startsWith('/acessos'));
const LEITURAS = ROTAS.filter((r) => r.method === 'GET' && r.path !== '/acessos');
function entrada(r, id = 'cartao-x') {
  return {
    params: r.path.includes(':id') ? { id } : {},
    body: r.method === 'GET' ? undefined : { chave_criacao: 'chave-papel-0001', titulo: 'X', versao: 1, data_referencia: '2026-12-01' },
  };
}
const patchAcesso = (w, id, body, user = eu(A)) => w.chamar('PATCH', '/acessos/:id', { params: { id }, body, user });

test('papel: admin, membro→editor, editor, leitor, desconhecido→leitor, sem Profile→leitor', async () => {
  const w = mundoComLeitor();
  w.models.Profile.inserirCru('pkE', { id: 'usr-e', name: 'E', role: 'editor', active: true });
  w.models.Profile.inserirCru('pkX', { id: 'usr-x', name: 'X', role: 'chefe', active: true });
  const papel = async (id) => (await w.chamar('GET', '/me', { user: eu(id) })).body.role;
  assert.equal(await papel(A), 'admin');
  assert.equal(await papel(B), 'editor');
  assert.equal(await papel('usr-e'), 'editor');
  assert.equal(await papel(LEITOR), 'leitor');
  assert.equal(await papel('usr-x'), 'leitor');
  assert.equal(await papel(ESTRANHO), 'leitor');
});

for (const r of ESCRITAS) {
  test(`leitor ${r.method} ${r.path}: 403 sem_permissao e nada gravado`, async () => {
    const w = mundoComLeitor();
    const c = await w.criar({ titulo: 'Base' });
    const antes = w.gravacoes();
    const res = await w.chamar(r.method, r.path, { ...entrada(r, c.id), user: eu(LEITOR) });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(res.body.erro, 'sem_permissao');
    assert.equal(w.gravacoes(), antes);
  });
}

for (const r of LEITURAS) {
  test(`leitor ${r.method} ${r.path}: lê (não é 401/403)`, async () => {
    const w = mundoComLeitor();
    const c = await w.criar({ titulo: 'Base' });
    const res = await w.chamar(r.method, r.path, { ...entrada(r, c.id), user: eu(LEITOR) });
    assert.ok(![401, 403].includes(res.status), `status ${res.status}`);
  });
}

test('contraste: editor cria, edita e arquiva', async () => {
  const w = mundoComLeitor();
  const r = await w.chamar('POST', '/cartoes', { user: eu(B), body: { chave_criacao: 'chave-papel-0002', titulo: 'Do editor' } });
  assert.equal(r.status, 201);
  const e = await w.chamar('PATCH', '/cartoes/:id', { user: eu(B), params: { id: r.body.cartao.id }, body: { versao: 1, titulo: 'Editado' } });
  assert.equal(e.status, 200);
  const a = await w.chamar('POST', '/cartoes/:id/arquivar', { user: eu(B), params: { id: r.body.cartao.id } });
  assert.equal(a.status, 200);
});

test('acessos: editor e leitor recebem 403 em listar e mudar, sem gravar', async () => {
  for (const quem of [B, LEITOR, ESTRANHO]) {
    const w = mundoComLeitor();
    const l = await w.chamar('GET', '/acessos', { user: eu(quem) });
    assert.equal(l.status, 403, quem);
    const p = await patchAcesso(w, ESTRANHO, { papel: 'admin', papel_atual: 'leitor' }, eu(quem));
    assert.equal(p.status, 403, quem);
    assert.equal(w.gravacoes(), 0);
  }
});

test('acessos: admin lista Profile ativo e membership sem Profile, sem o inativo, por nome', async () => {
  const w = mundoComLeitor();
  const r = await w.chamar('GET', '/acessos', { user: eu(A) });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.itens.map((p) => [p.name, p.papel, p.tem_cadastro]), [
    ['Leitora', 'leitor', true], ['Nova Pessoa', 'leitor', false], ['Pessoa A', 'admin', true], ['Pessoa B', 'editor', true],
  ]);
  for (const p of r.body.itens) assert.deepEqual(Object.keys(p).sort(), ['historico', 'id', 'name', 'papel', 'tem_cadastro']);
  assert.equal(w.gravacoes(), 0);
});

test('acessos: promover quem não tem Profile cria um, ativo, com histórico; e ela passa a gravar', async () => {
  const w = mundoComLeitor();
  const antes = await w.chamar('POST', '/cartoes', { user: eu(ESTRANHO), body: { chave_criacao: 'chave-papel-0003', titulo: 'T' } });
  assert.equal(antes.status, 403, 'contraste: leitor não grava');
  const r = await patchAcesso(w, ESTRANHO, { papel: 'editor', papel_atual: 'leitor' });
  assert.equal(r.status, 200);
  assert.equal(r.body.pessoa.papel, 'editor');
  const criado = w.models.Profile.chamadas.create;
  assert.equal(criado.length, 1);
  assert.equal(criado[0].id, ESTRANHO);
  assert.equal(criado[0].role, 'editor');
  assert.equal(criado[0].active, true);
  assert.equal(criado[0].name, 'Nova Pessoa');
  assert.deepEqual(criado[0].historico_papel.map((h) => [h.autor_id, h.antes, h.depois]), [[A, 'leitor', 'editor']]);
  const depois = await w.chamar('POST', '/cartoes', { user: eu(ESTRANHO), body: { chave_criacao: 'chave-papel-0004', titulo: 'T' } });
  assert.equal(depois.status, 201);
});

test('acessos: rebaixar quem tem Profile atualiza o papel e acrescenta ao histórico', async () => {
  const w = mundoComLeitor();
  const r = await patchAcesso(w, B, { papel: 'leitor', papel_atual: 'editor' });
  assert.equal(r.status, 200);
  const up = w.models.Profile.chamadas.update;
  assert.equal(up.length, 1);
  assert.equal(up[0].data.role, 'leitor');
  assert.equal(up[0].data.historico_papel.length, 1);
  assert.equal(w.models.Profile.chamadas.create.length, 0);
  const x = await w.chamar('POST', '/cartoes', { user: eu(B), body: { chave_criacao: 'chave-papel-0005', titulo: 'T' } });
  assert.equal(x.status, 403);
  const l = await w.chamar('GET', '/acessos', { user: eu(A) });
  const b = l.body.itens.find((p) => p.id === B);
  assert.equal(b.historico[0].depois, 'leitor');
});

test('acessos: papel_atual diferente do gravado → 409 com o atual, sem gravar', async () => {
  const w = mundoComLeitor();
  const r = await patchAcesso(w, B, { papel: 'admin', papel_atual: 'leitor' });
  assert.equal(r.status, 409);
  assert.equal(r.body.erro, 'conflito');
  assert.equal(r.body.atual.papel, 'editor');
  assert.equal(w.gravacoes(), 0);
});

test('acessos: último admin não sai (409); com outro admin, sai', async () => {
  const w = mundoComLeitor();
  const r = await patchAcesso(w, A, { papel: 'editor', papel_atual: 'admin' });
  assert.equal(r.status, 409);
  assert.equal(r.body.erro, 'ultimo_admin');
  assert.equal(w.gravacoes(), 0);
  assert.equal((await patchAcesso(w, B, { papel: 'admin', papel_atual: 'editor' })).status, 200);
  assert.equal((await patchAcesso(w, A, { papel: 'editor', papel_atual: 'admin' })).status, 200, 'contraste: com dois admins');
});

test('acessos: Profile inativo não conta como admin', async () => {
  const w = mundoComLeitor();
  w.models.Profile.inserirCru('pkI2', { id: 'usr-adm-inativo', name: 'Z', role: 'admin', active: false });
  const r = await patchAcesso(w, A, { papel: 'editor', papel_atual: 'admin' });
  assert.equal(r.status, 409);
  assert.equal(r.body.erro, 'ultimo_admin');
});

test('acessos: validação → 400/404 e nada gravado', async () => {
  const w = mundoComLeitor();
  const casos = [
    [ESTRANHO, { papel: 'dono', papel_atual: 'leitor' }, 400],
    [ESTRANHO, { papel: 'editor' }, 400],
    [ESTRANHO, { papel: 'editor', papel_atual: 'membro' }, 400],
    [ESTRANHO, null, 400],
    ['usr-nao-existe', { papel: 'editor', papel_atual: 'leitor' }, 404],
    [INATIVO, { papel: 'editor', papel_atual: 'leitor' }, 404],
  ];
  for (const [id, body, st] of casos) {
    const r = await patchAcesso(w, id, body);
    assert.equal(r.status, st, JSON.stringify([id, body]));
  }
  assert.equal(w.gravacoes(), 0);
});

test('acessos: mesmo papel → 200 sem gravar', async () => {
  const w = mundoComLeitor();
  const r = await patchAcesso(w, B, { papel: 'editor', papel_atual: 'editor' });
  assert.equal(r.status, 200);
  assert.equal(w.gravacoes(), 0);
});

test('acessos: falha da plataforma → 503 em listar e mudar, sem gravar', async () => {
  const w = mundoComLeitor();
  const quebra = { membrosDoApp: async () => { throw new Error('banco'); } };
  const l = await w.chamar('GET', '/acessos', { user: eu(A), users: quebra });
  assert.equal(l.status, 503);
  const p = await w.chamar('PATCH', '/acessos/:id', { user: eu(A), users: quebra, params: { id: B }, body: { papel: 'leitor', papel_atual: 'editor' } });
  assert.equal(p.status, 503);
  assert.equal(w.gravacoes(), 0);
});

test('acessos: leitura de Profile incompleta → 503 ao mudar papel, sem gravar', async () => {
  const w = mundoComLeitor();
  for (let i = 0; i < 10001; i++) w.models.Profile.inserirCru('pkM' + i, { id: 'usr-m' + i, name: 'M' + i, role: 'leitor', active: true });
  const r = await patchAcesso(w, B, { papel: 'leitor', papel_atual: 'editor' });
  assert.equal(r.status, 503);
  assert.equal(w.gravacoes(), 0);
  const l = await w.chamar('GET', '/acessos', { user: eu(A) });
  assert.equal(l.body.incompleto, true, 'a lista avisa que pode estar incompleta');
});

test('acessos: histórico guarda as 50 mais novas', async () => {
  const w = mundoComLeitor();
  const velho = Array.from({ length: 50 }, (_, i) => ({ autor_id: A, antes: 'leitor', depois: 'editor', em: 'h' + i }));
  w.models.Profile.inserirCru('pkH', { id: 'usr-h', name: 'H', role: 'editor', active: true, historico_papel: velho });
  const r = await patchAcesso(w, 'usr-h', { papel: 'leitor', papel_atual: 'editor' });
  assert.equal(r.status, 200);
  const h = w.models.Profile.chamadas.update[0].data.historico_papel;
  assert.equal(h.length, 50);
  assert.equal(h[0].em, 'h1', 'a mais velha saiu');
  assert.equal(h[49].depois, 'leitor');
  assert.equal(r.body.pessoa.historico[0].depois, 'leitor', 'na resposta, a mais nova primeiro');
});

test('marketing: data de referência obrigatória ao criar e não se apaga ao editar', async () => {
  const w = mundoComLeitor();
  const sem = await w.chamar('POST', '/marketing', { body: { chave_criacao: 'chave-papel-mkt1', titulo: 'Post' } });
  assert.equal(sem.status, 400);
  assert.equal(sem.body.campo, 'data_referencia');
  const vazio = await w.chamar('POST', '/marketing', { body: { chave_criacao: 'chave-papel-mkt1', titulo: 'Post', data_referencia: '' } });
  assert.equal(vazio.status, 400);
  assert.equal(w.gravacoes(), 0);
  const ok = await w.chamar('POST', '/marketing', { body: { chave_criacao: 'chave-papel-mkt2', titulo: 'Post', data_referencia: '2026-12-01' } });
  assert.equal(ok.status, 201, 'contraste: com data');
  const apaga = await w.chamar('PATCH', '/marketing/:id', { params: { id: ok.body.registro.id }, body: { versao: 1, data_referencia: null } });
  assert.equal(apaga.status, 400);
  const troca = await w.chamar('PATCH', '/marketing/:id', { params: { id: ok.body.registro.id }, body: { versao: 1, data_referencia: '2026-11-15' } });
  assert.equal(troca.status, 200, 'contraste: trocar a data pode');
});

test('sentinela: papéis', () => {});
