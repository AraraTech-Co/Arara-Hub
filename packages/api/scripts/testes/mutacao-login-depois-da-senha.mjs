// Mutação de login-depois-da-senha-real.test.mjs. Rode numa CÓPIA (altera e restaura os arquivos),
// com o mesmo DATABASE_URL do teste.
//   node scripts/testes/mutacao-login-depois-da-senha.mjs   (de packages/api)
// Cada mutante é uma lista de trocas [arquivo, de, para]; `de` tem de aparecer exatamente uma vez.
// Sem mutante, de propósito:
// - `defs.length === 0` no auxiliar: sem model, o DELETE com lista vazia não casa linha nenhuma;
//   a linha só poupa uma instrução.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const CR = 'src/lib/crypto.ts', AU = 'src/lib/auth.ts', RT = 'src/modules/auth/routes.ts', US = 'src/modules/users/routes.ts';
const CP = 'src/lib/change-password.ts', HC = 'src/lib/build-handler-ctx.ts', RS = 'src/lib/recuperacao-senha.ts';
const SP = 'src/lib/sessoes-do-portal.ts', GS = 'src/apps/portal-suporte/routes.generated.ts';
function roda() {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-isolation=none', '--test-timeout=300000', '--test-reporter=tap', 'scripts/testes/login-depois-da-senha-real.test.mjs'], { encoding: 'utf8', timeout: 1_800_000, killSignal: 'SIGKILL' });
  const n = (k) => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1]);
  return { pass: n('pass'), fail: n('fail'), skip: n('skipped'), canc: n('cancelled'), nome: (r.stdout.match(/^\s*not ok \d+ - (.+)$/m) || [])[1] };
}
const aplica = (s, de, para) => (s.split(de).length === 2 ? s.replace(de, () => para) : null);
const SELO_USER = 'sv: seloDaSenha(user.passwordHash) })';
const M = [
  ['JWT assinado sem o selo', [[CR, 'new SignJWT({ email: payload.email, sv: payload.sv })', 'new SignJWT({ email: payload.email })']]],
  ['assinar sem selo não lança', [[CR, "  if (typeof payload.sv !== 'string' || !payload.sv) throw new Error('signAccessToken: selo da senha ausente')\n", '']]],
  ['resolveActor sem conferir o selo', [[AU, '      if (!jwtValeParaASenha(payload, user.passwordHash)) return null\n', '']]],
  ['sem o corte (claim ausente sempre vale)', [[CR, '  return typeof payload.iat === \'number\' && payload.iat < SEM_SELO_ATE', '  return true']]],
  ['claim ausente recusada', [[CR, '  return typeof payload.iat === \'number\' && payload.iat < SEM_SELO_ATE', '  return false']]],
  ['selo comparado sem conferir o tamanho', [[CR, 'return a.length === b.length && timingSafeEqual(a, b)', 'return timingSafeEqual(a, b)']]],
  ['selo conferido só pelo começo', [[CR, 'return a.length === b.length && timingSafeEqual(a, b)', 'return b.subarray(0, a.length).equals(a)']]],
  ['cadastro com selo errado', [[RT, '    })\n\n    const token = await signAccessToken({ sub: user.id, email: user.email, ' + SELO_USER, '    })\n\n    const token = await signAccessToken({ sub: user.id, email: user.email, sv: seloDaSenha(\'\') })']]],
  ['login com selo errado', [[RT, 'sob a trava).\n    const token = await signAccessToken({ sub: user.id, email: user.email, ' + SELO_USER, 'sob a trava).\n    const token = await signAccessToken({ sub: user.id, email: user.email, sv: seloDaSenha(\'\') })']]],
  ['renovação sem ler o hash sob a trava', [[CR, 'status::text AS status, password_hash FROM users WHERE id = ${dono.userId} FOR UPDATE', 'status::text AS status FROM users WHERE id = ${dono.userId} FOR UPDATE']]],
  ['troca própria devolve selo do hash antigo', [[CP, 'sv: seloDaSenha(passwordHash) })', 'sv: seloDaSenha(user.passwordHash) })']]],
  ['/v1/users isSelf devolve selo do hash antigo', [[US, 'sv: seloDaSenha(passwordHash) })', 'sv: seloDaSenha(user.passwordHash) })']]],
  ['160 não repassa o token', [[GS, 'saida.token = r.accessToken;', 'void 0;']]],
  ['setPassword sem encerrar as sessões', [[HC, 'gravarSenha(tx, user.id, passwordHash, { encerrarSessoesDoPortal: true })', 'gravarSenha(tx, user.id, passwordHash, {})']]],
  ['/v1/users sem encerrar as sessões', [[US, 'gravarSenha(tx, id, passwordHash, { encerrarSessoesDoPortal: true })', 'gravarSenha(tx, id, passwordHash, {})']]],
  ['recuperação sem encerrar as sessões', [[RS, '{ agora: new Date(agora()), encerrarSessoesDoPortal: true }', '{ agora: new Date(agora()) }']]],
  ['troca própria apaga as sessões', [[CP, 'gravarSenha(tx, userId, passwordHash, { manterHash,', 'gravarSenha(tx, userId, passwordHash, { encerrarSessoesDoPortal: true, manterHash,']]],
  ['auxiliar sem o filtro de app', [[SP, 'WHERE app_id = ${app.id} AND model_name', 'WHERE model_name']]],
  ['auxiliar sem o filtro de conta', [[SP, " AND data->>'user_id' = ${userId}`", '`']]],
  ['auxiliar só com um nome do model', [[SP, "const NOMES_DO_MODEL = ['Sessao', `${APP_DAS_SESSOES}-Sessao`]", 'const NOMES_DO_MODEL = [`${APP_DAS_SESSOES}-Sessao`]']]],
  ['auxiliar lança sem o app', [[SP, '  if (!app) return 0\n', '']]],
];

const base = roda();
if (base.fail !== 0 || base.skip !== 0 || base.canc !== 0 || !(base.pass >= 16)) throw new Error('base ruim: ' + JSON.stringify(base));
let mortos = 0;
const ruins = [];
for (const [nome, trocas] of M) {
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
  if (r.fail > 0 && r.pass > 0 && r.nome) { mortos += 1; console.log('morto |', nome, '|', r.nome); }
  else ruins.push('VIVO: ' + nome + ' ' + JSON.stringify(r));
}
const fim = roda();
console.log(`base ${base.pass} · mutantes ${M.length} · mortos ${mortos} · base no fim: ${fim.fail === 0 && fim.pass === base.pass ? 'verde' : 'RUIM'}`);
for (const x of ruins) console.log(x);
process.exit(ruins.length || fim.fail ? 1 : 0);
