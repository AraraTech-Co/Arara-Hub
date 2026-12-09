// Desativar/Reativar no Gestão de Horas junto com a entrada no app.
// node --test src/lib/desativar-usuario.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AVISO_DONO, MSG_PLATAFORMA_403, desativarUsuario, reativarUsuario } from './desativar-usuario.js';

/** API falsa: registra a ordem das chamadas. */
function falsa({ membros = [{ userId: 'alvo', role: 'user' }], membrosStatus = 200, tirar = 204, dar = 201, gravarFalha = false, dono = 'outro' } = {}) {
  const ordem = [];
  return {
    ordem,
    async membros() {
      ordem.push('membros');
      if (membrosStatus === 'rede') throw new Error('rede');
      return { status: membrosStatus, membros: membrosStatus === 200 ? membros : null };
    },
    async tirar(id) {
      ordem.push(`tirar:${id}`);
      if (tirar === 'rede') throw new Error('rede');
      return tirar;
    },
    async dar(id, role) {
      ordem.push(`dar:${id}:${role}`);
      return dar;
    },
    async gravarAtivo(id, ativo) {
      ordem.push(`gravar:${id}:${ativo}`);
      if (gravarFalha) throw new Error('500');
    },
    async donoDoApp() {
      ordem.push('dono');
      return dono;
    },
  };
}
const ALVO = { id: 'alvo' };
const EU = { id: 'eu' };

async function lanca(p, code, nome) {
  await assert.rejects(p, (e) => e.code === code, `${nome}: lança ${code}`);
}

test('desativar: tira a entrada ANTES de gravar active:false', async () => {
  const api = falsa();
  const r = await desativarUsuario(api, ALVO, EU);
  assert.equal(r.feito, true, 'desativar: feito');
  assert.deepEqual(api.ordem, ['membros', 'tirar:alvo', 'gravar:alvo:false', 'dono'], 'desativar: ordem fechada');
  assert.equal(r.aviso, null, 'desativar: sem aviso de dono');
});

test('desativar: falha ao tirar a entrada não grava nada', async () => {
  for (const tirar of [500, 'rede', 401]) {
    const api = falsa({ tirar });
    await lanca(desativarUsuario(api, ALVO, EU), 'tirar_falhou', `tirar ${tirar}`);
    assert.ok(!api.ordem.some((x) => x.startsWith('gravar')), `tirar ${tirar}: não gravou`);
  }
});

test('desativar: 403 da plataforma (admin só no Horas) não desativa', async () => {
  const api = falsa({ tirar: 403 });
  await assert.rejects(desativarUsuario(api, ALVO, EU), (e) => e.code === 'plataforma_403' && e.message.includes(MSG_PLATAFORMA_403), 'plataforma 403 no DELETE: mensagem de a quem pedir');
  assert.ok(!api.ordem.some((x) => x.startsWith('gravar')), 'plataforma 403 no DELETE: não gravou');
  const api2 = falsa({ membrosStatus: 403 });
  await lanca(desativarUsuario(api2, ALVO, EU), 'plataforma_403', 'plataforma 403 na lista');
  assert.deepEqual(api2.ordem, ['membros'], 'plataforma 403 na lista: nada além da leitura');
});

test('desativar: lista indisponível não desativa', async () => {
  for (const membrosStatus of [500, 'rede']) {
    const api = falsa({ membrosStatus });
    await lanca(desativarUsuario(api, ALVO, EU), 'membros_indisponivel', `lista ${membrosStatus}`);
    assert.deepEqual(api.ordem, ['membros'], `lista ${membrosStatus}: nada gravado nem retirado`);
  }
});

test('desativar: quem já não é membro só tem o cadastro desativado; 404 no DELETE conta como retirado', async () => {
  const api = falsa({ membros: [] });
  await desativarUsuario(api, ALVO, EU);
  assert.deepEqual(api.ordem, ['membros', 'gravar:alvo:false', 'dono'], 'não membro: sem DELETE');
  const api2 = falsa({ tirar: 404 });
  const r = await desativarUsuario(api2, ALVO, EU).catch((e) => ({ erro: e.code }));
  assert.equal(r.feito, true, 'DELETE 404: segue e grava');
  assert.ok(api2.ordem.includes('gravar:alvo:false'), 'DELETE 404: gravou');
});

test('desativar: PATCH que falha depois diz que a entrada já saiu', async () => {
  const api = falsa({ gravarFalha: true });
  await assert.rejects(desativarUsuario(api, ALVO, EU), (e) => e.code === 'gravar_falhou' && /Entrada no app retirada/.test(e.message), 'gravar falhou: mensagem da entrada retirada');
});

test('desativar: papel diferente de user pede confirmação antes de tirar', async () => {
  const api = falsa({ membros: [{ userId: 'alvo', role: 'admin' }] });
  const r = await desativarUsuario(api, ALVO, EU);
  assert.deepEqual(r, { precisaConfirmar: true, papel: 'admin' }, 'admin: pede confirmação');
  assert.deepEqual(api.ordem, ['membros'], 'admin: nada feito sem confirmar');
  const api2 = falsa({ membros: [{ userId: 'alvo', role: 'admin' }] });
  const r2 = await desativarUsuario(api2, ALVO, EU, { confirmado: true });
  assert.equal(r2.feito, true, 'admin confirmado: feito');
  assert.deepEqual(api2.ordem.slice(0, 3), ['membros', 'tirar:alvo', 'gravar:alvo:false'], 'admin confirmado: ordem fechada');
});

test('desativar: a si mesmo é recusado sem chamar nada', async () => {
  const api = falsa();
  await lanca(desativarUsuario(api, { id: 'eu' }, EU), 'a_si_mesmo', 'a si mesmo');
  assert.deepEqual(api.ordem, [], 'a si mesmo: nenhuma chamada');
});

test('desativar: avisa quando o alvo é o dono do app', async () => {
  const r = await desativarUsuario(falsa({ dono: 'alvo' }), ALVO, EU);
  assert.equal(r.aviso, AVISO_DONO, 'dono: aviso');
});

test('reativar: grava active:true ANTES de devolver a entrada user', async () => {
  const api = falsa({ membros: [] });
  const r = await reativarUsuario(api, ALVO);
  assert.deepEqual(api.ordem, ['gravar:alvo:true', 'membros', 'dar:alvo:user'], 'reativar: ordem fechada');
  assert.equal(r.jaEraMembro, false, 'reativar: entrada devolvida');
});

test('reativar: não regrava quem já é membro (não rebaixa admin)', async () => {
  const api = falsa({ membros: [{ userId: 'alvo', role: 'admin' }] });
  const r = await reativarUsuario(api, ALVO);
  assert.ok(!api.ordem.some((x) => x.startsWith('dar')), 'reativar membro: sem POST');
  assert.equal(r.jaEraMembro, true, 'reativar membro: já era membro');
});

test('reativar: gravar que falha não devolve a entrada', async () => {
  const api = falsa({ membros: [], gravarFalha: true });
  await lanca(reativarUsuario(api, ALVO), 'gravar_falhou', 'reativar gravar');
  assert.deepEqual(api.ordem, ['gravar:alvo:true'], 'reativar gravar: nada além');
});

test('reativar: falha ao devolver a entrada deixa a pessoa de fora, com mensagem', async () => {
  await lanca(reativarUsuario(falsa({ membros: [], dar: 500 }), ALVO), 'dar_falhou', 'reativar dar 500');
  await lanca(reativarUsuario(falsa({ membros: [], dar: 403 }), ALVO), 'plataforma_403', 'reativar dar 403');
  await lanca(reativarUsuario(falsa({ membrosStatus: 500 }), ALVO), 'membros_indisponivel', 'reativar lista 500');
});

test('Users.jsx: o botão passa pela lib, e não grava active direto', () => {
  const aqui = path.dirname(fileURLToPath(import.meta.url));
  const s = fs
    .readFileSync(path.join(aqui, '../pages/Users.jsx'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
  assert.equal(s.split('desativarUsuario(apiEntrada()').length - 1, 2, 'Users: desativar pela lib (com e sem confirmação)');
  assert.equal(s.split('reativarUsuario(apiEntrada()').length - 1, 1, 'Users: reativar pela lib');
  assert.equal((s.match(/active:\s*!u\.active/g) || []).length, 0, 'Users: nenhum PATCH de active direto');
});
