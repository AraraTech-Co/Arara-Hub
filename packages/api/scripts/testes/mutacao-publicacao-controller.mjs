// Mutação de publicacao-controller.test.mjs.
//
// Cada mutante troca UM trecho (exatamente uma ocorrência) de um arquivo da API,
// roda o teste e exige a falha no caso com o nome esperado. O arquivo volta byte
// a byte depois de cada mutante.
//
// Roda com: node scripts/testes/mutacao-publicacao-controller.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const RAIZ = path.resolve(import.meta.dirname, '../..');
const TESTE = 'scripts/testes/publicacao-controller.test.mjs';

const LIB = 'src/lib/publicacao-controller.ts';
const MUTANTES = [
  { nome: 'boot sem a conferência', arquivo: 'src/server.ts', de: '    assertPublicacaoDeControllerDesligadaEmProducao()\n', para: '',
    morre: 'boot: produção com a flag em 1 sai com 1 antes dos plugins' },
  { nome: 'conferência só avisa', arquivo: LIB, de: '  if (motivo) throw new Error(motivo)', para: '  if (motivo) console.warn(motivo)',
    morre: 'boot: produção com a flag em 1 sai com 1 antes dos plugins' },
  { nome: 'rota com a conferência antiga', arquivo: 'src/modules/modules/routes.ts', de: '    if (!publicacaoDeControllerLigada()) {', para: "    if (process.env.ALLOW_DB_CONTROLLER_PUBLISH !== '1') {",
    morre: 'rota: produção com a flag em 1 responde 410 sem consultar o banco' },
  { nome: 'rota ignora produção', arquivo: LIB, de: '  return ligadaNaFlag(env) && !emProducao(env)', para: '  return ligadaNaFlag(env)',
    morre: 'rota: produção com a flag em 1 responde 410 sem consultar o banco' },
  { nome: 'boot recusa fora de produção', arquivo: LIB, de: '  if (emProducao(env) && ligadaNaFlag(env)) {', para: '  if (ligadaNaFlag(env)) {',
    morre: 'regra: o boot recusa só produção com a flag em 1' },
  { nome: 'flag sem trim', arquivo: LIB, de: "String(env.ALLOW_DB_CONTROLLER_PUBLISH ?? '').trim() === '1'", para: "String(env.ALLOW_DB_CONTROLLER_PUBLISH ?? '') === '1'",
    morre: 'regra: a rota só atende fora de produção com a flag em 1' },
  { nome: 'NODE_ENV sem trim', arquivo: LIB, de: "String(env.NODE_ENV ?? '').trim() === 'production'", para: "String(env.NODE_ENV ?? '') === 'production'",
    morre: 'regra: a rota só atende fora de produção com a flag em 1' },
];

function rodar() {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', TESTE], { cwd: RAIZ, encoding: 'utf8' });
  const saida = (r.stdout || '') + (r.stderr || '');
  const falhas = [...saida.matchAll(/^✖ (.+?) \(\d/gm)].map((m) => m[1]);
  const total = /ℹ tests (\d+)/.exec(saida);
  return { codigo: r.status, falhas: [...new Set(falhas)], total: total ? Number(total[1]) : -1, saida };
}

const base = rodar();
if (base.codigo !== 0 || base.total !== 8 || base.falhas.length) {
  console.log('BASE NÃO ESTÁ VERDE', base.codigo, base.total, base.falhas);
  console.log(base.saida.slice(-2000));
  process.exit(2);
}
console.log('base: 8/8 verdes');

let mortos = 0;
for (const m of MUTANTES) {
  const arq = path.join(RAIZ, m.arquivo);
  const original = fs.readFileSync(arq, 'utf8');
  try {
    const n = original.split(m.de).length - 1;
    if (n !== 1) { console.log(`NÃO APLICOU (${n}x)  ${m.nome}`); continue; }
    fs.writeFileSync(arq, original.replace(m.de, m.para));
    const r = rodar();
    if (r.codigo !== 0 && r.falhas.includes(m.morre)) {
      mortos++;
      console.log(`morto        ${m.nome}  <- "${m.morre}"`);
    } else {
      console.log(`VIVO/OUTRO   ${m.nome}  (exit ${r.codigo}; total ${r.total}; falhas ${JSON.stringify(r.falhas)})`);
    }
  } finally {
    fs.writeFileSync(arq, original);
  }
  if (fs.readFileSync(arq, 'utf8') !== original) throw new Error('não restaurou ' + m.arquivo);
}
console.log(`\n${mortos}/${MUTANTES.length} mutantes mortos no caso esperado; arquivos restaurados`);
process.exit(mortos === MUTANTES.length ? 0 : 1);
