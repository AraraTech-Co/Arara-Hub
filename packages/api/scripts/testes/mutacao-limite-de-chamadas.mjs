// Mutação de limite-de-chamadas.test.mjs. Rode numa CÓPIA (altera e restaura os arquivos).
//   node scripts/testes/mutacao-limite-de-chamadas.mjs   (de packages/api)
// Cada mutante é uma lista de trocas [arquivo, de, para]; `de` tem de aparecer exatamente uma vez,
// e o mutante só conta como morto se reprovar o caso esperado.
//
// Sem mutante, de propósito: a posição do limite no runtime antes do segredo é conferida pela
// contagem de leituras do segredo no caso "runtime" (o mutante "sem o limite no runtime" a cobre).
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const L = 'src/lib/limite-de-chamadas.ts';
const A = 'src/modules/auth/routes.ts';
const R = 'src/modules/runtime/routes.ts';
function roda() {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-reporter=tap', 'scripts/testes/limite-de-chamadas.test.mjs'], { encoding: 'utf8', timeout: 300_000, killSignal: 'SIGKILL' });
  const n = (k) => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1]);
  const falhos = [...r.stdout.matchAll(/^\s*not ok \d+ - (.+)$/gm)].map((m) => m[1]);
  return { pass: n('pass'), fail: n('fail'), skip: n('skipped'), canc: n('cancelled'), falhos };
}
const TOTAL = 14;
const M = [
  ['janela não expira', [[L, '.filter((t) => t > desde)', '.filter(() => true)']], 'módulo: janela'],
  ['limite com >', [[L, 'vivas.length >= this.limite.maximo', 'vivas.length > this.limite.maximo']], 'módulo: janela'],
  ['devolver duas vezes', [[L, '        if (devolvida) return\n', '']], 'módulo: devolver'],
  ['usar não renova a chave', [[L, '    this.chamadas.delete(chave)\n    if (vivas.length', '    if (vivas.length']], 'módulo: tabela cheia'],
  ['tabela sem teto', [[L, 'while (this.chamadas.size > this.tetoDeChaves)', 'while (false)']], 'módulo: tabela cheia'],
  ['IPv6 pelo endereço inteiro', [[L, 'grupos.slice(0, 4)', 'grupos.slice(0, 8)']], 'endereço: IPv6'],
  ['::ffff: não vira IPv4', [[L, 'return m ? m[1] : v', 'return v']], 'endereço: IPv6'],
  ['X-Real-IP de qualquer origem', [[L, 'if (daRedeInterna(daConexao)) {', 'if (true) {']], 'endereço: X-Real-IP'],
  ['primeiro do XFF', [[L, 'cadeia.at(-1)', 'cadeia[0]']], 'endereço: X-Real-IP'],
  ['login sem limite por e-mail', [[A, 'const porEmail = LOGIN_POR_EMAIL.reservar(loginEmail)', 'const porEmail = { ok: true as const, devolver() {} }']], 'login: 30 falhas'],
  ['acerto não zera o e-mail', [[A, '    LOGIN_POR_EMAIL.zerar(loginEmail)\n', '']], 'login: o acerto zera'],
  ['acerto conta no endereço', [[A, '    porEndereco.devolver()\n    LOGIN_POR_EMAIL.zerar', '    LOGIN_POR_EMAIL.zerar']], 'login: acertos não contam'],
  ['recusa pelo e-mail gasta o endereço', [[A, '      porEndereco.devolver()\n      return muitasTentativas(reply, porEmail.esperarS)', '      return muitasTentativas(reply, porEmail.esperarS)']], 'login: recusa pelo e-mail'],
  ['login sem limite por endereço', [[A, 'if (!porEndereco.ok) return muitasTentativas(reply, porEndereco.esperarS)', '']], 'login: 20 falhas'],
  ['register com credencial limitado', [[A, '    if (!comCredencial) {\n', '    if (true) {\n']], 'register'],
  ['register sem limite', [[A, "      const reserva = REGISTRO_POR_ENDERECO.reservar(enderecoDaChamada(request))\n      if (!reserva.ok) return muitasTentativas(reply, reserva.esperarS)\n", '']], 'register'],
  ['refresh sem limite', [[A, "    const reserva = REFRESH_POR_ENDERECO.reservar(enderecoDaChamada(request))\n    if (!reserva.ok) return muitasTentativas(reply, reserva.esperarS)\n", '']], 'refresh'],
  ['runtime sem limite', [[R, '      if (limite) {', '      if (false) {']], 'runtime'],
  ['inbound limitado', [[L, "  'portal-suporte POST /tickets/acompanhar': new", "  'portal-suporte POST /whatsapp/inbound': new LimiteDeChamadas({ maximo: 30, janelaMs: MINUTO }),\n  'portal-suporte POST /tickets/acompanhar': new"]], 'runtime'],
  ['rota aberta sem decisão', [[L, "  'portal-crm POST /webhook/site-contato': 'webhook de saída da Netlify Forms (servidor); token secreto e envio idempotente pelo id',\n", '']], 'tabela'],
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
