// node --test apps/portal-cursos/src/lib/acesso.test.mjs  (transpila acesso.ts com esbuild)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const FONTE = process.env.ACESSO_TS || path.join(AQUI, 'acesso.ts');
const ESBUILD = process.env.ESBUILD || path.join(os.homedir(), 'Dev/wt-conv/node_modules/.bin/esbuild');
const saida = path.join(fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'acesso-')), 'acesso.mjs');
execFileSync(ESBUILD, [FONTE, '--format=esm', '--outfile=' + saida, '--log-level=error']);
const A = await import(pathToFileURL(saida).href);

const buscarCom = (status, chamadas = []) => async (url, init) => { chamadas.push({ url, init }); return { status }; };

test('200 → ok', async () => assert.equal(await A.conferirAcesso(buscarCom(200), '/u', 't'), 'ok'));
test('403 → sem_acesso', async () => assert.equal(await A.conferirAcesso(buscarCom(403), '/u', 't'), 'sem_acesso'));
test('401 → sem_acesso', async () => assert.equal(await A.conferirAcesso(buscarCom(401), '/u', 't'), 'sem_acesso'));
test('500 → erro (não diz "sem acesso")', async () => assert.equal(await A.conferirAcesso(buscarCom(500), '/u', 't'), 'erro'));
test('404 → erro', async () => assert.equal(await A.conferirAcesso(buscarCom(404), '/u', 't'), 'erro'));
test('rede falhou → erro', async () => assert.equal(await A.conferirAcesso(async () => { throw new Error('x'); }, '/u', 't'), 'erro'));
test('sem token → sem_acesso e não chama', async () => {
  const ch = [];
  assert.equal(await A.conferirAcesso(buscarCom(200, ch), '/u', null), 'sem_acesso');
  assert.equal(ch.length, 0);
});
test('manda o Bearer na URL pedida', async () => {
  const ch = [];
  await A.conferirAcesso(buscarCom(200, ch), 'https://api/v1/r/portal-cursos/courses', 'tok-1');
  assert.equal(ch[0].url, 'https://api/v1/r/portal-cursos/courses');
  assert.equal(ch[0].init.headers.Authorization, 'Bearer tok-1');
});
test('avisos', () => {
  assert.match(A.AVISO_SEM_ACESSO, /Sem acesso ao Aprendizado/);
  assert.match(A.AVISO_ERRO_ACESSO, /Tente de novo/);
});
test('sentinela: 9 casos', () => {});
