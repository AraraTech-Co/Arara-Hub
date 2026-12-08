// Mutação de hosting-so-quem-administra.test.mjs.
//
// Cada mutante troca UM trecho (a ocorrência indicada) de um arquivo da API,
// roda o teste e exige a falha no caso com o nome esperado. O arquivo volta
// byte a byte depois de cada mutante.
//
// Roda com: node scripts/testes/mutacao-hosting-so-quem-administra.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const RAIZ = path.resolve(import.meta.dirname, '../..');
const TESTE = 'scripts/testes/hosting-so-quem-administra.test.mjs';
const ROTAS = 'src/modules/hosting/routes.ts';
const GUARDA = 'if (!(await podeAdministrarApp(actor, found, app.prisma))) return forbidden(reply, RECUSA_ADMINISTRAR_APP)';
const ANTIGA = 'if (!canAccessApp(actor, found)) return forbidden(reply)';

// `n`: qual ocorrência trocar (0 = upload, 1 = start, 2 = stop, 3 = remoção).
const MUTANTES = [
  { nome: 'upload volta a aceitar membro', arquivo: ROTAS, de: GUARDA, para: ANTIGA, n: 0, total: 4, morre: 'membro_user: upload recusado com 403 antes de ler o arquivo' },
  { nome: 'start volta a aceitar membro', arquivo: ROTAS, de: GUARDA, para: ANTIGA, n: 1, total: 4, morre: 'membro_user: start, stop e remoção recusados com 403' },
  { nome: 'stop volta a aceitar membro', arquivo: ROTAS, de: GUARDA, para: ANTIGA, n: 2, total: 4, morre: 'membro_user: start, stop e remoção recusados com 403' },
  { nome: 'remoção volta a aceitar membro', arquivo: ROTAS, de: GUARDA, para: ANTIGA, n: 3, total: 4, morre: 'membro_user: start, stop e remoção recusados com 403' },
  { nome: 'recusa sem a mensagem', arquivo: ROTAS, de: GUARDA, para: GUARDA.replace('forbidden(reply, RECUSA_ADMINISTRAR_APP)', 'forbidden(reply)'), n: 1, total: 4, morre: 'a recusa traz a mensagem de quem administra o app' },
  { nome: 'produção não desliga sozinha', arquivo: ROTAS, de: "return env.NODE_ENV === 'production' && env.DISABLE_APP_HOSTING !== '0'", para: 'return false', n: 0, total: 1, morre: 'produção sem a flag: rotas e proxy respondem 410, sem consultar o banco' },
  { nome: 'produção aceita flag vazia como ligada', arquivo: ROTAS, de: "env.DISABLE_APP_HOSTING !== '0'", para: 'env.DISABLE_APP_HOSTING === undefined', n: 0, total: 1, morre: 'hostingDesligado: as combinações de ambiente' },
  { nome: 'proxy com a conferência antiga', arquivo: ROTAS, de: 'if (hostingDesligado()) {', para: "if (process.env.DISABLE_APP_HOSTING === '1') {", n: 1, total: 2, morre: 'produção sem a flag: rotas e proxy respondem 410, sem consultar o banco' },
  { nome: 'rotas com a conferência antiga', arquivo: ROTAS, de: 'if (hostingDesligado()) {', para: "if (process.env.DISABLE_APP_HOSTING === '1') {", n: 0, total: 2, morre: 'produção sem a flag: rotas e proxy respondem 410, sem consultar o banco' },
  { nome: 'restauração ignora o hosting desligado', arquivo: 'src/server.ts', de: " || hostingDesligado()) {", para: ') {', n: 0, total: 1, morre: 'a restauração de hosts no boot também respeita o hosting desligado' },
];

function rodar() {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', TESTE], { cwd: RAIZ, encoding: 'utf8' });
  const saida = (r.stdout || '') + (r.stderr || '');
  const falhas = [...new Set([...saida.matchAll(/^✖ (.+?) \(\d/gm)].map((m) => m[1]))];
  const total = /ℹ tests (\d+)/.exec(saida);
  return { codigo: r.status, falhas, total: total ? Number(total[1]) : -1, saida };
}

const ESPERADOS = 18;
const base = rodar();
if (base.codigo !== 0 || base.total !== ESPERADOS || base.falhas.length) {
  console.log('BASE NÃO ESTÁ VERDE', base.codigo, base.total, base.falhas);
  process.exit(2);
}
console.log(`base: ${ESPERADOS}/${ESPERADOS} verdes`);

let mortos = 0;
for (const m of MUTANTES) {
  const arq = path.join(RAIZ, m.arquivo);
  const original = fs.readFileSync(arq, 'utf8');
  try {
    const partes = original.split(m.de);
    if (partes.length - 1 !== m.total) { console.log(`NÃO APLICOU (${partes.length - 1}x)  ${m.nome}`); continue; }
    const mutado = partes.slice(0, m.n + 1).join(m.de) + m.para + partes.slice(m.n + 1).join(m.de);
    fs.writeFileSync(arq, mutado);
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
