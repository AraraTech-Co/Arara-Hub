// Mutação de senha-de-seed.test.mjs.
//
// Cada mutante troca UM trecho (exatamente uma ocorrência) de um arquivo da API,
// roda o teste e exige a falha no caso com o nome esperado. O arquivo volta byte
// a byte depois de cada mutante.
//
// Roda com: node scripts/testes/mutacao-senha-de-seed.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const RAIZ = path.resolve(import.meta.dirname, '../..');
const TESTE = 'scripts/testes/senha-de-seed.test.mjs';

const LIB = 'src/lib/senha-de-seed.ts';
const SEED = 'prisma/seed.ts';
const AR_REGRA = '../../apps/portal-araratech/prisma/senha-do-seed.ts';
const AR_SEED = '../../apps/portal-araratech/prisma/seed.ts';
const MUTANTES = [
  { nome: 'seed não sai na recusa', arquivo: SEED, de: '  for (const motivo of recusas) console.error(motivo)\n  process.exit(1)\n', para: '  for (const motivo of recusas) console.error(motivo)\n',
    morre: 'seed real: sem senhas no ambiente sai com 1 antes do banco' },
  { nome: 'seed abre o banco antes de conferir', arquivo: SEED, de: "const recusas = motivosParaRecusarSeed()\n", para: "const prismaAntes = new PrismaClient()\nconst recusas = motivosParaRecusarSeed()\n",
    morre: 'seed real: sem senhas no ambiente sai com 1 antes do banco' },
  { nome: 'valor de exemplo aceito', arquivo: LIB, de: "  if (minusculo.startsWith('change-me') || minusculo.startsWith('replace-with')) {", para: "  if (minusculo.startsWith('replace-with')) {",
    morre: 'seed real: os valores do .env.example são recusados, e a senha não aparece' },
  { nome: 'mínimo de 8', arquivo: LIB, de: 'export const SENHA_DE_SEED_MIN_CHARS = 12', para: 'export const SENHA_DE_SEED_MIN_CHARS = 8',
    morre: 'regra: senhas recusadas e aceitas' },
  { nome: 'produção liberada', arquivo: LIB, de: '  if (producao && !liberado) {', para: '  if (false) {',
    morre: 'seed real: produção sem liberação sai com 1 mesmo com senhas fortes' },
  { nome: 'só a senha do admin conferida', arquivo: LIB, de: "    motivoSenhaDeSeedFraca('SEED_DEV_PASSWORD', env.SEED_DEV_PASSWORD),\n", para: '',
    morre: 'regra: as duas senhas são conferidas' },
  { nome: 'mensagem com o valor', arquivo: LIB, de: '    return `${nome} está com o valor de exemplo do .env.example.', para: '    return `${nome}=${v} está com o valor de exemplo do .env.example.',
    morre: 'seed real: os valores do .env.example são recusados, e a senha não aparece' },
  { nome: 'portal-araratech: senha fixa de volta', arquivo: AR_SEED, de: 'const SEED_PASSWORD = process.env.SEED_PASSWORD as string;', para: 'const SEED_PASSWORD = "password123";',
    morre: 'seed do portal-araratech: confere antes do banco e não imprime a senha' },
  { nome: 'portal-araratech: sem mínimo', arquivo: AR_REGRA, de: '  } else if (v.length < MIN) {', para: '  } else if (false) {',
    morre: 'seed do portal-araratech: mesma regra para SEED_PASSWORD' },
  { nome: 'portal-araratech: produção liberada', arquivo: AR_REGRA, de: '  if (producao && String(env.SEED_ALLOW_PRODUCTION ?? "").trim() !== "1") {', para: '  if (false) {',
    morre: 'seed do portal-araratech: mesma regra para SEED_PASSWORD' },
  { nome: 'portal-araratech: imprime a senha', arquivo: AR_SEED, de: '  console.log("Senha de todos: a de SEED_PASSWORD.");', para: '  console.log(`Password for all users: ${SEED_PASSWORD}`);',
    morre: 'seed do portal-araratech: confere antes do banco e não imprime a senha' },
  { nome: 'portal-araratech: confere depois do banco', arquivo: AR_SEED, de: 'const recusas = motivosParaRecusarSeed();', para: 'const prismaAntes = new PrismaClient();\nconst recusas = motivosParaRecusarSeed();',
    morre: 'seed do portal-araratech: confere antes do banco e não imprime a senha' },
];

function rodar() {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', TESTE], { cwd: RAIZ, encoding: 'utf8' });
  const saida = (r.stdout || '') + (r.stderr || '');
  const falhas = [...saida.matchAll(/^✖ (.+?) \(\d/gm)].map((m) => m[1]);
  const total = /ℹ tests (\d+)/.exec(saida);
  return { codigo: r.status, falhas: [...new Set(falhas)], total: total ? Number(total[1]) : -1, saida };
}

const base = rodar();
if (base.codigo !== 0 || base.total !== 9 || base.falhas.length) {
  console.log('BASE NÃO ESTÁ VERDE', base.codigo, base.total, base.falhas);
  console.log(base.saida.slice(-2000));
  process.exit(2);
}
console.log('base: 9/9 verdes');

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
