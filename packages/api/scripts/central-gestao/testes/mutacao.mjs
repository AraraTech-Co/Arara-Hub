// Mutação no literal GERADO: cada mutante troca um trecho do código decodificado
// (em todas as rotas que o contêm), recodifica com JSON.stringify, grava uma cópia
// em $TMPDIR e roda a suíte com CG_GEN apontando para ela. O mutante tem de morrer
// numa asserção com nome. O arquivo real nunca é tocado.
//   node scripts/central-gestao/testes/mutacao.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { GEN } from './_carregar.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const ORIGINAL = fs.readFileSync(GEN, 'utf8');

// Equivalentes, provados pela lógica e por isso fora da lista:
// - GET /cartoes `if ((c.arquivado === true) !== arquivados) continue;`: a leitura já filtra por
//   igualdade EXATA (`{ arquivado: <bool> }`), então a condição é sempre falsa.
// - `_membrosDaPlataforma`: `typeof ctx.users.membrosDoApp !== 'function'` só difere de `!ctx.users`
//   quando `users` existe sem a função, o que a plataforma não entrega. Fica como defesa.
//   Ficam como defesa caso a leitura mude.
// - GET /resumo: a leitura `{ arquivado: false }` e o `if (c.arquivado === true) continue;`
//   são o mesmo recorte duas vezes; tirar um só não muda nenhuma contagem (o outro garante).
//   A leitura filtrada fica pelo custo; a checagem em memória, como defesa.
// - GET /resumo, Kanban com leitura incompleta: não calcular `valores` e o `ind()` só publicar valor com
//   estado "ok" são a mesma garantia duas vezes; tirar uma só não publica número (a outra segura).
//   O `ok &&` do `ind()` é equivalente hoje: todo indicador que não está "ok" chega sem valor numérico
//   (corpo da fonte ausente, `mv`/`valores` nulos, ou indicador montado sem valor). Fica como defesa.
const MUTANTES = [
  ['guarda: aceita chave sem pessoa', "if (!u || typeof u.id !== 'string' || !u.id) {", 'if (false) {'],
  ['guarda: ignora Profile inativo', "if (p.active !== true || String(p.id) !== u.id) {\n    return { resposta: _erro(ctx, 403", "if (String(p.id) !== u.id) {\n    return { resposta: _erro(ctx, 403"],
  ['membership: sem Profile volta a barrar', "  if (!p) {\n    return {\n      pessoa: {", "  if (!p) {\n    return { resposta: _erro(ctx, 403, 'sem_acesso', 'Você não tem acesso à Central de Gestão.') };\n    return {\n      pessoa: {"],
  ['membership: sem Profile vira admin', "role: 'leitor',\n      },\n    };\n  }\n  if (p.active", "role: 'admin',\n      },\n    };\n  }\n  if (p.active"],
  ['membership: nome sem checar tipo', "name: typeof u.email === 'string' ? u.email : '',", 'name: String(u.email),'],
  ['membership: nome sempre vazio', "name: typeof u.email === 'string' ? u.email : '',", "name: '',"],
  ['membership: sem Profile cria Profile', "  if (!p) {\n    return {\n      pessoa: {", "  if (!p) {\n    await Profile.create({ id: u.id, name: '', role: 'membro', active: true });\n    return {\n      pessoa: {"],
  ['membership: sem Profile altera Profile', "  if (!p) {\n    return {\n      pessoa: {", "  if (!p) {\n    await Profile.update(u.id, { id: u.id, active: true });\n    return {\n      pessoa: {"],
  ['guarda: aceita "true" texto', 'p.active !== true ||', '!p.active ||'],
  ['guarda: não confere o id do Profile', " || String(p.id) !== u.id) {\n    return { resposta: _erro(ctx, 403", ") {\n    return { resposta: _erro(ctx, 403"],
  ['guarda: falha de leitura vira 403', "return { resposta: _erro(ctx, 503, 'perfil_indisponivel'", "return { resposta: _erro(ctx, 403, 'perfil_indisponivel'"],
  ['guarda: 401 vira 403', "_erro(ctx, 401, 'sem_sessao'", "_erro(ctx, 403, 'sem_sessao'"],
  ['conflito: ignora versao', 'if (cur.versao !== b.versao) {', 'if (false) {'],
  ['arquivado: deixa editar', 'if (cur.arquivado === true) {\n    return _erro(ctx, 409', 'if (false) {\n    return _erro(ctx, 409'],
  ['idempotência: não procura a chave', 'if (existentes.length > 0) {', 'if (false) {'],
  ['título: aceita vazio', "if (titulo.valor == null || titulo.valor.length < 1) {", 'if (false) {'],
  ['título: aceita controle', "} else if (/[\\u0000-\\u001F\\u007F]/.test(s)) {", '} else if (false) {'],
  ['texto: aceita não-string', "if (typeof v !== 'string') return { erro: campo + ' deve ser texto.' };", ''],
  ['texto: não aplica teto', 'if (s.length > max) return', 'if (false) return'],
  ['multilinha: não limpa controle', "s = s.replace(/[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]/g, '');", ''],
  ['url: aceita protocolo qualquer', "if (u.protocol !== 'https:' || !u.hostname)", 'if (!u.hostname)'],
  ['url: aceita usuário/senha', 'if (u.username || u.password) return', 'if (false) return'],
  ['idempotência: devolve cartão alheio', 'if (existentes[0].criado_por !== g.pessoa.id) {', 'if (false) {'],
  ['resumo: período inclui o fim', 'return dia >= per.inicio && dia < per.fim;', 'return dia >= per.inicio && dia <= per.fim;'],
  ['resumo: período em UTC', 'var dia = _dataSP(dt);', 'var dia = dt.toISOString().slice(0, 10);'],
  ['resumo: dezembro não vira o ano', "(m === 12 ? ano + 1 + '-01' :", "(m === 12 ? ano + '-13' :"],
  ['resumo: aceita mês 13', 'mm < 1 || mm > 12', 'mm < 1'],
  ['resumo: falha vira zero', "    estado = 'erro';\n    motivo = 'falha_leitura';\n    valores = null;\n  }\n  var indicadores", "    valores = { 'kanban.para_decidir': 0, 'kanban.em_andamento': 0, 'kanban.aguardando': 0, 'kanban.concluidos_periodo': 0, 'kanban.vencidos': 0 };\n  }\n  var indicadores"],
  ['resumo: snapshot no período', 'snapshot_at: !per && ok ? agora : null,', 'snapshot_at: agora,'],
  // ── onda 1 · M1: pessoas da Central pela membership ──
  ['M1: lista ignora a plataforma', 'var plat = await _membrosDaPlataforma(ctx);\n  for (var j', 'var plat = [];\n  for (var j'],
  ['M1: lista inclui Profile inativo', 'if (p.active === true) lista.push(', 'lista.push('],
  ['M1: lista repete quem tem Profile', "if (!m || typeof m.id !== 'string' || temProfile[m.id]) continue;", "if (!m || typeof m.id !== 'string') continue;"],
  ['M1: lista sem ordem', "lista.sort(function (a, b) { return a.name.localeCompare(b.name, 'pt-BR'); });", ''],
  ['M1: lista falha vira vazia', "    return _erro(ctx, 503, 'falha_leitura', 'Não foi possível carregar as pessoas da Central agora.');", '    return ctx.reply.status(200).send([]);'],
  ['M1: responsável Profile inativo cai na plataforma', 'if (p) {\n    if (p.active !== true', 'if (p && p.active === true) {\n    if (p.active !== true'],
  ['M1: responsável Profile ativo consulta a plataforma', '    return { valor: v };\n  }\n  var plat;', '  }\n  var plat;'],
  ['M1: responsável não aceita membro da plataforma', 'if (plat[i] && plat[i].id === v) return { valor: v };', ''],
  ['M1: responsável falha vira recusa', 'return { falha: true };', 'plat = [];'],
  ['M1: cartão ignora a falha', "  if (resp.falha) return _erro(ctx, 503, 'falha_leitura'", "  if (false) return _erro(ctx, 503, 'falha_leitura'"],
  ['M1: edição ignora a falha', "  if (t.falha) return _erro(ctx, 503, 'falha_leitura'", "  if (false) return _erro(ctx, 503, 'falha_leitura'"],
  // ── onda 1 · M8: marketing pelo mês de referência ──
  ['M8: conta pela criação', "if (typeof reg.data_referencia === 'string' && /^\\d{4}-\\d{2}-\\d{2}$/.test(reg.data_referencia)) {", 'if (false) {'],
  ['M8: aceita referência fora do formato', " && /^\\d{4}-\\d{2}-\\d{2}$/.test(reg.data_referencia)) {", ') {'],
  ['M8: período inclui o fim', 'diaR < per.fim', 'diaR <= per.fim'],
  ['M8: sem referência não conta', 'if (!isNaN(dc.getTime())) diaR = _dataSP(dc);', ''],
  ['M8: criação em UTC', 'if (!isNaN(dc.getTime())) diaR = _dataSP(dc);', 'if (!isNaN(dc.getTime())) diaR = dc.toISOString().slice(0, 10);'],
  // ── onda 2 · M7: papéis ──
  ['M7: sem Profile vira editor', "        role: 'leitor',\n      },", "        role: 'editor',\n      },"],
  ['M7: membro vira leitor', "if (r === 'editor' || r === 'membro') return 'editor';", "if (r === 'editor') return 'editor';"],
  ['M7: papel desconhecido vira editor', "  return 'leitor';\n}\n\n// Recusa quem não pode gravar.", "  return 'editor';\n}\n\n// Recusa quem não pode gravar."],
  ['M7: admin gravado vira editor', "  if (r === 'admin') return 'admin';\n", ''],
  ['M7: leitor grava', "if (g.pessoa.role === 'editor' || g.pessoa.role === 'admin') return null;", 'return null;'],
  ['M7: editor administra', "  if (g.pessoa.role === 'admin') return null;\n  return _erro(ctx, 403, 'sem_permissao', 'Só quem", "  if (g.pessoa.role !== 'leitor') return null;\n  return _erro(ctx, 403, 'sem_permissao', 'Só quem"],
  ['M7: escrita sem conferir papel', '  var semPapel = _exigeEditor(ctx, g);\n  if (semPapel) return semPapel;\n', ''],
  ['M7: papel_atual não confere', 'if (alvo.papel !== b.papel_atual) {', 'if (false) {'],
  ['M7: tira o último admin', "if (alvo.papel === 'admin' && admins <= 1) {", 'if (false) {'],
  ['M7: inativo conta como admin', "    if (p.active !== true) continue;\n    itens.push({ id: String(p.id), name: typeof p.name === 'string' ? p.name : '', papel", "    itens.push({ id: String(p.id), name: typeof p.name === 'string' ? p.name : '', papel"],
  ['M7: muda papel de quem não é da Central', "  if (!alvo) return _erro(ctx, 404, 'nao_encontrado', 'Pessoa não encontrada na Central.');", "  if (!alvo) alvo = { id: id, name: '', papel: b.papel_atual, tem_cadastro: false, historico: [] };"],
  ['M7: Profile novo inativo', 'active: true, historico_papel: [marca] }', 'active: false, historico_papel: [marca] }'],
  ['M7: sem histórico', '    hist.push(marca);\n', ''],
  ['M7: histórico sem teto', 'p.historico_papel.slice(-49)', 'p.historico_papel.slice(0)'],
  ['M7: mesmo papel grava', '  if (alvo.papel === b.papel) return ctx.reply.status(200).send({ pessoa: alvo });\n', ''],
  ['M7: leitura incompleta aceita', "  if (!lista.completo) return _erro(ctx, 503", "  if (false) return _erro(ctx, 503"],
  ['M7: lista falha vira vazia', "    return _erro(ctx, 503, 'falha_leitura', 'Não foi possível carregar os acessos agora.');", '    return ctx.reply.status(200).send({ itens: [] });'],
  ['M7: papel inválido aceito', "if (typeof b.papel !== 'string' || PAPEIS.indexOf(b.papel) < 0) {", "if (typeof b.papel !== 'string') {"],
  ['M7: membership sem Profile vira editor na lista', "papel: 'leitor', tem_cadastro: false", "papel: 'editor', tem_cadastro: false"],
  // ── onda 2 · M1: apoios ──
  ['apoios: aceita texto', "  if (!Array.isArray(v)) return { erro: 'Apoios devem ser uma lista.' };\n", ''],
  ['apoios: sem teto', '  if (v.length > APOIOS_MAX) return', '  if (false) return'],
  ['apoios: teto 11', 'var APOIOS_MAX = 10;', 'var APOIOS_MAX = 11;'],
  ['apoios: aceita id não texto', "    if (typeof id !== 'string' || id.length < 1 || id.length > 100) return { erro: 'Apoio inválido.' };\n", ''],
  ['apoios: aceita id vazio', 'id.length < 1 || id.length > 100', 'id.length > 100'],
  ['apoios: aceita repetido', "    if (vistos[id]) return { erro: 'Apoio repetido.' };\n", ''],
  ['apoios: responsável como apoio', "    if (responsavelId && id === responsavelId) return { erro: 'O responsável não entra como apoio.' };\n", ''],
  ['apoios: antigo também reconferido', '    if (antigos[id]) continue;\n', ''],
  ['apoios: aceita Profile inativo', "      if (p.active !== true || String(p.id) !== id) return { erro: 'Apoio não é membro ativo da Central.' };\n", ''],
  ['apoios: falha vira aceite', '        return { falha: true };\n      }\n    }\n    var achou', '        plat = [{ id: id }];\n      }\n    }\n    var achou'],
  ['apoios: fora da Central aceito', "    if (!achou) return { erro: 'Apoio não é membro ativo da Central.' };\n", ''],
  ['apoios: sem ordenar', '  return { valor: Object.keys(vistos).sort() };', '  return { valor: Object.keys(vistos) };'],
  ['apoios: null não limpa', '  if (v === null) return { valor: [] };\n', '  if (v === null) return { valor: undefined };\n'],
  ['apoios: fora da resposta', '    apoios_ids: _listaApoios(c),\n', ''],
  ['apoios: criar ignora 503', '  if (apoios.falha) return ', '  if (false) return '],
  ['apoios: criar ignora erro', "  if (apoios.erro) return _erro(ctx, 400, 'campo_invalido', apoios.erro, { campo: 'apoios_ids' });", '  if (false) return null;'],
  ['apoios: criar não grava', '    apoios_ids: apoios.valor || [],\n', ''],
  ['apoios: criar sem evento', '    apoios_ids: novo.apoios_ids,\n    prazo: novo.prazo,', '    prazo: novo.prazo,'],
  ['apoios: editar ignora 503', '  if (t.falha) return _erro(ctx, 503, \'falha_leitura\', \'Não foi possível conferir os apoios', '  if (false) return _erro(ctx, 503, \'falha_leitura\', \'Não foi possível conferir os apoios'],
  ['apoios: editar ignora erro', "  if (t.erro) return _erro(ctx, 400, 'campo_invalido', t.erro, { campo: 'apoios_ids' });", '  if (false) return null;'],
  ['apoios: novo responsável fica nos apoios', "  else if (respFinal && apoiosAtuais.indexOf(respFinal) >= 0) {", '  else if (false) {'],
  ['apoios: editar confere com o responsável antigo', "  var respFinal = novos.responsavel_id !== undefined ? novos.responsavel_id : cur.responsavel_id == null ? null : cur.responsavel_id;", '  var respFinal = cur.responsavel_id == null ? null : cur.responsavel_id;'],
  ['apoios: comparação por referência', "    var igual = k === 'apoios_ids' ? JSON.stringify(velho) === JSON.stringify(novos[k]) : velho === novos[k];", '    var igual = velho === novos[k];'],
  ['apoios: evento vira edição', "  else if (chaves.length === 1 && chaves[0] === 'apoios_ids') tipo = 'apoios';\n", ''],
  ['filtro: papel inválido aceito', "  if (papel !== 'dono' && papel !== 'apoio' && papel !== 'qualquer') {", '  if (false) {'],
  ['filtro: padrão qualquer', "var papel = q.papel === undefined || q.papel === '' ? 'dono' : q.papel;", "var papel = q.papel === undefined || q.papel === '' ? 'qualquer' : q.papel;"],
  ['filtro: apoio ignora', "      if (papel === 'apoio' && !apoio) continue;\n", ''],
  ['filtro: qualquer só dono', "      if (papel === 'qualquer' && !dono && !apoio) continue;", "      if (papel === 'qualquer' && !dono) continue;"],
  ['filtro: dono ignora', "      if (papel === 'dono' && !dono) continue;\n", ''],
  // ── onda 2 · M3: vínculos ──
  ["M3: limite", "if (v.length > VINCULOS_MAX) return", "if (false) return"],
  ["M3: limite 19", "var VINCULOS_MAX = 20;", "var VINCULOS_MAX = 19;"],
  ["M3: aceita não-lista", "if (!Array.isArray(v)) return { erro: 'Vínculos devem ser uma lista.' };", ""],
  ["M3: null não limpa", "  if (v === null) return { valor: [] };\n  if (!Array.isArray(v)) return { erro: 'Vínculos", "  if (v === null) return { valor: undefined };\n  if (!Array.isArray(v)) return { erro: 'Vínculos"],
  ["M3: item lista passa", "if (!x || typeof x !== 'object' || Array.isArray(x)) return", "if (!x || typeof x !== 'object') return"],
  ["M3: item texto passa", "if (!x || typeof x !== 'object' || Array.isArray(x)) return", "if (!x || Array.isArray(x)) return"],
  ["M3: tipo livre", "if (TIPOS_VINCULO.indexOf(x.tipo) < 0) return", "if (false) return"],
  ["M3: código sem limite", "'código', LIMITE.vinculo_codigo, false", "'código', 9999, false"],
  ["M3: código 59", "vinculo_codigo: 60", "vinculo_codigo: 59"],
  ["M3: erro do código ignorado", "if (cod.erro) return", "if (false) return"],
  ["M3: erro do link ignorado", "if (u.erro) return { erro: nome", "if (false) return { erro: nome"],
  ["M3: dev sem código", "if (x.tipo === 'dev' && cod.valor == null) return", "if (false) return"],
  ["M3: sem link", "if (x.tipo !== 'dev' && !docDaCentral && u.valor == null) return", "if (false) return"],
  ["M3: dev exige link", "if (x.tipo !== 'dev' && !docDaCentral && u.valor == null) return", "if (!docDaCentral && u.valor == null) return"],
  ["M3: principal qualquer", "if (x.principal !== undefined && typeof x.principal !== 'boolean') return", "if (false) return"],
  ["M3: repete", "if (vistos[marca]) return", "if (false) return"],
  ["M3: repetido diferencia maiúscula", "cod.valor.toLowerCase()", "cod.valor"],
  ["M3: repetido ignora tipo", "var marca = x.tipo + (", "var marca = ("],
  ["M3: repetido sem código não olha o link", "' link ' + u.valor", "' link '"],
  ["M3: dois principais", "if (x.principal && temPrincipal) return", "if (false) return"],
  ["M3: sem principal", "if (out.length && !temPrincipal) out[0].principal = true;", ""],
  ["M3: troca o principal escolhido", "if (out.length && !temPrincipal)", "if (out.length)"],
  ["M3: aceita id do corpo", "typeof x.id === 'string' && livres['id:' + x.id] ? x.id", "typeof x.id === 'string' ? x.id"],
  ["M3: id sempre novo", "typeof x.id === 'string' && livres['id:' + x.id] ? x.id : ctx.randomUUID()", "ctx.randomUUID()"],
  ["M3: id repetido", "    livres['id:' + id] = false;\n", ""],
  ["M3: leitura: tipo estranho", "|| TIPOS_VINCULO.indexOf(v.tipo) < 0) continue;", ") continue;"],
  ["M3: leitura: link perigoso", "typeof v.url === 'string' && v.url.indexOf('https://') === 0 ?", "typeof v.url === 'string' ?"],
  ["M3: leitura: código não texto", "typeof v.codigo === 'string' ? v.codigo : null", "v.codigo"],
  ["M3: leitura: principal não booleano", "principal: v.principal === true,", "principal: v.principal,"],
  ["M3: não público", "    vinculos: _vinculosPublicos(c.vinculos),\n", ""],
  ["M3: criar não recusa", "if (vinculos.erro) return", "if (false) return"],
  ["M3: criar não grava", "    vinculos: vinculos.valor || [],\n", ""],
  ["M3: evento de criação sem vínculos", "    vinculos: novo.vinculos,\n", ""],
  ["M3: editar ignora", "  if (t.valor !== undefined) novos.vinculos = t.valor;\n", ""],
  ["M3: editar perde os ids", "_vinculos(ctx, b.vinculos, vinculosAtuais)", "_vinculos(ctx, b.vinculos, [])"],
  ["M3: compara com o cru", "k === 'vinculos' ? vinculosAtuais : cur[k]", "cur[k]"],
  ["M3: compara por referência", "if (k === 'proximo_passo' || k === 'vinculos') igual", "if (k === 'proximo_passo') igual"],
  ["M3: evento genérico", "chaves[0] === 'vinculos') tipo = 'vinculo';", "chaves[0] === 'vinculos') tipo = 'edicao';"],
  ["M3: evento vínculo com outro campo", "chaves.length === 1 && chaves[0] === 'vinculos'", "chaves.indexOf('vinculos') >= 0"],
  // ── onda 2 · M2: fechamento e próximo passo ──
  ['M2: criar concluído sem evidência', "  if ((status.valor || 'para_decidir') === 'concluido' && evidencia.valor == null) return", '  if (false) return'],
  ['M2: mover sem evidência', '  if (concluindo && !evidenciaFinal) return', '  if (false) return'],
  ['M2: apagar evidência de concluído', "(cur.status !== 'concluido' || novos.evidencia === null)", "(cur.status !== 'concluido')"],
  ['M2: legado exige evidência', "(cur.status !== 'concluido' || novos.evidencia === null)", '(true)'],
  ['M2: evidência ignora a gravada', 'var evidenciaFinal = novos.evidencia !== undefined ? novos.evidencia : cur.evidencia;', 'var evidenciaFinal = novos.evidencia;'],
  ['M2: evidência não grava (criar)', '    evidencia: evidencia.valor == null ? null : evidencia.valor,\n', ''],
  ['M2: evidência não grava (editar)', '  if (t.valor !== undefined) novos.evidencia = t.valor;\n', ''],
  ['M2: evidência sem teto', 'evidencia: 2000 };', 'evidencia: 20000 };'],
  ['M2: evidência ignora erro (criar)', "  if (evidencia.erro) return _erro(ctx, 400, 'campo_invalido', evidencia.erro, { campo: 'evidencia' });", '  if (false) return null;'],
  ['M2: evidência fora da resposta', "    evidencia: typeof c.evidencia === 'string' && c.evidencia ? c.evidencia : null,\n", ''],
  ['M2: legado sempre falso', "    legado_a_revisar: c.status === 'concluido' && !(typeof c.evidencia === 'string' && c.evidencia),", '    legado_a_revisar: false,'],
  ['M2: legado sem olhar status', "    legado_a_revisar: c.status === 'concluido' && !(typeof c.evidencia === 'string' && c.evidencia),", "    legado_a_revisar: !(typeof c.evidencia === 'string' && c.evidencia),"],
  ['M2: evento de criação sem evidência', '    prazo: novo.prazo,\n    evidencia: novo.evidencia,\n', '    prazo: novo.prazo,\n'],
  ['M2: concluir vira evento status', "  if (depois.status === 'concluido') tipo = 'fechamento';\n", ''],
  ['M2: só evidência vira edição', "  else if (chaves.every(function (x) { return x === 'evidencia' || x === 'marco'; })) tipo = 'fechamento';\n", ''],
  ['M2: passo vira edição', "  else if (chaves.length === 1 && chaves[0] === 'proximo_passo') tipo = 'proximo_passo';\n", ''],
  ['M2: passo comparado por referência', "if (k === 'proximo_passo' || k === 'vinculos') igual", "if (k === 'vinculos') igual"],
  ['M2: passo velho cru', "k === 'proximo_passo' ? passoAtual : ", ''],
  ['M2: passo aceita texto solto', "  if (typeof v !== 'object' || Array.isArray(v)) return { erro: 'Próximo passo inválido.' };\n", ''],
  ['M2: passo aceita lista', "  if (typeof v !== 'object' || Array.isArray(v))", "  if (typeof v !== 'object')"],
  ['M2: passo sem texto', "  if (t.valor == null) return { erro: 'Descreva o próximo passo.' };\n", ''],
  ['M2: passo ignora erro de texto', '  if (t.erro) return { erro: t.erro };\n  if (t.valor == null)', '  if (t.valor == null)'],
  ['M2: passo teto 2800', 'proximo_passo: 280,', 'proximo_passo: 2800,'],
  ['M2: passo data inválida', "  if (d.erro) return { erro: 'Data do próximo passo inválida (AAAA-MM-DD).' };\n", ''],
  ['M2: passo pessoa não conferida', '  else r = await _responsavel(ctx, quem);', '  else r = { valor: quem };'],
  ['M2: passo pessoa antiga reconferida', '  if (quem != null && atual && atual.responsavel_id === quem) r = { valor: quem };\n  else r', '  r'],
  ['M2: passo falha vira aceite', "  if (r.falha) return { falha: true };\n  if (r.erro) return { erro: 'Quem faz", "  if (r.erro) return { erro: 'Quem faz"],
  ['M2: passo criar ignora 503', '  if (passo.falha) return ', '  if (false) return '],
  ['M2: passo editar ignora erro', "  if (t.erro) return _erro(ctx, 400, 'campo_invalido', t.erro, { campo: 'proximo_passo' });", '  if (false) return null;'],
  ['M2: passo null não limpa', '  if (v === null) return { valor: null };\n  if (typeof v !== \'object\'', '  if (v === null) return { valor: undefined };\n  if (typeof v !== \'object\''],
  ['M2: passo fora da resposta', '    proximo_passo: _passoPublico(c.proximo_passo),\n', ''],
  ['M2: passo público na ordem gravada', "  return {\n    texto: p.texto,\n    responsavel_id: typeof p.responsavel_id === 'string' ? p.responsavel_id : null,\n    data: typeof p.data === 'string' ? p.data : null,\n  };", '  return p;'],
  ['M2: marco aceita qualquer', "var MARCOS = ['adiado', 'aplicado_no_cliente', 'aceito_pelo_cliente'];", "var MARCOS = ['adiado', 'aplicado_no_cliente', 'aceito_pelo_cliente', 'entregue'];"],
  ['M2: marco não grava (editar)', '  if (t.valor !== undefined) novos.marco = t.valor;\n', ''],
  ['M2: marco gravado sem filtro', '    marco: MARCOS.indexOf(c.marco) >= 0 ? c.marco : null,', '    marco: c.marco == null ? null : c.marco,'],
  // ── onda 2 · data de referência obrigatória no marketing ──
  ['mkt: data opcional ao criar', "  if (data.valor == null) return _erro(ctx, 400, 'campo_invalido', 'Data de referência é obrigatória.'", "  if (false) return _erro(ctx, 400, 'campo_invalido', 'Data de referência é obrigatória.'"],
  ['mkt: data apagada ao editar', "  if (t.valor === null) return _erro(ctx, 400, 'campo_invalido', 'Data de referência é obrigatória.'", "  if (false) return _erro(ctx, 400, 'campo_invalido', 'Data de referência é obrigatória.'"],
  // ── resumo: leitura das fontes (fatias 4–6) ──
  ['fontes: 403 vira erro', 'if (res.status === 401 || res.status === 403) return', 'if (res.status === 401) return'],
  ['fontes: 404 vira erro', "if (res.status === 404) return { motivo: 'fonte_nao_configurada' };", ''],
  ['fontes: aceita truncado', ' || res.truncated) return', ') return'],
  ['fontes: aceita leitura incompleta', 'corpo.complete !== true', 'false'],
  ['fontes: allowlist vira erro', '/allowlist|ALLOWLIST/.test(msg)', 'false'],
  ['vendas: percentual sem meta', "var temMeta = rv.corpo && typeof vc.meta === 'number' && vc.meta > 0;", 'var temMeta = rv.corpo;'],
  ['horas: média sem analistas vira 0', 'hc.avg_approved_minutes_per_analyst == null', 'false'],
  // ── onda 3 · situação na origem ──
  ["origens: corpo: aceita código sem prefixo", "cru.toUpperCase().match(/^(TCK|DEV)-?(\\d{1,9})$/)", "cru.toUpperCase().match(/^(TCK|DEV)?-?(\\d{1,9})$/)", 'origens'],
  ["origens: não aceita minúscula", "cru.toUpperCase().match", "cru.match", 'origens'],
  ["origens: teto a mais", "total > MAX)", "total > MAX + 1)", 'origens'],
  ["origens: vazio passa", "if (!total || total", "if (total", 'origens'],
  ["origens: lista em vez de texto passa", "if (typeof v !== \"string\") return null;", "if (typeof v !== \"string\") return [];", 'origens'],
  ["origens: quadro não conta no código", "if (tipoDe(t) !== tipo || codigoDe(t)", "if (codigoDe(t)", 'origens'],
  ["origens: código exibido não conta", "|| codigoDe(t) !== codigo || vistos", "|| vistos", 'origens'],
  ["origens: repete o mesmo registro", "vistos[String(t.id)] = true;\n        achados", "achados", 'origens'],
  ["origens: ambíguo escolhe o primeiro", "achados.length > 1 ?", "achados.length > 2 ?", 'origens'],
  ["origens: não procura pelo número do chamado", ", { ticket_number: \"TCK\" + zeros(num, 6) }]", "]", 'origens'],
  ["origens: não procura dev_ticket_number", "[{ dev_ticket_number: codigo }, { ticket_number: codigo }", "[{ ticket_number: codigo }", 'origens'],
  ["origens: id sem formato", "if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return { estado: \"invalido\" };", "", 'origens'],
  ["origens: perfil só por id", "if (!p) p = ((await P.findMany({ user_id: quem, limit: 1 })) || [])[0];", "", 'origens'],
  ["origens: falha no perfil derruba", ".catch(function () { return \"Responsável não identificado\"; })", "", 'origens'],
  ["origens: falha no SLA vira sem prazo", "{ data: null, fonte: \"indisponivel\" }", "null", 'origens'],
  ["origens: SLA de qualquer chamado", "findMany({ ticket_id: ticketId, limit: 20 })", "findMany({ limit: 20 })", 'origens'],
  ["origens: encerrado cobra prazo", "if (ENCERRADOS[tipo].indexOf(String(t.status || \"\")) >= 0) return SEM;", "", 'origens'],
  ["origens: projeto usa SLA", "if (String(t.projeto_id || \"\").trim()) return prev;", "", 'origens'],
  ["origens: ASAP ignorado", "if (t.esforco_entrega === \"asap\") return { data: null, fonte: \"asap\" };", "", 'origens'],
  ["origens: Dev ignora SLA da origem", "(t.origem_ticket_id && (await slaDe(String(t.origem_ticket_id)))) || prev", "prev", 'origens'],
  ["origens: Dev sem previsão de reserva", "(await slaDe(String(t.origem_ticket_id)))) || prev", "(await slaDe(String(t.origem_ticket_id)))) || SEM", 'origens'],
  ["origens: link do Dev vai ao chamado", "(tipo === \"dev\" ? \"kanban-dev/?cardId=\" : \"tickets/view/?id=\")", "\"tickets/view/?id=\"", 'origens'],
  ["origens: ignora assignedTo", "var quem = t.assigned_to || t.assignedTo;", "var quem = t.assigned_to;", 'origens'],
  ["origens: devolve o título", "codigo: codigoDe(t),\n      url", "codigo: codigoDe(t), titulo: t.title,\n      url", 'origens'],
  ["origens: só o primeiro lote", "l < pedidos.length; l += 5", "l < 5; l += 5", 'origens'],
  ["origens: nível de cliente entra", "eu.nivel < _gsRANK[\"support\"]", "eu.nivel < _gsRANK[\"user\"]", 'origens'],
  ["origens: sem pessoa entra", "if (!eu) {", "if (false) {", 'origens'],
  ["origens: desativado entra", "if (eu.desativado) {", "if (false) {", 'origens'],
  ["origens central: formato livre", "if (!/^[A-Za-z0-9_-]{1,100}$/.test(l[i])) return _erro", "if (false) return _erro"],
  ["origens central: lista de parâmetro", "if (typeof v !== 'string') return _erro(ctx, 400, 'filtro_invalido', 'Código ou registro inválido.');", "if (typeof v !== 'string') continue;"],
  ["origens central: teto a mais", "if (!total || total > VINCULOS_MAX)", "if (!total || total > VINCULOS_MAX + 1)"],
  ["origens central: vazio consulta", "if (!total || total > VINCULOS_MAX)", "if (total > VINCULOS_MAX)"],
  ["origens central: soma só o último", "total += l.length;", "total = l.length;"],
  ["origens central: sem motivo", "reason_code: motivo,\n    lido_em", "reason_code: null,\n    lido_em"],
  ["origens central: link sem https", "texto(x.url) && x.url.indexOf('https://') === 0 ? x.url : null", "texto(x.url)"],
  ["origens central: repassa tudo", "if (x.estado !== 'ok') return o;", "if (x.estado === 'ok') return Object.assign(o, x);\n      return o;"],
  ["origens central: guarda fora", "var g = await _guarda(ctx);\n  if (g.resposta) return g.resposta;\n  var q = ctx.query || {};\n  var partes", "var q = ctx.query || {};\n  var partes"],
  // ── número que abre a lista: regra comum do Portal, exercitada nas duas rotas ──
  ...['portal-suporte', 'lista'].flatMap((onde) => [
    ['conta arquivado', ' || t.is_archived === true) return false;', ') return false;'],
    ['quadro de suporte aceita dev', 'if (quadro !== "suporte" || t.is_archived', 'if (t.is_archived'],
    ['quadro dev aceita suporte', 'if (quadro !== "dev" || DEV_FORA', 'if (DEV_FORA'],
    ['dev aplicado conta', '["aplicado_no_cliente", "descartado", "fechado"]', '["descartado", "fechado"]'],
    ['dev descartado conta', '["aplicado_no_cliente", "descartado", "fechado"]', '["aplicado_no_cliente", "fechado"]'],
    ['dev fechado conta', '["aplicado_no_cliente", "descartado", "fechado"]', '["aplicado_no_cliente", "descartado"]'],
    ['ignora assignedTo', '!(t.assigned_to || t.assignedTo)', '!t.assigned_to'],
    ['previsão de hoje venceu', 'diaPrevisto(t) < hoje', 'diaPrevisto(t) <= hoje'],
    ['sem data venceu', '!!diaPrevisto(t) && diaPrevisto(t) < hoje', 'diaPrevisto(t) < hoje'],
    ['criados em UTC', 'diaSP(c).slice(0, 7) === mes', 'String(c).slice(0, 7) === mes'],
    ['encerrado é ativo', 'if (ATIVOS.indexOf(status) < 0) return false;', ''],
    ['lê um lote só', 'if (linhas.length < LOTE) return itens;', 'return itens;'],
    ['publica leitura incompleta', '    return null;\n  }\n  // ── Fim da regra', '    return itens;\n  }\n  // ── Fim da regra'],
  ].map(([nome, de, para]) => [`regra ${onde}: ${nome}`, de, para, onde])),
  ['regra resumo: sem previsão conta os com data', 'if (indicador === "dev.sem_previsao") return !diaPrevisto(t);', 'if (indicador === "dev.sem_previsao") return true;', 'portal-suporte'],
  ['regra resumo: aceita mês 13', '(0[1-9]|1[0-2])', '\\d{2}', 'portal-suporte'],
  ['regra resumo: cliente vê o Dev', 'var veDev = !!eu && eu.nivel >= _gsRANK["support"];', 'var veDev = true;', 'portal-suporte'],
  // ── rota da lista no Portal ──
  ['lista portal: nível de cliente entra', 'if (eu.nivel < _gsRANK["support"]) {', 'if (eu.nivel < _gsRANK["user"]) {', 'lista'],
  ['lista portal: sem pessoa entra', 'if (!eu) {', 'if (false) {', 'lista'],
  ['lista portal: desativado entra', 'if (eu.desativado) {', 'if (false) {', 'lista'],
  ['lista portal: indicador qualquer', 'if (typeof indicador !== "string" || INDICADORES.indexOf(indicador) < 0) {', 'if (typeof indicador !== "string") {', 'lista'],
  ['lista portal: aceita mês 13', '(0[1-9]|1[0-2])', '\\d{2}', 'lista'],
  ['lista portal: offset não conferido', 'if (typeof q.offset !== "string" || !/^\\d{1,6}$/.test(q.offset)) return', 'if (false) return', 'lista'],
  ['lista portal: offset ignorado', 'offset = Number(q.offset);', 'offset = 0;', 'lista'],
  ['lista portal: página de 500', 'var PAGINA = 50;', 'var PAGINA = 500;', 'lista'],
  ['lista portal: total da página', 'total: achados.length,', 'total: itens.length,', 'lista'],
  ['lista portal: anuncia página vazia', 'offset + PAGINA < achados.length', 'offset + PAGINA <= achados.length', 'lista'],
  ['lista portal: leitura parcial', 'if (!todos) return ctx.reply.send({ indicador: indicador, complete: false });', 'if (!todos) todos = [];', 'lista'],
  ['lista portal: atraso mais novo primeiro', 'diaPrevisto(a) < diaPrevisto(b) ? -1 : diaPrevisto(a) > diaPrevisto(b) ? 1 : 0', 'diaPrevisto(a) < diaPrevisto(b) ? 1 : diaPrevisto(a) > diaPrevisto(b) ? -1 : 0', 'lista'],
  ['lista portal: criados na ordem antiga', 'instante(criado(b)) - instante(criado(a))', 'instante(criado(a)) - instante(criado(b))', 'lista'],
  ['lista portal: mudou por último no fim', 'instante(mudou(b)) - instante(mudou(a))', 'instante(mudou(a)) - instante(mudou(b))', 'lista'],
  ['lista portal: desempate', 'String(a.id) < String(b.id) ? -1 : 1', 'String(a.id) < String(b.id) ? 1 : -1', 'lista'],
  ['lista portal: link trocado', 'tipo === "dev" ? "kanban-dev/?cardId=" : "tickets/view/?id="', 'tipo !== "dev" ? "kanban-dev/?cardId=" : "tickets/view/?id="', 'lista'],
  ['lista portal: status cru', 'NOMES[tipo][st] || st', 'st', 'lista'],
  ['lista portal: sem título', 'typeof t.title === "string" ? t.title : ""', '""', 'lista'],
  ['lista portal: e-mail no nome', 'p.full_name || p.fullName || p.name)', 'p.full_name || p.fullName || p.name || p.email)', 'lista'],
  // ── GET /lista e Resumo na Central ──
  ['lista central: guarda fora', "var g = await _guarda(ctx);\n  if (g.resposta) return g.resposta;\n  var q = ctx.query || {};\n  var key", "var q = ctx.query || {};\n  var key"],
  ['lista central: aceita nome herdado', '!Object.prototype.hasOwnProperty.call(LISTAVEIS, key)', '!LISTAVEIS[key]'],
  ['lista central: offset não conferido', "if (typeof q.offset !== 'string' || !/^\\d{1,6}$/.test(q.offset)) return _erro(ctx, 400, 'filtro_invalido', 'Offset inválido.');\n    offset = Number(q.offset);\n  }\n  var hoje", "offset = Number(q.offset);\n  }\n  var hoje"],
  ['lista central: página de 500', 'var POR_PAGINA = 50;', 'var POR_PAGINA = 500;'],
  ['lista central: anuncia página vazia', 'offset + POR_PAGINA < total', 'offset + POR_PAGINA <= total'],
  ['lista central: manda o mês sempre', "(def.tipo === 'periodo' ? '&mes=' + per.mes : '')", "'&mes=' + per.mes"],
  ['lista central: offset não repassado', "'&offset=' + offset", "'&offset=0'"],
  ['lista central: corpo sem total', "typeof r.corpo.total !== 'number' || !Array", '!Array'],
  ['lista central: corpo sem itens', " || !Array.isArray(r.corpo.itens)) return", ") return"],
  ['lista central: repassa o que vier', "        tipo: x.tipo === 'dev' ? 'dev' : 'tck',", "        ...x, tipo: x.tipo === 'dev' ? 'dev' : 'tck',"],
  ['lista central: link sem https', "url: texto(x.url) && x.url.indexOf('https://') === 0 ? x.url : null,\n      };\n    }));", "url: texto(x.url),\n      };\n    }));"],
  ['lista central: leitura parcial', "if (!lido.completo) return responder('leitura_incompleta');", ''],
  ['lista central: lê arquivado', "mkt ? {} : { arquivado: false }", 'mkt ? {} : { arquivado: true }'],
  ['lista central: vencidos ao contrário', 'a.prazo.localeCompare(b.prazo)', 'b.prazo.localeCompare(a.prazo)'],
  ['lista central: ordem antiga', "String(b.alterado_em || '').localeCompare(String(a.alterado_em || ''))", "String(a.alterado_em || '').localeCompare(String(b.alterado_em || ''))"],
  ['lista central: desempate', "return d || String(a.id).localeCompare(String(b.id));", "return d || String(b.id).localeCompare(String(a.id));"],
  ['lista central: cartão cru', '_mktPublico(x) : _publico(x, hoje)', '_mktPublico(x) : x'],
  ['lista central: marketing cru', '_mktPublico(x) : _publico(x, hoje)', 'x : _publico(x, hoje)'],
  ['lista central: período sempre', "periodo: def.tipo === 'periodo' ? per : null,", 'periodo: per,'],
  ['lista central: total com falha', 'total: motivo ? null : total,', 'total: motivo ? 0 : total,'],
  ['regra central: concluído sem status', "if (c.status !== 'concluido' || !c.concluido_em) return false;", 'if (!c.concluido_em) return false;'],
  ['regra central: concluído em UTC', 'var dia = _dataSP(dt);\n    return', 'var dia = c.concluido_em.slice(0, 10);\n    return'],
  ['regra central: concluídos de qualquer mês', 'return dia >= per.inicio && dia < per.fim;', 'return true;'],
  ['resumo: Dev sem permissão vira zero', "dv ? null : 'sem_permissao'", 'null'],
  ['resumo: número de cliente abre lista', 'o.semLista = !dv;', 'o.semLista = false;'],
  ['resumo: todo número abre lista', 'tem_lista: !!d && ok && o.semLista !== true,', 'tem_lista: true,'],
  ['resumo: sem data some', 'semPrevisao > 0 ?', 'semPrevisao > 1 ?'],
  // ── rota no Horas ──
  ['horas: 403 some', "if (!admin) return ctx.reply.status(403).send({ error: 'Admin only' });", '', 'portal-horas'],
  ['horas: conta admin', 'if (uid && adminIds[String(uid)]) continue;', '', 'portal-horas'],
  ['horas: admin inativo sai', "if (pf.active !== false && pf.role === 'admin')", "if (pf.role === 'admin')", 'portal-horas'],
  ['horas: ignora ADJUSTED', "if (st === 'APPROVED' || st === 'ADJUSTED')", "if (st === 'APPROVED')", 'portal-horas'],
  ['horas: ignora mês', "if (String(e.date || '').indexOf(month) !== 0) continue;", '', 'portal-horas'],
  ['horas: lê um lote só', 'if (linhas.length < LOTE) return { itens: itens, completo: true };', 'return { itens: itens, completo: true };', 'portal-horas'],
  ['horas: analista só se aprovado', "    analistas[String(uid || e.analyst_email || e.analystEmail || '?')] = true;\n", '', 'portal-horas'],
  // ── rota no CRM ──
  ['crm: fechamento em UTC', 'if (mesSP(d.closedAt) !== mes) continue', 'if (String(d.closedAt).slice(0, 7) !== mes) continue', 'crm'],
  ['crm: conta não ganho', "if (d.status !== 'won') continue", '', 'crm'],
  ['crm: meta mais antiga vence', 'if (!uid || metaPorVendedor.has(uid)) continue', 'if (!uid) continue', 'crm'],
  ['crm: meta de outro mês', 'if (Number(g.periodMonth) !== m || Number(g.periodYear) !== ano) continue', 'if (Number(g.periodYear) !== ano) continue', 'crm'],
  ['crm: lê um lote só', 'if (pagina.length < LOTE) return { itens, completo: true }', 'return { itens, completo: true }', 'crm'],
  ['crm: 401 some', "if (!idDaPessoa(ctx)) return ctx.reply.status(401).send({ error: 'Auth necessaria' })", '', 'crm'],
  ['crm: meta zero vira meta', 'meta: meta > 0 ?', 'meta: meta >= 0 ?', 'crm'],
  ['url: aceita espaço', "if (/\\s/.test(t.valor)) return", 'if (false) return'],
  ['prazo: aceita data inexistente', 'if (dt.getUTCFullYear() !== a || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {', 'if (false) {'],
  ['vencido: inclui hoje', 'c.prazo < hoje', 'c.prazo <= hoje'],
  ['vencido: conta concluído', " && c.status !== 'concluido' && c.arquivado !== true", " && c.arquivado !== true"],
  ['vencido: conta arquivado', " && c.arquivado !== true;\n}", ";\n}"],
  ['reabrir: mantém concluido_em', "} else if (antes.status === 'concluido') {", '} else if (false) {'],
  ['concluir: não grava concluido_em', "if (depois.status === 'concluido') {", 'if (false) {'],
  ['responsável: aceita inativo', "    if (p.active !== true || String(p.id) !== v) return { erro:", "    if (String(p.id) !== v) return { erro:"],
  ['lista: filtro da camada invertido', "_lerTodos(ctx.models.Cartao, { arquivado: arquivados })", "_lerTodos(ctx.models.Cartao, { arquivado: !arquivados })"],
  ['lista: lê só um lote', 'if (linhas.length < LOTE) return { itens: itens, completo: true };', 'return { itens: itens, completo: true };'],
  ['lista: página de 500', 'var PAGINA = 200;', 'var PAGINA = 500;'],
  ['lista: ignora busca', "if (termo && _norm(c.titulo).indexOf(termo) < 0) continue;", ''],
  ['lista: ignora status', 'if (status && c.status !== status) continue;', ''],
  ['lista: "nenhum" ignorado', "if (responsavel === 'nenhum') {\n      if (c.responsavel_id) continue;\n    } else ", ''],
  ['lista: sem prazo primeiro', 'if (a.prazo && !b.prazo) return -1;\n    if (!a.prazo && b.prazo) return 1;', 'if (a.prazo && !b.prazo) return 1;\n    if (!a.prazo && b.prazo) return -1;'],
  ['lista: prazo mais distante primeiro', 'return a.prazo < b.prazo ? -1 : 1;', 'return a.prazo < b.prazo ? 1 : -1;'],
  ['patch: grava sem mudança', 'if (!mudou) return', 'if (false) return'],
  ['patch: não aumenta versão', 'versao: cur.versao + 1 };', 'versao: cur.versao };'],
  ['evento: falha some', 'if (!ok) corpo.historico_incompleto = true;', ''],
  ['eventos: ordem da camada', 'for (var i = r.itens.length - 1; i >= 0; i--) {', 'for (var i = 0; i < r.itens.length; i++) {'],
  ['eventos: não confere o cartão', "if (!cur) return _erro(ctx, 404, 'nao_encontrado', 'Cartão não encontrado.');\n  if (!ctx.models.CartaoEvento)", "if (!ctx.models.CartaoEvento)"],
  // Documentos (onda 4, fatia 3)
  ['doc: restrito visível a todos', "return d.visibilidade !== 'restrito' || d.dono_id === g.pessoa.id || g.pessoa.role === 'admin';", 'return true;'],
  ['doc: restrito sem o dono', "return d.visibilidade !== 'restrito' || d.dono_id === g.pessoa.id || g.pessoa.role === 'admin';", "return d.visibilidade !== 'restrito' || g.pessoa.role === 'admin';"],
  ['doc: restrito sem o admin', "return d.visibilidade !== 'restrito' || d.dono_id === g.pessoa.id || g.pessoa.role === 'admin';", "return d.visibilidade !== 'restrito' || d.dono_id === g.pessoa.id;"],
  ['doc: endereço direto sem conferir quem vê', 'return _podeVerDoc(g, d) ? d : null;', 'return d;'],
  ['doc: findById sem conferir o id', "if (!d || String(d.id) !== id || typeof d.titulo !== 'string') return null;", "if (!d || typeof d.titulo !== 'string') return null;"],
  ['doc: lista sem conferir quem vê', "if (typeof d.titulo !== 'string' || !_podeVerDoc(g, d)) continue;", "if (typeof d.titulo !== 'string') continue;"],
  ['doc: lista ignora tipo', 'if (tipo && d.tipo !== tipo) continue;', ''],
  ['doc: lista ignora ids', 'if (ids && ids.indexOf(String(d.id)) < 0) continue;', ''],
  ['doc: lista ignora busca', 'if (termo && _norm(d.titulo).indexOf(termo) < 0) continue;', ''],
  ['doc: ids sem teto', "if (ids.length > VINCULOS_MAX) return _erro(ctx, 400, 'filtro_invalido', 'Peça até '", "if (false) return _erro(ctx, 400, 'filtro_invalido', 'Peça até '"],
  ['doc: ids sem formato', "if (!ID_DOC.test(ids[k])) return _erro(ctx, 400, 'filtro_invalido', 'Lista de documentos inválida.');", ''],
  ['doc: tipo inválido aceito no filtro', "if (tipo !== undefined && tipo !== '' && (typeof tipo !== 'string' || TIPOS_DOC.indexOf(tipo) < 0)) {", 'if (false) {'],
  ['doc: ordem antiga primeiro', "return String(b.alterado_em || '').localeCompare(String(a.alterado_em || '')) ||", "return String(a.alterado_em || '').localeCompare(String(b.alterado_em || '')) ||"],
  ['doc: lista sem página', 'var pagina = lista.slice(offset, offset + PAGINA);', 'var pagina = lista.slice(offset);'],
  ['doc: lista traz todas as versões', 'itens.push(_docPublico(pagina[j], false));', 'itens.push(_docPublico(pagina[j], true));'],
  ['doc: criar sem papel', "var semPapel = _exigeEditor(ctx, g);\n  if (semPapel) return semPapel;\n  if (!ctx.models.Documento) return _erro(ctx, 503, 'nao_configurado', 'Os documentos ainda não foram configurados.');\n  var b = _corpo(ctx);\n  if (!b) return _erro(ctx, 400, 'corpo_invalido', 'Corpo da requisição inválido.');\n  var chave", "if (!ctx.models.Documento) return _erro(ctx, 503, 'nao_configurado', 'Os documentos ainda não foram configurados.');\n  var b = _corpo(ctx);\n  if (!b) return _erro(ctx, 400, 'corpo_invalido', 'Corpo da requisição inválido.');\n  var chave"],
  ['doc: chave de outra pessoa devolve o documento', "if (existentes[0].criado_por !== g.pessoa.id) {\n      return _erro(ctx, 409, 'chave_em_uso'", "if (false) {\n      return _erro(ctx, 409, 'chave_em_uso'"],
  ['doc: criar sem título aceito', "if (titulo.valor == null) return _erro(ctx, 400, 'campo_invalido', 'Título é obrigatório.', { campo: 'titulo' });\n  var tipo", "var tipo"],
  ['doc: criar sem tipo aceito', "if (tipo.valor == null) return _erro(ctx, 400, 'campo_invalido', 'Escolha o tipo.', { campo: 'tipo' });", ''],
  ['doc: visibilidade padrão restrito', "visibilidade: vis.valor || 'equipe',", "visibilidade: vis.valor || 'restrito',"],
  ['doc: dono vem do corpo', 'dono_id: g.pessoa.id,\n    visibilidade', 'dono_id: b.dono_id || g.pessoa.id,\n    visibilidade'],
  ['doc: primeira versão não vigente', 'vigente_id: primeira.valor.id,', ''],
  ['doc: versão sem nome aceita', "if (nome.valor == null) return { erro: 'Informe o nome da versão.' };", ''],
  ['doc: versão sem link aceita', "if (u.valor == null) return { erro: 'Informe o link da versão.' };", ''],
  ['doc: link repetido aceito', "if (existentes[i] && existentes[i].url === u.valor) return { erro: 'Este link já é uma versão deste documento.' };", ''],
  ['doc: versão de objeto errado aceita', "if (!v || typeof v !== 'object' || Array.isArray(v)) return { erro: 'Informe o nome e o link da versão.' };", "if (!v) return { erro: 'Informe o nome e o link da versão.' };"],
  ['doc: url insegura publicada', "url: typeof v.url === 'string' && v.url.indexOf('https://') === 0 ? v.url : null,", "url: typeof v.url === 'string' ? v.url : null,"],
  ['doc: versões na ordem antiga', 'if (completo) o.versoes = versoes.slice().reverse();', 'if (completo) o.versoes = versoes.slice();'],
  ['doc: vigente errada', 'if (versoes[i].id === d.vigente_id) vigente = versoes[i];', 'vigente = versoes[i];'],
  ['doc: cartões sem conferir o id', "if (l[j] && l[j].tipo === 'documento' && l[j].codigo === d.id) {", "if (l[j] && l[j].tipo === 'documento') {"],
  ['doc: cartões em outra ordem', "cartoes.sort(function (a, b) { return a.titulo.localeCompare(b.titulo, 'pt-BR'); });", ''],
  ['doc: patch sem conflito', "if (cur.versao !== b.versao) {\n    return _erro(ctx, 409, 'conflito', 'Outra pessoa alterou este documento.", "if (false) {\n    return _erro(ctx, 409, 'conflito', 'Outra pessoa alterou este documento."],
  ['doc: patch sem versao aceito', "if (typeof b.versao !== 'number' || !Number.isInteger(b.versao) || b.versao < 1) {\n    return _erro(ctx, 400, 'versao_invalida', 'versao ausente ou inválida.');\n  }\n  var cur = await _docOuNada(ctx, g, id);\n  if (!cur) return _erro(ctx, 404, 'nao_encontrado', 'Documento não encontrado.');\n  if (cur.versao !== b.versao) {\n    return _erro(ctx, 409, 'conflito', 'Outra pessoa alterou este documento. Recarregue para ver a versão atual.', { atual: _docPublico(cur, true) });\n  }\n  var novos", "var cur = await _docOuNada(ctx, g, id);\n  if (!cur) return _erro(ctx, 404, 'nao_encontrado', 'Documento não encontrado.');\n  var novos"],
  ['doc: vigente de outro documento', 'if (!achou) return _erro(', 'if (false) return _erro('],
  ['doc: visibilidade por qualquer editor', "if (t.valor !== atualVis && cur.dono_id !== g.pessoa.id && g.pessoa.role !== 'admin') {", 'if (false) {'],
  ['doc: visibilidade só pelo dono', "if (t.valor !== atualVis && cur.dono_id !== g.pessoa.id && g.pessoa.role !== 'admin') {", 'if (t.valor !== atualVis && cur.dono_id !== g.pessoa.id) {'],
  ['doc: mesmo valor de visibilidade recusado', "if (t.valor !== atualVis && cur.dono_id !== g.pessoa.id && g.pessoa.role !== 'admin') {", "if (cur.dono_id !== g.pessoa.id && g.pessoa.role !== 'admin') {"],
  ['doc: patch grava sem mudança', 'if (!mudou) return ctx.reply.status(200).send({ documento: _docPublico(cur, true) });', ''],
  ['doc: patch não aumenta versão', 'grava.versao = cur.versao + 1;', 'grava.versao = cur.versao;'],
  ['doc: patch sem tipo nulo recusado', "if (t.erro || t.valor == null) return _erro(ctx, 400, 'campo_invalido', t.erro || 'Escolha o tipo.', { campo: 'tipo' });", "if (t.erro) return _erro(ctx, 400, 'campo_invalido', t.erro, { campo: 'tipo' });"],
  ['doc: nova versão sem conflito', "  if (cur.versao !== b.versao) {\n    return _erro(ctx, 409, 'conflito', 'Outra pessoa alterou este documento. Recarregue para ver a versão atual.', { atual: _docPublico(cur, true) });\n  }\n  var atuais", "  var atuais"],
  ['doc: sem limite de versões', 'if (atuais.length >= VERSOES_MAX) return', 'if (false) return'],
  ['doc: limite de 51', 'var VERSOES_MAX = 50;', 'var VERSOES_MAX = 51;'],
  ['doc: vigente: false ignorado', 'if (b.vigente !== false) grava.vigente_id = nova.valor.id;', 'grava.vigente_id = nova.valor.id;'],
  ['doc: nova versão nunca vigente', 'if (b.vigente !== false) grava.vigente_id = nova.valor.id;', ''],
  ['doc: vigente não booleano aceito', "if (b.vigente !== undefined && typeof b.vigente !== 'boolean') return", 'if (false) return'],
  ['doc: nova versão não aumenta versão', 'versao: cur.versao + 1,\n  };', 'versao: cur.versao,\n  };'],
  ['doc: nova versão por leitor', "var semPapel = _exigeEditor(ctx, g);\n  if (semPapel) return semPapel;\n  if (!ctx.models.Documento) return _erro(ctx, 503, 'nao_configurado', 'Os documentos ainda não foram configurados.');\n  var id = _idParam(ctx);\n  if (!id) return _erro(ctx, 404, 'nao_encontrado', 'Documento não encontrado.');\n  var b = _corpo(ctx);\n  if (!b) return _erro(ctx, 400, 'corpo_invalido', 'Corpo da requisição inválido.');\n  if (typeof b.versao !== 'number' || !Number.isInteger(b.versao) || b.versao < 1) {\n    return _erro(ctx, 400, 'versao_invalida', 'versao ausente ou inválida.');\n  }\n  if (b.vigente", "if (!ctx.models.Documento) return _erro(ctx, 503, 'nao_configurado', 'Os documentos ainda não foram configurados.');\n  var id = _idParam(ctx);\n  if (!id) return _erro(ctx, 404, 'nao_encontrado', 'Documento não encontrado.');\n  var b = _corpo(ctx);\n  if (!b) return _erro(ctx, 400, 'corpo_invalido', 'Corpo da requisição inválido.');\n  if (typeof b.versao !== 'number' || !Number.isInteger(b.versao) || b.versao < 1) {\n    return _erro(ctx, 400, 'versao_invalida', 'versao ausente ou inválida.');\n  }\n  if (b.vigente"],
  ['doc: vínculo aceita qualquer código', "if (docDaCentral && !ID_DOC.test(cod.valor)) return { erro: nome + ': documento inválido.' };", ''],
  ['doc: vínculo sem link sempre recusado', "if (x.tipo !== 'dev' && !docDaCentral && u.valor == null)", "if (x.tipo !== 'dev' && u.valor == null)"],
  ['doc: vínculo sem link em qualquer tipo', "var docDaCentral = x.tipo === 'documento' && cod.valor != null && u.valor == null;", 'var docDaCentral = cod.valor != null && u.valor == null;'],
  ['doc: tabela ausente vira 500', "if (!ctx.models.Documento) return _erro(ctx, 503, 'nao_configurado', 'Os documentos ainda não foram configurados.');", ''],
];

// Fontes externas: só o literal da rota nova é mutado (o resto do arquivo é de outros apps).
const EXTERNOS = {
  lista: { arq: path.resolve(AQUI, '../../../src/apps/portal-suporte/routes.generated.ts'), rota: '/tickets/lista-gestao', env: 'CG_GEN_PORTAL_SUPORTE' },
  origens: { arq: path.resolve(AQUI, '../../../src/apps/portal-suporte/routes.generated.ts'), rota: '/tickets/origens', env: 'CG_GEN_PORTAL_SUPORTE' },
  'portal-suporte': { arq: path.resolve(AQUI, '../../../src/apps/portal-suporte/routes.generated.ts'), rota: '/tickets/resumo-gestao', env: 'CG_GEN_PORTAL_SUPORTE' },
  'portal-horas': { arq: path.resolve(AQUI, '../../../src/apps/portal-horas/routes.generated.ts'), rota: '/hour-entries/resumo', env: 'CG_GEN_PORTAL_HORAS' },
  crm: { arq: path.resolve(AQUI, '../../../src/apps/portal-crm/resumo-gestao.ts'), env: 'CG_CRM_TS', texto: true },
};
const ORIGINAIS = Object.fromEntries(Object.entries(EXTERNOS).map(([k, v]) => [k, fs.readFileSync(v.arq, 'utf8')]));

function mutar(texto, de, para, soRota) {
  let total = 0;
  let rotaAtual = '';
  const linhas = texto.split('\n').map((line) => {
    const pm = line.match(/^    path:\s*"([^"]*)"/);
    if (pm) rotaAtual = pm[1];
    if (!line.startsWith('    handler: compileController(')) return line;
    if (soRota && rotaAtual !== soRota) return line;
    const i = line.indexOf('"');
    const j = line.lastIndexOf('"');
    const code = JSON.parse(line.slice(i, j + 1));
    const n = code.split(de).length - 1;
    if (!n) return line;
    total += n;
    return line.slice(0, i) + JSON.stringify(code.split(de).join(para)) + line.slice(j + 1);
  });
  return { texto: linhas.join('\n'), total };
}

const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'cg-mut-'));
const arquivos = fs.readdirSync(AQUI).filter((f) => f.endsWith('.test.mjs')).map((f) => path.join(AQUI, f));
let mortos = 0;
const vivos = [];
const naoAplicados = [];
// CG_MUT_SO=texto roda só os mutantes com esse texto no nome.
const SO = process.env.CG_MUT_SO || '';
const ESCOLHIDOS = MUTANTES.filter(([nome]) => nome.includes(SO));
for (const [nome, de, para, onde] of ESCOLHIDOS) {
  let texto, total, env;
  if (!onde) {
    ({ texto, total } = mutar(ORIGINAL, de, para));
    env = { CG_GEN: path.join(tmp, 'routes.generated.ts') };
    if (total) fs.writeFileSync(env.CG_GEN, texto);
  } else {
    const e = EXTERNOS[onde];
    if (e.texto) {
      total = ORIGINAIS[onde].split(de).length - 1;
      texto = ORIGINAIS[onde].split(de).join(para);
    } else ({ texto, total } = mutar(ORIGINAIS[onde], de, para, e.rota));
    const alvoExt = path.join(tmp, path.basename(e.arq));
    if (total) fs.writeFileSync(alvoExt, texto);
    env = { [e.env]: alvoExt };
  }
  if (!total) { naoAplicados.push(nome); continue; }
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...arquivos], { env: { ...process.env, CG_SEM_PG: process.env.CG_PG_URL ? '' : '1', ...env }, encoding: 'utf8' });
  const falhas = [...r.stdout.matchAll(/^not ok \d+ - (.+)$/gm)].map((m) => m[1]).filter((n) => !n.endsWith('.mjs'));
  if (r.status !== 0 && falhas.length) {
    mortos += 1;
    console.log(`morto  (${total}x) ${nome}  ← ${falhas[0]}`);
  } else {
    vivos.push(nome);
    console.log(`VIVO   (${total}x) ${nome}${r.status !== 0 ? ' (falhou sem asserção com nome)' : ''}`);
  }
}
fs.rmSync(tmp, { recursive: true, force: true });
if (fs.readFileSync(GEN, 'utf8') !== ORIGINAL) throw new Error('o arquivo real mudou!');
for (const [k, v] of Object.entries(EXTERNOS)) if (fs.readFileSync(v.arq, 'utf8') !== ORIGINAIS[k]) throw new Error('o arquivo real mudou: ' + k);
console.log(`\nmutantes: ${ESCOLHIDOS.length} de ${MUTANTES.length} · aplicados: ${ESCOLHIDOS.length - naoAplicados.length} · mortos: ${mortos} · vivos: ${vivos.length}`);
if (naoAplicados.length) console.log('NÃO aplicados: ' + naoAplicados.join(' | '));
process.exit(vivos.length || naoAplicados.length ? 1 : 0);
