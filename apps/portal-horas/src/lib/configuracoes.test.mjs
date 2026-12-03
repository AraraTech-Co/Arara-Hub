// Configurações pessoais: leitura da resposta e escolha entre alterar e criar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG_PADRAO, configuracaoDaResposta, salvarConfiguracao } from './configuracoes.js';

function apiFalsa(resposta) {
  const chamadas = [];
  const responde = (metodo) => async (url, corpo) => {
    chamadas.push({ metodo, url, corpo });
    return { data: resposta(metodo, url, corpo) };
  };
  return { chamadas, patch: responde('PATCH'), post: responde('POST') };
}

test('lista com o registro da pessoa vira a configuração dela', () => {
  const c = configuracaoDaResposta([{ id: 'r1', timezone: 'America/Manaus', weekStartsOn: 0, defaultView: 'calendar', emailDigest: true, userId: 'u' }]);
  assert.deepEqual(c, { id: 'r1', timezone: 'America/Manaus', weekStartsOn: 0, defaultView: 'calendar', emailDigest: true });
});

test('sem registro (lista vazia ou nada): padrões e sem id', () => {
  for (const vazio of [[], null, undefined, { data: [] }]) {
    assert.deepEqual(configuracaoDaResposta(vazio), { id: null, ...CONFIG_PADRAO });
  }
});

test('campo ausente no registro cai no padrão; valor falso é mantido', () => {
  const c = configuracaoDaResposta([{ id: 'r1', emailDigest: false, weekStartsOn: 0 }]);
  assert.equal(c.timezone, CONFIG_PADRAO.timezone);
  assert.equal(c.weekStartsOn, 0);
  assert.equal(c.emailDigest, false);
});

test('com id: altera o próprio registro, mandando só os campos da tela', async () => {
  const api = apiFalsa((m, url, corpo) => ({ id: 'r1', ...corpo }));
  const salvo = await salvarConfiguracao(api, { id: 'r1', timezone: 'UTC', weekStartsOn: 0, defaultView: 'list', emailDigest: true, extra: 'x' });
  assert.deepEqual(api.chamadas.map((c) => [c.metodo, c.url]), [['PATCH', '/api/user-settings/r1']]);
  assert.deepEqual(api.chamadas[0].corpo, { timezone: 'UTC', weekStartsOn: 0, defaultView: 'list', emailDigest: true });
  assert.equal(salvo.id, 'r1');
  assert.equal(salvo.timezone, 'UTC');
});

test('sem id: cria, e a resposta passa a ter id para a próxima gravação', async () => {
  const api = apiFalsa((m, url, corpo) => ({ id: 'novo', ...corpo }));
  const salvo = await salvarConfiguracao(api, { id: null, ...CONFIG_PADRAO });
  assert.deepEqual(api.chamadas.map((c) => [c.metodo, c.url]), [['POST', '/api/user-settings']]);
  assert.equal(salvo.id, 'novo');
});
