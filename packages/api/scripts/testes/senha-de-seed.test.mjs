// Seed: só roda com senha forte vinda do ambiente, e não roda em produção sem
// liberação explícita.
//
// O QUE SE GARANTE:
//   - a regra (src/lib/senha-de-seed.ts): ausente, vazia, de exemplo
//     (change-me*, replace-with*) ou com menos de 12 caracteres (o que inclui as
//     comuns, como password123) é recusada;
//     produção sem SEED_ALLOW_PRODUCTION=1 é recusada;
//   - o seed REAL (prisma/seed.ts, executado) sai com 1 e a mensagem ANTES de
//     abrir o banco, sem imprimir a senha; com senhas fortes fora de produção
//     passa da conferência (e chega ao Prisma);
//   - o .env.example continua com os valores de exemplo, e eles são recusados;
//   - o seed do portal-araratech segue a mesma regra para SEED_PASSWORD.
//
// Roda com: node --import tsx --test scripts/testes/senha-de-seed.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const API = path.resolve(import.meta.dirname, '../..');
const RAIZ = path.resolve(API, '../..');
// Carga tolerante: sem o módulo, os casos de regra falham por asserção.
const S = await import('../../src/lib/senha-de-seed.ts').catch(() => null);
const A = await import(path.join(RAIZ, 'apps/portal-araratech/prisma/senha-do-seed.ts')).catch(() => null);

const FORTE = () => randomBytes(18).toString('base64');

test('regra: senhas recusadas e aceitas', () => {
  assert.ok(S, 'src/lib/senha-de-seed.ts existe');
  const m = (v) => S.motivoSenhaDeSeedFraca('SEED_ADMIN_PASSWORD', v);
  for (const ruim of [undefined, '', '   ', 'change-me-admin', 'CHANGE-ME-dev', 'replace-with-algo-bem-comprido',
    'password123', 'Admin123', 'senha', 'curta123456', ' 12345678901 ']) {
    assert.ok(m(ruim), `deveria recusar ${JSON.stringify(ruim)}`);
  }
  assert.match(m(undefined), /obrigatória/);
  assert.match(m('change-me-admin'), /exemplo/);
  assert.match(m('password123'), /12 caracteres/);
  assert.match(m('curta123456'), /12 caracteres/);
  for (const boa of ['abcdefghijkl', FORTE(), '  abcdefghijkl  ']) assert.equal(m(boa), null, boa);
  assert.ok(!m('change-me-admin').includes('change-me-admin'), 'a mensagem não traz o valor');
});

test('regra: produção só com SEED_ALLOW_PRODUCTION=1', () => {
  assert.ok(S, 'src/lib/senha-de-seed.ts existe');
  assert.match(S.motivoSeedEmProducao({ NODE_ENV: 'production' }) || '', /não roda em produção/);
  assert.match(S.motivoSeedEmProducao({ NODE_ENV: ' production ', SEED_ALLOW_PRODUCTION: '0' }) || '', /não roda em produção/);
  assert.equal(S.motivoSeedEmProducao({ NODE_ENV: 'production', SEED_ALLOW_PRODUCTION: '1' }), null);
  assert.equal(S.motivoSeedEmProducao({ NODE_ENV: 'development' }), null);
  assert.equal(S.motivoSeedEmProducao({}), null);
});

test('regra: as duas senhas são conferidas', () => {
  assert.ok(S, 'src/lib/senha-de-seed.ts existe');
  const r = S.motivosParaRecusarSeed({ SEED_ADMIN_PASSWORD: FORTE(), SEED_DEV_PASSWORD: 'change-me-dev' });
  assert.equal(r.length, 1);
  assert.match(r[0], /SEED_DEV_PASSWORD/);
  assert.deepEqual(S.motivosParaRecusarSeed({ SEED_ADMIN_PASSWORD: FORTE(), SEED_DEV_PASSWORD: FORTE() }), []);
});

/** Executa o seed real, com o ambiente dado (sem herdar SEED_* nem NODE_ENV daqui). */
function seed(extra) {
  const env = { ...process.env, DATABASE_URL: 'postgresql://ninguem@127.0.0.1:1/ninguem', ...extra };
  for (const k of ['SEED_ADMIN_PASSWORD', 'SEED_DEV_PASSWORD', 'NODE_ENV', 'SEED_ALLOW_PRODUCTION']) if (!(k in extra)) delete env[k];
  return new Promise((resolve) => {
    // cwd numa pasta sem .env: o `dotenv/config` do seed não pode trazer senha de fora.
    const pasta = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'seed-'));
    const p = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), path.join(API, 'prisma/seed.ts')], { cwd: pasta, env });
    let saida = '';
    p.stdout.on('data', (d) => { saida += d; });
    p.stderr.on('data', (d) => { saida += d; });
    const t = setTimeout(() => { p.kill(); resolve({ codigo: 'rodando', saida }); }, 20_000);
    p.on('exit', (codigo) => { clearTimeout(t); fs.rmSync(pasta, { recursive: true, force: true }); resolve({ codigo, saida }); });
  });
}

const CHEGOU_NO_BANCO = /prisma|ECONNREFUSED|Can't reach database|P1001/i;

test('seed real: sem senhas no ambiente sai com 1 antes do banco', async () => {
  const r = await seed({});
  assert.equal(r.codigo, 1, r.saida);
  assert.match(r.saida, /SEED_ADMIN_PASSWORD é obrigatória/);
  assert.match(r.saida, /SEED_DEV_PASSWORD é obrigatória/);
  assert.doesNotMatch(r.saida, CHEGOU_NO_BANCO, r.saida);
});

test('seed real: os valores do .env.example são recusados, e a senha não aparece', async () => {
  const exemplo = fs.readFileSync(path.join(API, '.env.example'), 'utf8');
  const ler = (k) => (new RegExp('^' + k + '=(.*)$', 'm').exec(exemplo) || [])[1];
  const admin = ler('SEED_ADMIN_PASSWORD'), dev = ler('SEED_DEV_PASSWORD');
  assert.ok(admin && dev, 'o .env.example continua com os exemplos');
  const r = await seed({ SEED_ADMIN_PASSWORD: admin, SEED_DEV_PASSWORD: dev });
  assert.equal(r.codigo, 1, r.saida);
  assert.match(r.saida, /SEED_ADMIN_PASSWORD está com o valor de exemplo/);
  assert.ok(!r.saida.includes(admin) && !r.saida.includes(dev), 'a senha apareceu na saída');
  assert.doesNotMatch(r.saida, CHEGOU_NO_BANCO, r.saida);
});

test('seed real: produção sem liberação sai com 1 mesmo com senhas fortes', async () => {
  const r = await seed({ NODE_ENV: 'production', SEED_ADMIN_PASSWORD: FORTE(), SEED_DEV_PASSWORD: FORTE() });
  assert.equal(r.codigo, 1, r.saida);
  assert.match(r.saida, /não roda em produção/);
  assert.doesNotMatch(r.saida, CHEGOU_NO_BANCO, r.saida);
});

test('seed real: contraste, senhas fortes fora de produção passam da conferência', async () => {
  const a = FORTE(), d = FORTE();
  const r = await seed({ SEED_ADMIN_PASSWORD: a, SEED_DEV_PASSWORD: d });
  assert.doesNotMatch(r.saida, /SEED_(ADMIN|DEV)_PASSWORD (é|está|precisa)|não roda em produção/, r.saida);
  assert.match(r.saida, CHEGOU_NO_BANCO, r.saida);
  assert.ok(!r.saida.includes(a) && !r.saida.includes(d), 'a senha apareceu na saída');
});

test('seed do portal-araratech: mesma regra para SEED_PASSWORD', () => {
  assert.ok(A, 'apps/portal-araratech/prisma/senha-do-seed.ts existe');
  const m = (env) => A.motivosParaRecusarSeed(env);
  for (const ruim of [undefined, '', 'password123', 'change-me-x', 'curta123456']) {
    assert.equal(m({ SEED_PASSWORD: ruim }).length, 1, `deveria recusar ${JSON.stringify(ruim)}`);
  }
  assert.deepEqual(m({ SEED_PASSWORD: FORTE() }), []);
  assert.match(m({ NODE_ENV: 'production', SEED_PASSWORD: FORTE() })[0] || '', /não roda em produção/);
  assert.deepEqual(m({ NODE_ENV: 'production', SEED_ALLOW_PRODUCTION: '1', SEED_PASSWORD: FORTE() }), []);
});

test('seed do portal-araratech: confere antes do banco e não imprime a senha', () => {
  const codigo = fs.readFileSync(path.join(RAIZ, 'apps/portal-araratech/prisma/seed.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1');
  assert.ok(!/["']password123["']/.test(codigo), 'senha fixa no código');
  const conferencia = codigo.indexOf('motivosParaRecusarSeed()');
  const banco = codigo.indexOf('new PrismaClient()');
  assert.ok(conferencia > 0 && banco > conferencia, 'a conferência vem antes do PrismaClient');
  assert.ok(!/console\.\w+\([^)]*SEED_PASSWORD\s*\}/.test(codigo) && !/password:\s*SEED_PASSWORD/.test(codigo), 'a senha é impressa');
});
