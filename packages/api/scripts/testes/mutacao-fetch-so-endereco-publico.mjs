// Mutação de fetch-so-endereco-publico.test.mjs. Rode numa CÓPIA (altera e restaura o arquivo).
//   node scripts/testes/mutacao-fetch-so-endereco-publico.mjs   (de packages/api)
// Cada mutante é uma lista de trocas [arquivo, de, para]; `de` tem de aparecer exatamente uma vez,
// e o mutante só conta como morto se reprovar o caso esperado.
//
// Sem mutante, de propósito: o filtro por `family` do lookup (o Node e o undici não pedem família
// nas chamadas deste fetch; ele existe para cumprir o contrato do `lookup` do `net.connect`) e o
// `lista.length === 0` (sem ele, a lista vazia cai no "nenhum endereço da família" e também não conecta).
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const S = 'src/lib/sandbox-fetch.ts';
function roda() {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-reporter=tap', 'scripts/testes/fetch-so-endereco-publico.test.mjs'], { encoding: 'utf8', timeout: 300_000, killSignal: 'SIGKILL' });
  const n = (k) => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1]);
  const falhos = [...r.stdout.matchAll(/^\s*not ok \d+ - (.+)$/gm)].map((m) => m[1]);
  return { pass: n('pass'), fail: n('fail'), skip: n('skipped'), canc: n('cancelled'), falhos };
}
const TOTAL = 20;
const M = [
  ['sem a faixa 0.0.0.0, 8', [[S, "['0.0.0.0', 8],", '']], 'faixas: cada endereço'],
  ['sem a faixa 10.0.0.0, 8', [[S, "['10.0.0.0', 8],", '']], 'faixas: cada endereço'],
  ['sem a faixa 100.64.0.0, 10', [[S, "['100.64.0.0', 10],", '']], 'faixas: cada endereço'],
  ['sem a faixa 127.0.0.0, 8', [[S, "['127.0.0.0', 8],", '']], 'faixas: cada endereço'],
  ['sem a faixa 169.254.0.0, 16', [[S, "['169.254.0.0', 16],", '']], 'faixas: cada endereço'],
  ['sem a faixa 172.16.0.0, 12', [[S, "['172.16.0.0', 12],", '']], 'faixas: cada endereço'],
  ['sem a faixa 192.0.0.0, 24', [[S, "['192.0.0.0', 24],", '']], 'faixas: cada endereço'],
  ['sem a faixa 192.0.2.0, 24', [[S, "['192.0.2.0', 24],", '']], 'faixas: cada endereço'],
  ['sem a faixa 192.168.0.0, 16', [[S, "['192.168.0.0', 16],", '']], 'faixas: cada endereço'],
  ['sem a faixa 198.18.0.0, 15', [[S, "['198.18.0.0', 15],", '']], 'faixas: cada endereço'],
  ['sem a faixa 198.51.100.0, 24', [[S, "['198.51.100.0', 24],", '']], 'faixas: cada endereço'],
  ['sem a faixa 203.0.113.0, 24', [[S, "['203.0.113.0', 24],", '']], 'faixas: cada endereço'],
  ['sem a faixa 224.0.0.0, 4', [[S, "['224.0.0.0', 4],", '']], 'faixas: cada endereço'],
  ['sem a faixa 240.0.0.0, 4', [[S, "['240.0.0.0', 4],", '']], 'faixas: cada endereço'],
  ['sem a faixa ::, 128', [[S, "['::', 128],", '']], 'faixas: cada endereço'],
  ['sem a faixa ::1, 128', [[S, "['::1', 128],", '']], 'faixas: cada endereço'],
  ['sem a faixa 64:ff9b::, 96', [[S, "['64:ff9b::', 96],", '']], 'faixas: cada endereço'],
  ['sem a faixa 64:ff9b:1::, 48', [[S, "['64:ff9b:1::', 48],", '']], 'faixas: cada endereço'],
  ['sem a faixa 100::, 64', [[S, "['100::', 64],", '']], 'faixas: cada endereço'],
  ['sem a faixa 2001::, 32', [[S, "['2001::', 32],", '']], 'faixas: cada endereço'],
  ['sem a faixa 2001:db8::, 32', [[S, "['2001:db8::', 32],", '']], 'faixas: cada endereço'],
  ['sem a faixa 2002::, 16', [[S, "['2002::', 16],", '']], 'faixas: cada endereço'],
  ['sem a faixa fc00::, 7', [[S, "['fc00::', 7],", '']], 'faixas: cada endereço'],
  ['sem a faixa fe80::, 10', [[S, "['fe80::', 10],", '']], 'faixas: cada endereço'],
  ['sem a faixa ff00::, 8', [[S, "['ff00::', 8],", '']], 'faixas: cada endereço'],
  ['confere só o primeiro endereço', [[S, 'lista.length === 0 || lista.some((e) => !ehPublico(e.address))', 'lista.length === 0 || !ehPublico(lista[0].address)']], 'resolve e recusa: basta UM'],
  ['forma única quando pedem all', [[S, 'if (op.all) return cb(', 'if (false) return cb(']], 'lookup no net.connect real (autoSelectFamily true)'],
  ['DNS do sistema sem all', [[S, '{ all: true, verbatim: true }', '{ verbatim: true }']], 'exportado'],
  ['sem tirar o colchete', [[S, "host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host", 'host']], 'IP na URL é conferido: [::1]'],
  ['sem conferir IP da URL', [[S, 'if (isIP(literal) && !dep.ehPublico(literal)) {', 'if (false) {']], 'IP na URL é conferido: 2130706433'],
  ['sem o lookup conferido', [[S, '      dispatcher: agente,\n', '']], 'exportado'],
  ['qualquer porta', [[S, "((url: URL) => url.port === '')", '((url: URL) => true)']], 'porta'],
  ['sem a regra da própria API', [[S, "host === hostDaApi() && !url.pathname.startsWith('/v1/r/')", 'false']], 'própria API'],
  ['caminho cru em vez do normalizado', [[S, "!url.pathname.startsWith('/v1/r/')", "!urlStr.includes('/v1/r/')"]], 'própria API'],
  ['caminho sem diferenciar maiúscula', [[S, "!url.pathname.startsWith('/v1/r/')", "!url.pathname.toLowerCase().startsWith('/v1/r/')"]], 'própria API'],
  ['prefixo sem a barra final', [[S, "!url.pathname.startsWith('/v1/r/')", "!url.pathname.startsWith('/v1/r')"]], 'própria API'],
];

const aplica = (s, de, para) => (s.split(de).length === 2 ? s.replace(de, () => para) : null);
const base = roda();
if (base.fail !== 0 || base.skip !== 0 || base.canc !== 0 || base.pass !== TOTAL) throw new Error('base ruim: ' + JSON.stringify(base));
let mortos = 0;
const ruins = [];
for (const [nome, trocas, esperado] of M) {
  const originais = new Map();
  let aplicou = true;
  for (const [arq, de, para] of trocas) {
    if (!originais.has(arq)) originais.set(arq, fs.readFileSync(arq, 'utf8'));
    const novo = aplica(fs.readFileSync(arq, 'utf8'), de, para);
    if (novo === null) { aplicou = false; ruins.push(`NÃO APLICOU (${nome}): ${de.slice(0, 70)}`); break; }
    fs.writeFileSync(arq, novo);
  }
  let r;
  try {
    if (aplicou) r = roda();
  } finally {
    for (const [arq, s] of originais) fs.writeFileSync(arq, s);
  }
  if (!aplicou) continue;
  if (r.pass + r.fail === TOTAL && r.falhos.some((f) => f.startsWith(esperado))) { mortos += 1; console.log('morto |', nome, '|', r.fail, 'falhas | ex.:', r.falhos[0]); }
  else ruins.push('VIVO ou fora do caso esperado: ' + nome + ' ' + JSON.stringify(r));
}
const fim = roda();
console.log(`base ${base.pass} · mutantes ${M.length} · mortos ${mortos} · base no fim: ${fim.fail === 0 && fim.pass === base.pass ? 'verde' : 'RUIM'}`);
for (const x of ruins) console.log(x);
process.exit(ruins.length || fim.fail ? 1 : 0);
