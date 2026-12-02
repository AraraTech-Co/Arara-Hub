// Mutação de recuperacao-senha-real.test.mjs. Rode numa CÓPIA (altera e restaura os arquivos), com o
// mesmo DATABASE_URL do teste: outro banco reprova na base, antes de mutar.
import fs from 'node:fs';
import { spawn } from 'node:child_process';

const R = 'src/lib/recuperacao-senha.ts', G = 'src/lib/gravar-senha.ts', B = 'src/lib/build-handler-ctx.ts', U = 'src/modules/users/routes.ts', O = 'src/lib/change-password.ts', K = 'src/lib/app-secrets.ts';
const P = 'src/apps/portal-suporte/routes.generated.ts';
const S = [P, 'POST /auth/senha/solicitar'], D = [P, 'POST /auth/senha/redefinir'];
/** `parar`: encerra na primeira asserção reprovada com nome (um mutante já está morto ali). */
function roda(parar = true) {
  return new Promise((fim) => {
    const f = spawn(process.execPath, ['--import', 'tsx', '--test', '--test-isolation=none', '--test-timeout=60000', '--test-reporter=tap', 'scripts/testes/recuperacao-senha-real.test.mjs'], { stdio: ['ignore', 'pipe', 'ignore'] });
    let o = '';
    const prazo = setTimeout(() => f.kill('SIGKILL'), 900_000);
    // Um "not ok" e, antes do próximo teste, o código de erro da asserção.
    const morte = () => [...o.matchAll(/^not ok \d+ - (.+)$(?:\n(?!(?:not )?ok ).*)*?\n\s+code: 'ERR_ASSERTION'/gm)].map((m) => m[1]).find((x) => !/\.mjs$/.test(x));
    f.stdout.on('data', (d) => { o += d; if (parar && morte()) f.kill('SIGKILL'); });
    f.on('close', () => {
      clearTimeout(prazo);
      const n = (k) => Number((o.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1]);
      fim({ pass: n('pass'), fail: n('fail'), canc: n('cancelled'), skip: n('skipped'), morte: morte(), o: o.slice(-300) });
    });
  });
}
const base = await roda(false);
if (base.fail !== 0 || base.canc !== 0 || base.skip !== 0 || !(base.pass > 60)) throw new Error('base ruim: ' + JSON.stringify(base));
// Fora da lista, equivalentes: tirar a comparação de tamanho antes do timingSafeEqual (os dois têm
// 32 bytes; com tamanho diferente ele lança) e trocar timingSafeEqual por comparação comum (só o
// tempo muda); tirar `app_id` do consumo (a reserva, na mesma linha, já o conferiu).
// Também: tirar `typeof ctx.users.pedirCodigo !== "function"` da 171. A chamada logo abaixo está num
// try cuja falha devolve a mesma resposta genérica, sem gravar nada antes.
const ABRE = 'await prisma.$transaction(async (tx) => {';
const M = [
  // núcleo: conta
  [R, "conta && conta.status === 'active' ? conta.id : null", 'conta ? conta.id : null'],
  [R, 'email.trim().toLowerCase()', 'email.trim()'], [R, 'email.trim().toLowerCase()', 'email.toLowerCase()'],
  [R, 'const canonico = canonicalEmail(digitado)', 'const canonico = digitado'],
  [R, '? await prisma.user.findUnique({ where: { email: digitado } })', '? null'],
  [R, 'if (/[\\p{Cc}\\p{Cs}]/u.test(digitado)) return null', ''], [R, '[\\p{Cc}\\p{Cs}]', '\\p{Cs}'], [R, '[\\p{Cc}\\p{Cs}]', '\\p{Cc}'], [R, '[\\p{Cc}\\p{Cs}]', '[\\p{Cc}\\p{Cs}1]'],
  // núcleo: pedido
  [R, 'VALIDADE_MS = 10 * 60 * 1000', 'VALIDADE_MS = 11 * 60 * 1000'], [R, 'PEDIDOS_POR_HORA = 3', 'PEDIDOS_POR_HORA = 4'], [R, 'PEDIDOS_POR_HORA = 3', 'PEDIDOS_POR_HORA = 2'],
  [R, 'TENTATIVAS_POR_CODIGO = 5', 'TENTATIVAS_POR_CODIGO = 6'], [R, 'TENTATIVAS_POR_CODIGO = 5', 'TENTATIVAS_POR_CODIGO = 4'],
  [R, 'TENTATIVAS_POR_DIA = 15', 'TENTATIVAS_POR_DIA = 16'], [R, 'TENTATIVAS_POR_DIA = 15', 'TENTATIVAS_POR_DIA = 14'],
  [R, 'HORA_MS = 60 * 60 * 1000', 'HORA_MS = 59 * 60 * 1000'], [R, 'DIA_MS = 24 * HORA_MS', 'DIA_MS = 23 * HORA_MS'], [R, 'DIA_MS = 24 * HORA_MS', 'DIA_MS = 25 * HORA_MS'],
  [R, "randomBytes(16).toString('hex')", "'fixo'"], [R, 'String(randomInt(100_000, 1_000_000))', "'123456'"], [R, 'randomInt(100_000, 1_000_000)', 'randomInt(10_000, 100_000)'],
  [R, "JSON.stringify([userId, pedido, codigo])", 'JSON.stringify([pedido, codigo])'], [R, "JSON.stringify([userId, pedido, codigo])", 'JSON.stringify([userId, codigo])'], [R, "JSON.stringify([userId, pedido, codigo])", 'JSON.stringify([userId, pedido])'],
  [R, "'arara/senha-codigo/v1'", "'arara/outro/v1'"], [R, "hmacDoCodigo(userId, pedido, codigo).toString('hex')\n  const gravadas", "codigo\n  const gravadas"],
  [R, "'x', ${t + VALIDADE_MS}::float8, 'e', 0, 'u', false,\n", "'x', ${t + VALIDADE_MS}::float8, 'u', false,\n"], [R, "'x', ${t + VALIDADE_MS}::float8, 'e', 0, 'u', false,\n", "'x', ${t + VALIDADE_MS}::float8, 'e', 0,\n"],
  [R, "'x', ${t + VALIDADE_MS}::float8, 'e', 0, 'u', false,\n", "'x', ${t + VALIDADE_MS}::float8, 'e', 0, 'u', false, 'h', '[]'::jsonb,\n"],
  [R, "|| jsonb_build_array(${t}::float8))\n     WHERE m.app_id", ")\n     WHERE m.app_id"],
  [R, "WHERE m.app_id = ${app.id} AND m.model_name = ${MODEL_RECUPERACAO}\n       AND (SELECT", "WHERE m.model_name = ${MODEL_RECUPERACAO}\n       AND (SELECT"],
  [R, "WHERE m.app_id = ${app.id} AND m.model_name = ${MODEL_RECUPERACAO}\n       AND (SELECT", "WHERE m.app_id = ${app.id}\n       AND (SELECT"],
  [R, "v::text::float8 > ${t - HORA_MS}::float8) < ${PEDIDOS_POR_HORA}", "v::text::float8 >= ${t - HORA_MS}::float8) < ${PEDIDOS_POR_HORA}"],
  [R, "v::text::float8 > ${t - HORA_MS}::float8) < ${PEDIDOS_POR_HORA}", "true) < ${PEDIDOS_POR_HORA}"],
  [R, "gravadas.length === 1 ? { userId, codigo } : null", '({ userId, codigo })'],
  [R, "now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC')\n    ON", "now() AT TIME ZONE 'UTC' - interval '3 hours', now() AT TIME ZONE 'UTC')\n    ON"],
  // núcleo: reserva
  [R, "    senha.length < SENHA_MIN ||\n", ''], [R, "    typeof senha !== 'string' ||\n", ''], [R, "Buffer.byteLength(senha, 'utf8') > SENHA_MAX_BYTES", 'senha.length > SENHA_MAX_BYTES'],
  [R, "!/^[0-9]{6}$/.test(codigo)", 'false'], [R, "typeof codigo !== 'string' || !", "!"],
  [R, "       AND m.data->>'u' = 'false'\n       AND (m.data->>'x')", "       AND (m.data->>'x')"],
  [R, "       AND (m.data->>'x')::float8 > ${t}::float8\n", ''], [R, "(m.data->>'x')::float8 > ${t}::float8", "(m.data->>'x')::float8 >= ${t}::float8"],
  [R, "       AND (m.data->>'e')::int < ${TENTATIVAS_POR_CODIGO}\n", ''], [R, "(m.data->>'e')::int < ${TENTATIVAS_POR_CODIGO}", "(m.data->>'e')::int <= ${TENTATIVAS_POR_CODIGO}"],
  [R, "v::text::float8 > ${t - DIA_MS}::float8) < ${TENTATIVAS_POR_DIA}", "true) < ${TENTATIVAS_POR_DIA}"], [R, "v::text::float8 > ${t - DIA_MS}::float8) < ${TENTATIVAS_POR_DIA}", "v::text::float8 >= ${t - DIA_MS}::float8) < ${TENTATIVAS_POR_DIA}"],
  [R, "v::text::float8 > ${t - DIA_MS}::float8) < ${TENTATIVAS_POR_DIA}", "false) < ${TENTATIVAS_POR_DIA}"],
  [R, "'e', (m.data->>'e')::int + 1,", "'e', (m.data->>'e')::int,"], [R, "|| jsonb_build_array(${t}::float8))\n     WHERE m.id", ")\n     WHERE m.id"],
  [R, "m.id = ${id} AND m.app_id = ${app.id} AND m.model_name = ${MODEL_RECUPERACAO}", "m.id = ${id} AND m.model_name = ${MODEL_RECUPERACAO}"],
  [R, "m.id = ${id} AND m.app_id = ${app.id} AND m.model_name = ${MODEL_RECUPERACAO}", "m.id = ${id} AND m.app_id = ${app.id}"],
  [R, "if (reservadas.length !== 1) return { ok: false, motivo: 'codigo' }", "if (reservadas.length !== 1) return { ok: true }"],
  [R, "!timingSafeEqual(esperado, recebido)", 'false'],
  // núcleo: transação
  [R, "contas.length !== 1 || contas[0].status !== 'active'", 'contas.length !== 1'], [R, "contas.length !== 1 || contas[0].status", "contas[0].status"],
  [R, "SELECT status::text AS status FROM users WHERE id = ${userId} FOR UPDATE", "SELECT status::text AS status FROM users WHERE id = ${userId}"],
  [R, "if (consumidas !== 1) throw new Recusada()", ''], [R, "data->>'u' = 'false' AND data->>'n' = ${pedido}", "data->>'u' = 'false'"], [R, "data->>'u' = 'false' AND data->>'n' = ${pedido}", "data->>'n' = ${pedido}"],
  [R, `'{"u": true, "h": []}'`, `'{"u": true}'`], [R, `'{"u": true, "h": []}'`, `'{"h": []}'`, [G, `'{"u": true}'`, `'{}'`]],
  [R, '      await gravarSenha(tx, userId, passwordHash, { agora: new Date(agora()) })\n', ''], [R, 'await gravarSenha(tx, userId, passwordHash,', 'await gravarSenha(prisma as never, userId, passwordHash,'],
  // o encerramento da renovação de login vive em gravar-senha.ts (G); a recuperação o recebe por lá
  [G, 'where: { userId, revokedAt: null,', 'where: { revokedAt: null,'], [G, 'data: { revokedAt: opcoes.agora ?? new Date() }', 'data: {}'],
  [R, "name: { in: ['Sessao', `${app.slug}-Sessao`] }", "name: { in: [`${app.slug}-Sessao`] }"], [R, "name: { in: ['Sessao', `${app.slug}-Sessao`] }", "name: { in: ['Sessao'] }"],
  [R, "where: { appId: app.id, name:", 'where: { name:'], [R, "if (defs.length === 0) throw new Error('redefinirComCodigo: model de sessão não encontrado')", ''],
  [R, 'const nomes = defs.map((d) => d.name)', 'const nomes = defs.slice(0, 1).map((d) => d.name)'],
  [R, "WHERE app_id = ${app.id} AND model_name = ANY(${nomes})", "WHERE model_name = ANY(${nomes})"], [R, "AND model_name = ANY(${nomes}) AND", 'AND'], [R, " AND data->>'user_id' = ${userId}`", '`'],
  [R, 'await tx.$executeRaw`\n        DELETE FROM model_records\n         WHERE app_id = ${app.id} AND model_name = ANY(${nomes}) AND', "await tx.$executeRaw`\n        UPDATE model_records SET data = data || '{\"revogada\": true}'::jsonb\n         WHERE app_id = ${app.id} AND model_name = ANY(${nomes}) AND"],
  [R, '    }, TX_SENHA)', '    })'], [R, "if (e instanceof Recusada) return", 'if (true) return'], [R, "if (e instanceof Recusada) return", 'if (false) return'],
  [R, ABRE, ABRE + ' await hashPassword(senha);'],
  // gravação única
  [G, ' FOR UPDATE`', '`'], [G, "if (travadas.length !== 1) throw new Error('gravarSenha: conta não encontrada')", ''], [G, "if (count !== 1) throw new Error('gravarSenha: a conta não foi gravada')", ''],
  [G, `'{"u": true}'`, `'{}'`], [G, 'where: { id: userId }, data', 'where: {}, data'], [G, '${idDaRecuperacao(userId)} AND', 'id AND'], [G, 'maxWait: 5_000, timeout: 10_000', 'maxWait: 5_000, timeout: 60_000'],
  [G, '`nucleo_senha_${userId}`', "'nucleo_senha_x'"],
  [U, '(tx) => gravarSenha(tx, id, passwordHash)', '(tx) => tx.user.update({ where: { id }, data: { passwordHash } })'], [O, '(tx) => gravarSenha(tx, userId, passwordHash, { manterHash, agora: new Date(t) })', '(tx) => tx.user.update({ where: { id: userId }, data: { passwordHash } }).then(() => ({ refreshEncerrados: 0 }))'],
  [B, '(tx) => gravarSenha(tx, user.id, passwordHash)', '(tx) => tx.user.update({ where: { id: user.id }, data: { passwordHash } })'],
  [B, "if (input.app.slug !== 'portal-suporte') throw", "if (false) throw"], [B, "if (input.app.slug !== 'portal-suporte') throw", "if (true) throw"],
  [K, 'Buffer.alloc(0), rotulo, KEY_BYTES', "Buffer.alloc(0), 'fixo', KEY_BYTES"], [K, "hkdfSync('sha256', getMasterKey(), Buffer.alloc(0), rotulo, KEY_BYTES)", 'getMasterKey()'],
  // handlers
  [D, 'email: email, codigo: codigo, senha: senha }', 'email: "u1@x.test", codigo: codigo, senha: senha }'], [D, '.trim().toLowerCase()', ''], [D, '.replace(/\\D/g, "")', ''],
  [D, 'codigo.length !== 6', 'false'], [D, 'if (senha.length < 8) {', 'if (false) {'], [D, 'r && r.ok === true', 'r && r.ok'], [D, 'r && r.ok === true', 'true'], [D, 'if (r && r.motivo === "senha") {', 'if (false) {'],
  [D, '} catch (e) {\n    return ctx.reply.status(502)', '} catch (e) {\n    return ctx.reply.status(503)'], [D, 'error: "Não foi possível confirmar a troca.', 'error: String(e.message) + "Não foi possível confirmar a troca.'],
  [D, '!ctx.users || typeof ctx.users.redefinirComCodigo !== "function"', 'false'],
  [S, 'perfis.length === 1 ?', 'perfis.length >= 1 ?'], [S, 'limit: 2 }', 'limit: 1 }'], [S, '{ id: pedido.userId, limit: 2 }', '{ email: email, limit: 2 }'], [S, '{ id: pedido.userId, limit: 2 }', '{ limit: 2 }'],
  [S, 'fone.length < 10', 'false'], [S, '} catch (e) {\n    return ctx.reply.send(generica);', '} catch (e) {\n    return ctx.reply.status(500).send({});'],
  [S, '!email || !P ||', '!email ||'], [S, '.split(codigo).join("******")', ''],
  [S, '"psr_" + ctx.randomUUID()', '"psr_" + Date.now()'], [S, 'senha: " + codigo', 'senha: " + "111111"'],
  [S, '_semCodigo(_corpo && (_corpo.message || _corpo.error))', 'String(_corpo && (_corpo.message || _corpo.error))'], [S, '_semCodigo((e && e.message) || e)', 'String((e && e.message) || e)'],
];
const soConferir = process.argv.includes('--conferir');
let mortos = 0;
// O quarto item é a segunda metade de um mutante duplo: `u` é gravado no consumo e em gravarSenha.
const [parte, partes] = ((process.argv.find((x) => x.startsWith('--parte=')) || '--parte=1/1').slice(8)).split('/').map(Number);
let rodados = 0;
const so = Number((process.argv.find((x) => x.startsWith('--so=')) || '').slice(5)) || 0;
for (const [k, [alvo, de, para, par]] of M.entries()) {
  if (so && k + 1 !== so) continue;
  if (k % partes !== parte - 1) continue;
  rodados++;
  const [arq, rota] = Array.isArray(alvo) ? alvo : [alvo];
  const orig = fs.readFileSync(arq, 'utf8');
  let novo;
  if (rota) {
    const L = orig.split('\n');
    const i = L.findIndex((l) => l.includes(`auth ${rota} (`));
    const j = L.findIndex((l, k) => k > i && l.startsWith('    handler: compileController("'));
    const a = L[j].indexOf('"'), b = L[j].lastIndexOf('"') + 1;
    const cod = JSON.parse(L[j].slice(a, b));
    if (i < 0 || cod.split(de).length !== 2) { if (!soConferir) throw new Error(`âncora ${cod.split(de).length - 1}x: ${rota} ${de}`); console.log('ÂNCORA', cod.split(de).length - 1, rota, de); continue; }
    L[j] = L[j].slice(0, a) + JSON.stringify(cod.replace(de, () => para)) + L[j].slice(b);
    novo = L.join('\n');
  } else {
    if (orig.split(de).length !== 2) { if (!soConferir) throw new Error(`âncora ${orig.split(de).length - 1}x: ${arq} ${de}`); console.log('ÂNCORA', orig.split(de).length - 1, arq, de); continue; }
    novo = orig.replace(de, () => para);
  }
  if (novo === orig) throw new Error('não mudou: ' + de);
  if (soConferir) { mortos++; continue; }
  let r;
  const orig2 = par && fs.readFileSync(par[0], 'utf8');
  if (par && (par[0] === arq || orig2.split(par[1]).length !== 2)) throw new Error('par não aplica: ' + par[1]);
  try { fs.writeFileSync(arq, novo); if (par) fs.writeFileSync(par[0], orig2.replace(par[1], () => par[2])); r = await roda(); } finally { fs.writeFileSync(arq, orig); if (par) fs.writeFileSync(par[0], orig2); }
  if (fs.readFileSync(arq, 'utf8') !== orig) throw new Error('não restaurou ' + arq);
  const morto = !!r.morte;
  if (morto) mortos++;
  console.log(morto ? 'morto' : 'VIVO ', '|', (rota || arq).slice(-24), '|', de.slice(0, 50).replace(/\n/g, '⏎'), '=>', para.slice(0, 50).replace(/\n/g, '⏎'), '|', r.morte || JSON.stringify(r));
}
if (soConferir) { console.log(`âncoras conferidas: ${mortos} de ${M.length}; nenhum mutante rodou`); process.exit(mortos === M.length ? 0 : 1); }
const fim = await roda(false);
console.log(`base ${base.pass} · mutantes ${rodados} de ${M.length} · mortos ${mortos} · base no fim: ${fim.fail === 0 && fim.canc === 0 && fim.pass === base.pass ? 'verde' : 'RUIM'}`);
process.exit(mortos === rodados && fim.fail === 0 && fim.canc === 0 && fim.pass === base.pass ? 0 : 1);
