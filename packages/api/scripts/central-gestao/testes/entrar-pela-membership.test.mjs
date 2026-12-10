// Quem chega com login e sem Profile da Central entra como `leitor`: lê tudo, não grava (onda 2 · M7).
// A plataforma (canAccessApp) já conferiu membership, dono ou admin global antes do handler.
// O Profile continua decidindo quando existe: inativo ou de outra pessoa barra.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mundo, A, INATIVO, ESTRANHO } from './_camada.mjs';
import { ROTAS } from '../gerar-rotas.mjs';

const SEM_PROFILE = { id: ESTRANHO, email: 'nova@exemplo.test', roles: [] };
const ID = 'cartao-qualquer';
function entrada(r) {
  return {
    params: r.path.includes(':id') ? { id: ID } : {},
    body: r.method === 'GET' ? undefined : { chave_criacao: 'chave-membership-0001', titulo: 'X', versao: 1 },
  };
}

for (const r of ROTAS) {
  const nome = `${r.method} ${r.path}`;

  const leitura = r.method === 'GET' && r.path !== '/acessos';
  test(`membership ${nome}: sem Profile ${leitura ? 'lê' : 'é recusado (leitor)'} e não cria nem altera Profile`, async () => {
    const w = mundo();
    const res = await w.chamar(r.method, r.path, { ...entrada(r), user: SEM_PROFILE });
    if (leitura) assert.ok(![401, 403, 503].includes(res.status), `status ${res.status} ${JSON.stringify(res.body)}`);
    else {
      assert.equal(res.status, 403, `status ${res.status} ${JSON.stringify(res.body)}`);
      assert.equal(res.body.erro, 'sem_permissao');
      assert.equal(w.gravacoes(), 0);
    }
    assert.equal(w.models.Profile.chamadas.create.length, 0, 'Profile.create não chamado');
    assert.equal(w.models.Profile.chamadas.update.length, 0, 'Profile.update não chamado');
    assert.equal(w.models.Profile.chamadas.delete.length, 0, 'Profile.delete não chamado');
  });

  test(`membership ${nome}: Profile inativo continua barrando, mesmo com login`, async () => {
    const w = mundo();
    const res = await w.chamar(r.method, r.path, { ...entrada(r), user: { id: INATIVO, email: 'c@exemplo.test', roles: [] } });
    assert.equal(res.status, 403);
    assert.equal(res.body.erro, 'sem_acesso');
    assert.equal(w.gravacoes(), 0);
  });
}

test('membership: GET /me sem Profile → leitor, nome pelo email', async () => {
  const w = mundo();
  const res = await w.chamar('GET', '/me', { user: SEM_PROFILE });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { id: ESTRANHO, name: 'nova@exemplo.test', role: 'leitor' });
});

test('membership: admin global sem Profile entra como leitor, não admin', async () => {
  const w = mundo();
  const res = await w.chamar('GET', '/me', { user: { id: ESTRANHO, email: 'adm@exemplo.test', roles: ['admin'] } });
  assert.equal(res.status, 200);
  assert.equal(res.body.role, 'leitor');
});

test('membership: sem email, nome vazio (não "undefined")', async () => {
  const w = mundo();
  const res = await w.chamar('GET', '/me', { user: { id: ESTRANHO, roles: [] } });
  assert.equal(res.status, 200);
  assert.equal(res.body.name, '');
});

test('membership: Profile ativo continua dando o papel dele (contraste admin)', async () => {
  const w = mundo();
  const res = await w.chamar('GET', '/me', { user: { id: A, email: 'a@exemplo.test', roles: [] } });
  assert.deepEqual(res.body, { id: A, name: 'Pessoa A', role: 'admin' });
});

test('membership: quem entra sem Profile não vira responsável possível', async () => {
  const w = mundo();
  const lista = await w.chamar('GET', '/membros', { user: SEM_PROFILE });
  assert.equal(lista.status, 200);
  assert.ok(!lista.body.some((m) => m.id === ESTRANHO), 'fora da lista de responsáveis');
  const res = await w.chamar('POST', '/cartoes', { body: { chave_criacao: 'chave-membership-0002', titulo: 'X', responsavel_id: ESTRANHO } });
  assert.equal(res.status, 400);
  assert.equal(res.body.campo, 'responsavel_id');
});

test('membership: sem Profile não cria cartão (leitor) e nada é gravado', async () => {
  const w = mundo();
  const res = await w.chamar('POST', '/cartoes', { user: SEM_PROFILE, body: { chave_criacao: 'chave-membership-0003', titulo: 'Novo' } });
  assert.equal(res.status, 403);
  assert.equal(res.body.erro, 'sem_permissao');
  assert.equal(w.gravacoes(), 0);
});
