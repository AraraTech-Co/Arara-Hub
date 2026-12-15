// registrar-remoto.sh com ssh e docker falsos: o comando remoto roda de verdade numa pasta que faz de /app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SH = path.resolve(AQUI, '../registrar-remoto.sh');
const NOME = 'central-gestao-registrar-1-1';
const LISTA = '[{"email":"segredo@x.test"}]';
function cena() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-remoto-'));
  const bin = path.join(d, 'bin');
  const app = path.join(d, 'app');
  fs.mkdirSync(bin); fs.mkdirSync(app);
  const exe = (n, c) => fs.writeFileSync(path.join(bin, n), '#!/bin/bash\n' + c, { mode: 0o755 });
  exe('ssh', 'n=$(cat "$D/n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$D/n"; [ "${FALHA_SSH:-}" = "$n" ] && exit 255; echo "${@:4}" >> "$D/cmds"; exec bash -c "${*:4}"');
  exe('docker', `a=("$@"); while [ "\${a[0]}" != arara-platform-prd ]; do a=("\${a[@]:1}"); done; a=("\${a[@]:1}")
if [ "\${a[0]}" = node ]; then cat > "$D/recebido"; ls "$D/app/${NOME}" > "$D/visto"; [ -n "\${PAUSA:-}" ] && sleep 8; echo "\${a[*]}" > "$D/node"; exit \${FALHA_NODE:-0}; fi
c="\${a[2]}"; [ -n "\${FALHA_RM:-}" ] && c="\${c/rm -rf/true}"; exec sh -c "\${c//\\/app/$D/app}"`);
  const base = { ...process.env, PATH: bin + ':' + process.env.PATH, D: d, SSH_CONFIG: '/x', NOME, PESSOAS: LISTA, APLICAR: 'false' };
  const roda = (passo, env = {}) => spawnSync('bash', [SH, passo], { encoding: 'utf8', env: { ...base, ...env } });
  const contem = () => spawnSync('grep', ['-rl', 'segredo@x.test', app], { encoding: 'utf8' }).stdout.trim();
  const le = (f) => fs.readFileSync(path.join(d, f), 'utf8');
  return { d, app, roda, contem, le, env: base };
}
test('executar: lista chega só por stdin e nunca vira arquivo no contêiner', () => {
  const c = cena();
  const r = c.roda('executar');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(c.le('recebido'), LISTA);
  assert.deepEqual(c.le('visto').trim().split('\n').sort(), ['models.json', 'registrar.mjs']);
  assert.equal(c.contem(), '');
  assert.doesNotMatch(c.le('cmds') + r.stdout + r.stderr, /segredo/);
  assert.equal(c.roda('limpar').status, 0);
  assert.deepEqual(fs.readdirSync(c.app), []);
});
test('só tabelas: sem secret, sem stdin, e chama --so-tabelas', () => {
  const c = cena();
  const r = c.roda('executar', { SO_TABELAS: 'true', PESSOAS: '' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(c.le('recebido'), '', 'nada chega pela entrada padrão');
  assert.match(c.le('node').trim(), /registrar\.mjs --so-tabelas$/);
  assert.equal(c.roda('limpar').status, 0);
  const c2 = cena();
  const a = c2.roda('executar', { SO_TABELAS: 'true', APLICAR: 'true' });
  assert.equal(a.status, 0, a.stderr);
  assert.equal(c2.le('recebido'), '', 'com o secret presente, a lista também não vai');
  assert.match(c2.le('node').trim(), /registrar\.mjs --so-tabelas --aplicar$/);
});
test('só tabelas só com "true" exato; fora disso segue exigindo o secret', () => {
  for (const v of ['TRUE', '1', 'false', '']) {
    const c = cena();
    const r = c.roda('executar', { SO_TABELAS: v, PESSOAS: '' });
    assert.notEqual(r.status, 0, v);
    assert.match(r.stdout, /Secret CENTRAL_GESTAO_PESSOAS ausente/, v);
  }
  const c = cena();
  assert.equal(c.roda('executar', { SO_TABELAS: 'false' }).status, 0);
  assert.doesNotMatch(c.le('node'), /--so-tabelas/);
  assert.equal(c.le('recebido'), LISTA);
});
test('aplicar só com "true" exato', () => {
  for (const [v, tem] of [['true', true], ['false', false], ['', false], ['TRUE', false], ['1', false]]) {
    const c = cena();
    assert.equal(c.roda('executar', { APLICAR: v }).status, 0);
    assert.equal(c.le('node').includes('--aplicar'), tem, v);
  }
});
test('queda em qualquer conexão reprova e não deixa a lista para trás', () => {
  for (const n of ['1', '2']) {
    const c = cena();
    assert.notEqual(c.roda('executar', { FALHA_SSH: n }).status, 0);
    assert.equal(c.contem(), '');
    assert.equal(c.roda('limpar').status, 0);
    assert.deepEqual(fs.readdirSync(c.app), []);
  }
});
test('cancelamento no meio: nada pessoal fica e a limpeza remove o código', async () => {
  for (const sinal of ['SIGINT', 'SIGTERM', 'SIGKILL']) {
    const c = cena();
    const p = spawn('bash', [SH, 'executar'], { env: { ...c.env, PAUSA: '1' }, stdio: 'ignore', detached: true });
    for (let i = 0; i < 100 && !fs.existsSync(path.join(c.d, 'visto')); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(fs.existsSync(path.join(c.d, 'visto')), 'estava no meio');
    process.kill(-p.pid, sinal);
    await new Promise((r) => (p.exitCode !== null || p.signalCode ? r() : p.on('exit', r)));
    assert.equal(c.contem(), '');
    assert.equal(c.roda('limpar').status, 0, sinal);
    assert.deepEqual(fs.readdirSync(c.app), []);
  }
});
test('falha do registrador reprova o passo', () => {
  assert.notEqual(cena().roda('executar', { FALHA_NODE: '1' }).status, 0);
});
test('limpeza que não limpa, ou não conecta, reprova o job', () => {
  const c = cena();
  c.roda('executar');
  assert.notEqual(c.roda('limpar', { FALHA_RM: '1' }).status, 0);
  const s = cena();
  assert.notEqual(s.roda('limpar', { FALHA_SSH: '1' }).status, 0);
});
test('pasta que já existe no contêiner não é reusada', () => {
  const c = cena();
  fs.mkdirSync(path.join(c.app, NOME));
  assert.notEqual(c.roda('executar').status, 0);
  assert.equal(fs.existsSync(path.join(c.d, 'node')), false);
});
test('limpeza avisa para simular antes de repetir', () => {
  assert.match(cena().roda('limpar').stdout, /SIMULAÇÃO antes de repetir/);
});
test('sem secret ou com NOME estranho não conecta', () => {
  for (const env of [{ PESSOAS: '' }, { NOME: '../x' }, { NOME: 'a; rm -rf b' }]) {
    const c = cena();
    assert.notEqual(c.roda('executar', env).status, 0);
    assert.equal(fs.existsSync(path.join(c.d, 'n')), false);
  }
});
test('workflow: manual, só master, limpeza sempre', () => {
  const y = fs.readFileSync(path.resolve(AQUI, '../../../../../.github/workflows/central-gestao-registrar.yml'), 'utf8').replace(/^\s*#.*$/gm, '');
  assert.match(y, /if: github\.ref == 'refs\/heads\/master'/);
  assert.match(y, /- name: Limpar[^\n]*\n\s*if: always\(\) && env\.SSH_CONFIG != ''\n\s*run: bash \S+\/registrar-remoto\.sh limpar\s*$/);
  assert.match(y, /^permissions:\n  contents: read\n\n/m);
  assert.match(y, /^  cancel-in-progress: false$/m);
  assert.doesNotMatch(y, /^\s*(push|pull_request|schedule):/m);
  assert.match(y, /so_tabelas:\n\s*description: [^\n]+\n\s*type: boolean\n\s*default: false/);
  assert.match(y, /SO_TABELAS: \$\{\{ inputs\.so_tabelas \}\}/);
});
