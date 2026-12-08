// Mutação de limite-de-corpo.test.mjs.
//
// Cada mutante troca UM trecho (exatamente uma ocorrência) de um arquivo da API,
// roda o teste e exige a falha no caso com o nome esperado. O arquivo volta byte
// a byte depois de cada mutante.
//
// Roda com: node scripts/testes/mutacao-limite-de-corpo.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const RAIZ = path.resolve(import.meta.dirname, '../..');
const TESTE = 'scripts/testes/limite-de-corpo.test.mjs';

const MUTANTES = [
  {
    nome: 'servidor volta ao limite grande',
    arquivo: 'src/server.ts',
    de: 'bodyLimit: DEFAULT_BODY_LIMIT_BYTES,',
    para: 'bodyLimit: 150 * 1024 * 1024,',
    morre: 'o servidor nasce com 1 MiB de limite',
  },
  {
    nome: 'padrão de 2 MiB',
    arquivo: 'src/plugins/raw-body.ts',
    de: 'export const DEFAULT_BODY_LIMIT_BYTES = 1024 * 1024',
    para: 'export const DEFAULT_BODY_LIMIT_BYTES = 2 * 1024 * 1024',
    morre: 'login: 2 MiB é recusado com 413 antes do handler',
  },
  {
    nome: 'rota dos apps sem o limite próprio',
    arquivo: 'src/modules/runtime/routes.ts',
    de: "app.all('/:appSlug/*', { bodyLimit: BODY_LIMIT_BYTES }, async",
    para: "app.all('/:appSlug/*', async",
    morre: 'rotas dos apps: 3 MiB de JSON (anexo) passa e chega ao handler',
  },
  {
    nome: 'plugin usa o teto grande em toda rota',
    arquivo: 'src/plugins/raw-body.ts',
    de: 'if (stored + buf.length > limite) {',
    para: 'if (stored + buf.length > BODY_LIMIT_BYTES) {',
    morre: 'login: 2 MiB em fluxo, sem Content-Length, é recusado pelo plugin',
  },
  {
    nome: 'plugin ignora o limite da rota',
    arquivo: 'src/plugins/raw-body.ts',
    de: 'return Number.isFinite(daRota) && daRota > 0 ? daRota : DEFAULT_BODY_LIMIT_BYTES',
    para: 'return DEFAULT_BODY_LIMIT_BYTES',
    morre: 'rotas dos apps: 3 MiB em fluxo também passa pelo plugin',
  },
  {
    nome: 'mensagem com o teto grande',
    arquivo: 'src/plugins/raw-body.ts',
    de: 'Math.max(1, Math.floor(limite / (1024 * 1024)))',
    para: 'Math.floor(BODY_LIMIT_BYTES / (1024 * 1024))',
    morre: 'login: 2 MiB é recusado com 413 antes do handler',
  },
];

function rodar() {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', TESTE], { cwd: RAIZ, encoding: 'utf8' });
  const saida = (r.stdout || '') + (r.stderr || '');
  const falhas = [...saida.matchAll(/^✖ (.+?) \(\d/gm)].map((m) => m[1]);
  const total = /ℹ tests (\d+)/.exec(saida);
  return { codigo: r.status, falhas: [...new Set(falhas)], total: total ? Number(total[1]) : -1, saida };
}

const base = rodar();
if (base.codigo !== 0 || base.total !== 10 || base.falhas.length) {
  console.log('BASE NÃO ESTÁ VERDE', base.codigo, base.total, base.falhas);
  console.log(base.saida.slice(-2000));
  process.exit(2);
}
console.log('base: 10/10 verdes');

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
