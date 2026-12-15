// Central de Gestão — auxiliares copiados em TODO handler pelo gerar-rotas.mjs.
// Mudou aqui, rode `node scripts/central-gestao/gerar-rotas.mjs` e os testes.
//
// Regras desta camada (packages/api/src/lib/models.ts):
// - findMany: filtro por igualdade exata, teto de 500 por chamada, `limit`/`offset`,
//   ordem só por created_at DESC.
// - Não há transação, unicidade nem gravação condicional. Conflito e duplicação
//   são tratados à mão, com a janela residual descrita no desenho.

var STATUS = ['para_decidir', 'em_andamento', 'aguardando', 'concluido'];
var ORIGENS = ['reuniao', 'area', 'outro'];
var STATUS_MKT = ['planejado', 'em_andamento', 'concluido', 'cancelado'];
var APOIOS_MAX = 10;
var MARCOS = ['adiado', 'aplicado_no_cliente', 'aceito_pelo_cliente'];
var VINCULOS_MAX = 20;
var TIPOS_VINCULO = ['tck', 'dev', 'projeto', 'documento', 'crm', 'horas', 'externo'];
var TIPOS_DOC = ['contrato', 'prd', 'relatorio', 'parceiro', 'outro'];
var VISIBILIDADES = ['equipe', 'restrito'];
var VERSOES_MAX = 50;
var ID_DOC = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
var LIMITE = { versao_nome: 120, vinculo_codigo: 60, titulo: 200, descricao: 5000, decisao: 5000, origem_texto: 200, referencia_url: 2000, q: 200, proximo_passo: 280, evidencia: 2000 };
var PAGINA = 200;
var LOTE = 500;
var TETO_LOTES = 20;

function _erro(ctx, status, codigo, mensagem, extra) {
  var corpo = { erro: codigo, mensagem: mensagem };
  if (extra) {
    for (var k in extra) {
      if (Object.prototype.hasOwnProperty.call(extra, k)) corpo[k] = extra[k];
    }
  }
  return ctx.reply.status(status).send(corpo);
}

// Guarda de sessão: toda rota começa por aqui.
// sem pessoa (chave de app) → 401; leitura do Profile falhou → 503;
// Profile inativo ou de outra pessoa → 403. Sem Profile, entra como `leitor`:
// a plataforma já conferiu membership, dono ou admin global antes do handler.
// Papel de outro app não conta. Nada aqui cria ou altera Profile.
// Papéis: leitor < editor < admin. O `membro` gravado antes dos papéis vale `editor`.
async function _guarda(ctx) {
  var u = ctx.user;
  if (!u || typeof u.id !== 'string' || !u.id) {
    return { resposta: _erro(ctx, 401, 'sem_sessao', 'Entre pelo Hub para usar a Central de Gestão.') };
  }
  var Profile = ctx.models && ctx.models.Profile;
  if (!Profile) {
    return { resposta: _erro(ctx, 503, 'nao_configurado', 'A Central de Gestão ainda não foi configurada.') };
  }
  var p;
  try {
    p = await Profile.findById(u.id);
  } catch (e) {
    return { resposta: _erro(ctx, 503, 'perfil_indisponivel', 'Não foi possível conferir seu acesso. Tente de novo.') };
  }
  if (!p) {
    return {
      pessoa: {
        id: u.id,
        name: typeof u.email === 'string' ? u.email : '',
        role: 'leitor',
      },
    };
  }
  if (p.active !== true || String(p.id) !== u.id) {
    return { resposta: _erro(ctx, 403, 'sem_acesso', 'Você não tem acesso à Central de Gestão.') };
  }
  return {
    pessoa: {
      id: u.id,
      name: typeof p.name === 'string' ? p.name : '',
      role: _papel(p.role),
    },
  };
}

var PAPEIS = ['leitor', 'editor', 'admin'];

// Papel gravado no Profile → papel da Central. Desconhecido vale o menor.
function _papel(r) {
  if (r === 'admin') return 'admin';
  if (r === 'editor' || r === 'membro') return 'editor';
  return 'leitor';
}

// Recusa quem não pode gravar. Chamar logo depois da guarda, antes de ler o corpo.
function _exigeEditor(ctx, g) {
  if (g.pessoa.role === 'editor' || g.pessoa.role === 'admin') return null;
  return _erro(ctx, 403, 'sem_permissao', 'Seu papel na Central é só de leitura.');
}

function _exigeAdmin(ctx, g) {
  if (g.pessoa.role === 'admin') return null;
  return _erro(ctx, 403, 'sem_permissao', 'Só quem administra a Central pode fazer isso.');
}

function _agora() {
  return new Date().toISOString();
}

// Data local (fuso da operação) de um instante, AAAA-MM-DD.
function _dataSP(instante) {
  var partes = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instante);
  var d = {};
  for (var i = 0; i < partes.length; i++) d[partes[i].type] = partes[i].value;
  return d.year + '-' + d.month + '-' + d.day;
}

// Data de hoje no fuso da operação, AAAA-MM-DD.
function _hojeSP() {
  return _dataSP(new Date());
}

function _corpo(ctx) {
  var b = ctx.body;
  return b && typeof b === 'object' && !Array.isArray(b) ? b : null;
}

// Texto vindo do corpo. Devolve { valor } (undefined = não veio; null = vazio) ou { erro }.
// Linha única recusa caractere de controle; multilinha tira os de controle e mantém \n e \t.
function _texto(v, campo, max, multilinha) {
  if (v === undefined) return { valor: undefined };
  if (v === null) return { valor: null };
  if (typeof v !== 'string') return { erro: campo + ' deve ser texto.' };
  var s = v.replace(/\r\n?/g, '\n');
  if (multilinha) {
    s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  } else if (/[\u0000-\u001F\u007F]/.test(s)) {
    return { erro: campo + ' tem caractere inválido.' };
  }
  s = s.trim();
  if (s.length > max) return { erro: campo + ' passa de ' + max + ' caracteres.' };
  return { valor: s === '' ? null : s };
}

function _prazo(v) {
  if (v === undefined) return { valor: undefined };
  if (v === null || v === '') return { valor: null };
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return { erro: 'Prazo deve ser AAAA-MM-DD.' };
  var a = Number(v.slice(0, 4));
  var m = Number(v.slice(5, 7));
  var d = Number(v.slice(8, 10));
  var dt = new Date(Date.UTC(a, m - 1, d));
  if (dt.getUTCFullYear() !== a || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return { erro: 'Prazo não é uma data válida.' };
  }
  return { valor: v };
}

function _url(v) {
  var t = _texto(v, 'Referência', LIMITE.referencia_url, false);
  if (t.erro || t.valor == null) return t;
  if (/\s/.test(t.valor)) return { erro: 'Referência não pode ter espaço.' };
  var u;
  try {
    u = new URL(t.valor);
  } catch (e) {
    return { erro: 'Referência não é um endereço válido.' };
  }
  if (u.protocol !== 'https:' || !u.hostname) return { erro: 'Referência deve ser um endereço https://.' };
  if (u.username || u.password) return { erro: 'Referência não pode ter usuário ou senha no endereço.' };
  if (u.href.length > LIMITE.referencia_url) return { erro: 'Referência passa de ' + LIMITE.referencia_url + ' caracteres.' };
  return { valor: u.href };
}

function _opcao(v, lista, campo) {
  if (v === undefined) return { valor: undefined };
  if (v === null || v === '') return { valor: null };
  if (typeof v !== 'string' || lista.indexOf(v) < 0) return { erro: campo + ' inválido.' };
  return { valor: v };
}

// Quem a plataforma dá como membro deste app (membership e dono). Sem a função, ninguém.
async function _membrosDaPlataforma(ctx) {
  if (!ctx.users || typeof ctx.users.membrosDoApp !== 'function') return [];
  var r = await ctx.users.membrosDoApp();
  return Array.isArray(r) ? r : [];
}

// Pessoas da Central: Profile ativo, mais quem entra pela membership sem Profile.
// Profile inativo fica fora mesmo com membership: foi desativado na Central.
async function _pessoasDaCentral(ctx) {
  var r = await _lerTodos(ctx.models.Profile, {});
  var temProfile = {};
  var lista = [];
  for (var i = 0; i < r.itens.length; i++) {
    var p = r.itens[i];
    temProfile[String(p.id)] = true;
    if (p.active === true) lista.push({ id: String(p.id), name: typeof p.name === 'string' ? p.name : '' });
  }
  var plat = await _membrosDaPlataforma(ctx);
  for (var j = 0; j < plat.length; j++) {
    var m = plat[j];
    if (!m || typeof m.id !== 'string' || temProfile[m.id]) continue;
    lista.push({ id: m.id, name: typeof m.name === 'string' ? m.name : '' });
  }
  lista.sort(function (a, b) { return a.name.localeCompare(b.name, 'pt-BR'); });
  return { lista: lista, completo: r.completo };
}

// Últimas mudanças de papel, da mais nova para a mais velha, só campos conhecidos.
function _historico(h, extra) {
  var lista = Array.isArray(h) ? h.slice(-50) : [];
  if (extra) lista = lista.concat([extra]).slice(-50);
  var out = [];
  for (var i = lista.length - 1; i >= 0; i--) {
    var x = lista[i];
    if (!x || typeof x !== 'object') continue;
    out.push({ autor_id: String(x.autor_id || ''), antes: String(x.antes || ''), depois: String(x.depois || ''), em: String(x.em || '') });
  }
  return out;
}

// Quem tem acesso e com que papel: Profile ativo (papel dele) e membro da plataforma sem Profile (leitor).
// Profile inativo fica fora. Lança se a plataforma falhar.
async function _acessos(ctx) {
  var r = await _lerTodos(ctx.models.Profile, {});
  var temProfile = {};
  var itens = [];
  for (var i = 0; i < r.itens.length; i++) {
    var p = r.itens[i];
    temProfile[String(p.id)] = true;
    if (p.active !== true) continue;
    itens.push({ id: String(p.id), name: typeof p.name === 'string' ? p.name : '', papel: _papel(p.role), tem_cadastro: true, historico: _historico(p.historico_papel) });
  }
  var plat = await _membrosDaPlataforma(ctx);
  for (var j = 0; j < plat.length; j++) {
    var m = plat[j];
    if (!m || typeof m.id !== 'string' || temProfile[m.id]) continue;
    itens.push({ id: m.id, name: typeof m.name === 'string' ? m.name : '', papel: 'leitor', tem_cadastro: false, historico: [] });
  }
  itens.sort(function (a, b) { return a.name.localeCompare(b.name, 'pt-BR'); });
  return { itens: itens, completo: r.completo };
}

// Responsável: vazio, um Profile ativo da Central, ou membro da Central sem Profile.
async function _responsavel(ctx, v) {
  if (v === undefined) return { valor: undefined };
  if (v === null || v === '') return { valor: null };
  if (typeof v !== 'string' || v.length > 100) return { erro: 'Responsável inválido.' };
  var p = await ctx.models.Profile.findById(v);
  if (p) {
    if (p.active !== true || String(p.id) !== v) return { erro: 'Responsável não é membro ativo da Central.' };
    return { valor: v };
  }
  var plat;
  try {
    plat = await _membrosDaPlataforma(ctx);
  } catch (e) {
    return { falha: true };
  }
  for (var i = 0; i < plat.length; i++) {
    if (plat[i] && plat[i].id === v) return { valor: v };
  }
  return { erro: 'Responsável não é membro ativo da Central.' };
}

// Próximo passo gravado, sempre na mesma ordem de campos (o jsonb reordena as chaves).
function _passoPublico(p) {
  if (!p || typeof p !== 'object' || typeof p.texto !== 'string') return null;
  return {
    texto: p.texto,
    responsavel_id: typeof p.responsavel_id === 'string' ? p.responsavel_id : null,
    data: typeof p.data === 'string' ? p.data : null,
  };
}

// Próximo passo: { texto (1–280), responsavel_id?, data? } ou null para limpar.
// Quem faz segue a regra do responsável; quem já estava no passo continua aceito (`atual`).
// Devolve { valor }, { erro } ou { falha } se a plataforma não respondeu.
async function _proximoPasso(ctx, v, atual) {
  if (v === undefined) return { valor: undefined };
  if (v === null) return { valor: null };
  if (typeof v !== 'object' || Array.isArray(v)) return { erro: 'Próximo passo inválido.' };
  var t = _texto(v.texto, 'Próximo passo', LIMITE.proximo_passo, false);
  if (t.erro) return { erro: t.erro };
  if (t.valor == null) return { erro: 'Descreva o próximo passo.' };
  var d = _prazo(v.data);
  if (d.erro) return { erro: 'Data do próximo passo inválida (AAAA-MM-DD).' };
  var quem = v.responsavel_id === '' ? null : v.responsavel_id;
  var r;
  if (quem != null && atual && atual.responsavel_id === quem) r = { valor: quem };
  else r = await _responsavel(ctx, quem);
  if (r.falha) return { falha: true };
  if (r.erro) return { erro: 'Quem faz o próximo passo não é membro ativo da Central.' };
  return { valor: { texto: t.valor, responsavel_id: r.valor == null ? null : r.valor, data: d.valor == null ? null : d.valor } };
}

// Apoios: lista de ids de pessoas da Central, sem repetir e sem o responsável, até APOIOS_MAX.
// `jaEram`: quem já é apoio do cartão continua aceito mesmo sem acesso ativo (não se reatribui,
// só se mantém o rótulo). Pessoa nova tem de ser Profile ativo ou membro da plataforma.
// Devolve { valor } (ordenado), { erro } ou { falha } se a plataforma não respondeu.
async function _apoios(ctx, v, responsavelId, jaEram) {
  if (v === undefined) return { valor: undefined };
  if (v === null) return { valor: [] };
  if (!Array.isArray(v)) return { erro: 'Apoios devem ser uma lista.' };
  if (v.length > APOIOS_MAX) return { erro: 'No máximo ' + APOIOS_MAX + ' apoios.' };
  var vistos = {};
  var antigos = {};
  for (var a = 0; a < (jaEram || []).length; a++) antigos[jaEram[a]] = true;
  var plat = null;
  for (var i = 0; i < v.length; i++) {
    var id = v[i];
    if (typeof id !== 'string' || id.length < 1 || id.length > 100) return { erro: 'Apoio inválido.' };
    if (vistos[id]) return { erro: 'Apoio repetido.' };
    vistos[id] = true;
    if (responsavelId && id === responsavelId) return { erro: 'O responsável não entra como apoio.' };
    if (antigos[id]) continue;
    var p = await ctx.models.Profile.findById(id);
    if (p) {
      if (p.active !== true || String(p.id) !== id) return { erro: 'Apoio não é membro ativo da Central.' };
      continue;
    }
    if (plat === null) {
      try {
        plat = await _membrosDaPlataforma(ctx);
      } catch (e) {
        return { falha: true };
      }
    }
    var achou = false;
    for (var j = 0; j < plat.length; j++) if (plat[j] && plat[j].id === id) achou = true;
    if (!achou) return { erro: 'Apoio não é membro ativo da Central.' };
  }
  return { valor: Object.keys(vistos).sort() };
}

function _listaApoios(c) {
  var l = Array.isArray(c.apoios_ids) ? c.apoios_ids : [];
  var out = [];
  for (var i = 0; i < l.length; i++) if (typeof l[i] === 'string') out.push(l[i]);
  return out;
}

// Vínculos gravados, sempre na mesma ordem de campos (o jsonb reordena as chaves).
// Tipo fora da lista fica de fora; link que não é https:// não chega à tela.
function _vinculosPublicos(l) {
  var out = [];
  for (var i = 0; i < (Array.isArray(l) ? l.length : 0); i++) {
    var v = l[i];
    if (!v || typeof v !== 'object' || TIPOS_VINCULO.indexOf(v.tipo) < 0) continue;
    out.push({
      id: typeof v.id === 'string' ? v.id : '',
      tipo: v.tipo,
      codigo: typeof v.codigo === 'string' ? v.codigo : null,
      url: typeof v.url === 'string' && v.url.indexOf('https://') === 0 ? v.url : null,
      principal: v.principal === true,
    });
  }
  return out;
}

// Vínculos: a lista inteira, até VINCULOS_MAX, na ordem em que veio. Cada um tem tipo e link https;
// o do Kanban Dev tem código no lugar do link, porque o cartão de lá não tem endereço próprio.
// Não repete tipo + código (ou tipo + link, sem código). Um é o principal: sem escolha, o primeiro.
// O id é do servidor: só se mantém o que já era do cartão (`atuais`).
// A Central só guarda o endereço; não lê nem grava na origem.
function _vinculos(ctx, v, atuais) {
  if (v === undefined) return { valor: undefined };
  if (v === null) return { valor: [] };
  if (!Array.isArray(v)) return { erro: 'Vínculos devem ser uma lista.' };
  if (v.length > VINCULOS_MAX) return { erro: 'No máximo ' + VINCULOS_MAX + ' vínculos.' };
  var livres = {};
  for (var a = 0; a < atuais.length; a++) if (atuais[a].id) livres['id:' + atuais[a].id] = true;
  var vistos = {};
  var temPrincipal = false;
  var out = [];
  for (var i = 0; i < v.length; i++) {
    var x = v[i];
    var nome = 'Vínculo ' + (i + 1);
    if (!x || typeof x !== 'object' || Array.isArray(x)) return { erro: nome + ' inválido.' };
    if (TIPOS_VINCULO.indexOf(x.tipo) < 0) return { erro: nome + ': escolha o tipo.' };
    var cod = _texto(x.codigo, 'código', LIMITE.vinculo_codigo, false);
    if (cod.erro) return { erro: nome + ': ' + cod.erro };
    var u = _url(x.url);
    if (u.erro) return { erro: nome + ': ' + u.erro.replace('Referência', 'o link') };
    if (x.tipo === 'dev' && cod.valor == null) return { erro: nome + ': informe o código do Kanban Dev.' };
    // Documento da Central: o código é o id do documento, e o link vem da rota de documentos, que confere a permissão.
    var docDaCentral = x.tipo === 'documento' && cod.valor != null && u.valor == null;
    if (docDaCentral && !ID_DOC.test(cod.valor)) return { erro: nome + ': documento inválido.' };
    if (x.tipo !== 'dev' && !docDaCentral && u.valor == null) return { erro: nome + ': informe o link.' };
    if (x.principal !== undefined && typeof x.principal !== 'boolean') return { erro: nome + ': principal inválido.' };
    var marca = x.tipo + (cod.valor == null ? ' link ' + u.valor : ' código ' + cod.valor.toLowerCase());
    if (vistos[marca]) return { erro: nome + ': repetido neste cartão.' };
    vistos[marca] = true;
    if (x.principal && temPrincipal) return { erro: 'Só um vínculo pode ser o principal.' };
    if (x.principal) temPrincipal = true;
    var id = typeof x.id === 'string' && livres['id:' + x.id] ? x.id : ctx.randomUUID();
    livres['id:' + id] = false;
    out.push({ id: id, tipo: x.tipo, codigo: cod.valor == null ? null : cod.valor, url: u.valor == null ? null : u.valor, principal: x.principal === true });
  }
  if (out.length && !temPrincipal) out[0].principal = true;
  return { valor: out };
}

// Lê TODAS as linhas do filtro, de 500 em 500. `completo: false` se bater no teto de lotes.
async function _lerTodos(Model, filtro) {
  var vistos = {};
  var itens = [];
  for (var lote = 0; lote < TETO_LOTES; lote++) {
    var f = { limit: LOTE, offset: lote * LOTE };
    for (var k in filtro) {
      if (Object.prototype.hasOwnProperty.call(filtro, k)) f[k] = filtro[k];
    }
    var linhas = (await Model.findMany(f)) || [];
    for (var i = 0; i < linhas.length; i++) {
      var id = String(linhas[i].id);
      if (!vistos[id]) {
        vistos[id] = true;
        itens.push(linhas[i]);
      }
    }
    if (linhas.length < LOTE) return { itens: itens, completo: true };
  }
  return { itens: itens, completo: false };
}

function _vencido(c, hoje) {
  return !!c.prazo && c.prazo < hoje && c.status !== 'concluido' && c.arquivado !== true;
}

// O que a tela recebe, campo a campo.
function _publico(c, hoje) {
  return {
    id: c.id,
    titulo: c.titulo,
    descricao: c.descricao == null ? null : c.descricao,
    status: c.status,
    responsavel_id: c.responsavel_id == null ? null : c.responsavel_id,
    apoios_ids: _listaApoios(c),
    proximo_passo: _passoPublico(c.proximo_passo),
    evidencia: typeof c.evidencia === 'string' && c.evidencia ? c.evidencia : null,
    marco: MARCOS.indexOf(c.marco) >= 0 ? c.marco : null,
    // Concluído sem evidência: veio de antes da regra (ou de fora dela) e fica para revisar.
    legado_a_revisar: c.status === 'concluido' && !(typeof c.evidencia === 'string' && c.evidencia),
    prazo: c.prazo == null ? null : c.prazo,
    origem_tipo: c.origem_tipo == null ? null : c.origem_tipo,
    origem_texto: c.origem_texto == null ? null : c.origem_texto,
    referencia_url: c.referencia_url == null ? null : c.referencia_url,
    vinculos: _vinculosPublicos(c.vinculos),
    decisao: c.decisao == null ? null : c.decisao,
    criado_por: c.criado_por,
    criado_em: c.criado_em,
    alterado_por: c.alterado_por,
    alterado_em: c.alterado_em,
    concluido_em: c.concluido_em == null ? null : c.concluido_em,
    arquivado: c.arquivado === true,
    arquivado_em: c.arquivado_em == null ? null : c.arquivado_em,
    versao: c.versao,
    vencido: _vencido(c, hoje),
  };
}

// Histórico: se falhar, o cartão continua salvo e a resposta avisa.
async function _evento(ctx, cartaoId, tipo, antes, depois, autorId, em) {
  try {
    var E = ctx.models.CartaoEvento;
    if (!E) return false;
    await E.create({
      id: ctx.randomUUID(),
      cartao_id: cartaoId,
      tipo: tipo,
      antes: antes,
      depois: depois,
      autor_id: autorId,
      em: em,
    });
    return true;
  } catch (e) {
    return false;
  }
}

function _idParam(ctx) {
  var id = ctx.params && ctx.params.id;
  return typeof id === 'string' && id.length > 0 && id.length <= 100 ? id : null;
}

// Registro de marketing, campo a campo (o que a tela recebe).
function _mktPublico(r) {
  return {
    id: r.id,
    titulo: r.titulo,
    descricao: r.descricao == null ? null : r.descricao,
    status: r.status,
    responsavel_id: r.responsavel_id == null ? null : r.responsavel_id,
    data_referencia: r.data_referencia == null ? null : r.data_referencia,
    criado_por: r.criado_por,
    criado_em: r.criado_em,
    alterado_por: r.alterado_por,
    alterado_em: r.alterado_em,
    versao: r.versao,
  };
}

async function _mktOuNada(ctx, id) {
  var r = await ctx.models.RegistroMarketing.findById(id);
  if (!r || String(r.id) !== id || typeof r.titulo !== 'string') return null;
  return r;
}

async function _cartaoOuNada(ctx, id) {
  var c = await ctx.models.Cartao.findById(id);
  if (!c || String(c.id) !== id || typeof c.titulo !== 'string') return null;
  return c;
}

// Chama uma rota de leitura de outra fonte com o JWT de quem consulta.
async function _consultarFonte(ctx, caminho) {
  if (typeof ctx.fetch !== 'function') return { motivo: 'fonte_nao_configurada' };
  var auth = ctx.headers && typeof ctx.headers.authorization === 'string' ? ctx.headers.authorization : '';
  if (!auth) return { motivo: 'sem_permissao' };
  var res;
  try {
    res = await ctx.fetch('https://api.arara-tech.com' + caminho, { method: 'GET', headers: { authorization: auth, accept: 'application/json' } });
  } catch (e) {
    var msg = String((e && e.message) || e);
    return { motivo: /allowlist|ALLOWLIST/.test(msg) ? 'fonte_nao_configurada' : 'falha_leitura' };
  }
  if (!res || typeof res.status !== 'number') return { motivo: 'falha_leitura' };
  if (res.status === 401 || res.status === 403) return { motivo: 'sem_permissao' };
  if (res.status === 404) return { motivo: 'fonte_nao_configurada' };
  if (res.status < 200 || res.status >= 300 || res.truncated) return { motivo: 'falha_leitura' };
  var corpo;
  try {
    corpo = JSON.parse(res.body);
  } catch (e) {
    return { motivo: 'falha_leitura' };
  }
  if (!corpo || corpo.complete !== true) return { motivo: 'leitura_incompleta' };
  return { corpo: corpo };
}
function _estadoDaFonte(motivo) {
  if (motivo === 'sem_permissao') return 'sem_permissao';
  if (motivo === 'fonte_nao_configurada') return 'sem_configuracao';
  return 'erro';
}

// Números que abrem a lista: rótulo e universo valem para o Resumo e para a lista (GET /lista).
var UNIV_T = 'Quadro suporte, sem arquivados';
var UNIV_D = 'Quadro Kanban Dev, fora de aplicado no cliente, descartado e fechado';
var LISTAVEIS = {
  'tickets.ativos': { label: 'Ativos agora', tipo: 'agora', unit: 'tickets',
    universo: UNIV_T + '; status novos chamados, triagem, em atendimento, em teste, aguardando cliente, pendência suporte e pendência dev' },
  'tickets.sem_responsavel': { label: 'Ativos sem responsável', tipo: 'agora', unit: 'tickets',
    universo: 'Dentro de "Ativos agora", os que não têm responsável' },
  'tickets.criados_periodo': { label: 'Criados no período', tipo: 'periodo', unit: 'tickets',
    universo: UNIV_T + '; data de criação (fuso de São Paulo) no período, qualquer status' },
  'dev.ativos': { label: 'Ativos agora', tipo: 'agora', unit: 'cartões', universo: UNIV_D },
  'dev.sem_responsavel': { label: 'Ativos sem responsável', tipo: 'agora', unit: 'cartões',
    universo: 'Dentro de "Ativos agora", os que não têm responsável' },
  'dev.previsao_vencida': { label: 'Previsão vencida', tipo: 'agora', unit: 'cartões',
    universo: 'Dentro de "Ativos agora", os com previsão de entrega anterior a hoje (fuso de São Paulo). Os sem data ficam fora. O filtro "Vencido" do Kanban Dev também usa o SLA e pode dar outro total' },
  'marketing.criados_periodo': { label: 'Registros de referência no período', tipo: 'periodo', unit: 'registros',
    universo: 'Registros de marketing da Central com data de referência no período, em qualquer status; sem data de referência, vale o dia da criação (fuso de São Paulo)' },
  'marketing.nao_concluidos': { label: 'Não concluídos', tipo: 'agora', unit: 'registros',
    universo: 'Registros de marketing da Central com status Planejado ou Em andamento' },
  'kanban.para_decidir': { label: 'Para decidir', tipo: 'agora', unit: 'cartões', universo: 'Cartões não arquivados com status Para decidir' },
  'kanban.em_andamento': { label: 'Em andamento', tipo: 'agora', unit: 'cartões', universo: 'Cartões não arquivados com status Em andamento' },
  'kanban.aguardando': { label: 'Aguardando', tipo: 'agora', unit: 'cartões', universo: 'Cartões não arquivados com status Aguardando' },
  'kanban.concluidos_periodo': { label: 'Concluídos no período', tipo: 'periodo', unit: 'cartões',
    universo: 'Cartões não arquivados concluídos com data de conclusão (fuso de São Paulo) no período' },
  'kanban.vencidos': { label: 'Vencidos não concluídos', tipo: 'agora', unit: 'cartões',
    universo: 'Cartões não arquivados com prazo anterior a hoje e status diferente de Concluído' },
};

// Mês pedido (AAAA-MM; vazio = o corrente em São Paulo). Devolve { mes, inicio, fim } com fim exclusivo, ou { erro }.
function _periodo(v, hoje) {
  var mes = hoje.slice(0, 7);
  if (v !== undefined && v !== '') {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}$/.test(v)) return { erro: 'Período deve ser AAAA-MM.' };
    var am = Number(v.slice(0, 4));
    var mm = Number(v.slice(5, 7));
    if (am < 2000 || am > 2100 || mm < 1 || mm > 12) return { erro: 'Período inválido.' };
    mes = v;
  }
  var ano = Number(mes.slice(0, 4));
  var m = Number(mes.slice(5, 7));
  return { mes: mes, inicio: mes + '-01', fim: (m === 12 ? ano + 1 + '-01' : ano + '-' + (m + 1 < 10 ? '0' : '') + (m + 1)) + '-01' };
}

// O cartão entra neste número? A mesma regra conta no Resumo e monta a lista.
function _cartaoNoIndicador(c, key, per, hoje) {
  if (c.arquivado === true) return false;
  if (key === 'kanban.vencidos') return _vencido(c, hoje);
  if (key === 'kanban.concluidos_periodo') {
    if (c.status !== 'concluido' || !c.concluido_em) return false;
    var dt = new Date(c.concluido_em);
    if (isNaN(dt.getTime())) return false;
    var dia = _dataSP(dt);
    return dia >= per.inicio && dia < per.fim;
  }
  return 'kanban.' + c.status === key;
}

// Idem para o registro de marketing. Mês a que ele se refere; sem a data, vale o dia da criação (SP).
function _mktNoIndicador(reg, key, per) {
  if (typeof reg.titulo !== 'string') return false;
  if (key === 'marketing.nao_concluidos') return reg.status === 'planejado' || reg.status === 'em_andamento';
  var diaR = null;
  if (typeof reg.data_referencia === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(reg.data_referencia)) {
    diaR = reg.data_referencia;
  } else {
    var dc = new Date(reg.criado_em);
    if (!isNaN(dc.getTime())) diaR = _dataSP(dc);
  }
  return !!diaR && diaR >= per.inicio && diaR < per.fim;
}

// ---------- Documentos ----------

// Quem vê: documento da equipe, todo mundo da Central; restrito, só o dono e os admins.
function _podeVerDoc(g, d) {
  return d.visibilidade !== 'restrito' || d.dono_id === g.pessoa.id || g.pessoa.role === 'admin';
}

// Documento pelo id, só se a pessoa pode ver. Sem acesso e inexistente dão o mesmo `null` (404 igual).
async function _docOuNada(ctx, g, id) {
  var d = await ctx.models.Documento.findById(id);
  if (!d || String(d.id) !== id || typeof d.titulo !== 'string') return null;
  return _podeVerDoc(g, d) ? d : null;
}

function _versaoPublica(v) {
  return {
    id: typeof v.id === 'string' ? v.id : '',
    nome: typeof v.nome === 'string' ? v.nome : '',
    url: typeof v.url === 'string' && v.url.indexOf('https://') === 0 ? v.url : null,
    autor_id: typeof v.autor_id === 'string' ? v.autor_id : null,
    em: typeof v.em === 'string' ? v.em : null,
  };
}

function _versoesDe(d) {
  var out = [];
  var l = Array.isArray(d.versoes) ? d.versoes : [];
  for (var i = 0; i < l.length; i++) if (l[i] && typeof l[i] === 'object') out.push(_versaoPublica(l[i]));
  return out;
}

// O que a tela recebe, campo a campo. `completo` traz todas as versões (da mais nova para a mais antiga).
function _docPublico(d, completo) {
  var versoes = _versoesDe(d);
  var vigente = null;
  for (var i = 0; i < versoes.length; i++) if (versoes[i].id === d.vigente_id) vigente = versoes[i];
  var o = {
    id: d.id,
    titulo: d.titulo,
    tipo: TIPOS_DOC.indexOf(d.tipo) >= 0 ? d.tipo : 'outro',
    dono_id: typeof d.dono_id === 'string' ? d.dono_id : null,
    visibilidade: d.visibilidade === 'restrito' ? 'restrito' : 'equipe',
    vigente: vigente,
    total_versoes: versoes.length,
    criado_por: d.criado_por,
    criado_em: d.criado_em,
    alterado_por: d.alterado_por,
    alterado_em: d.alterado_em,
    versao: d.versao,
  };
  if (completo) o.versoes = versoes.slice().reverse();
  return o;
}

// Versão nova: nome (1 a 120, numa linha) e link https. Devolve { valor } ou { erro }.
function _versaoNova(ctx, v, autorId, agora, existentes) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { erro: 'Informe o nome e o link da versão.' };
  var nome = _texto(v.nome, 'Nome da versão', LIMITE.versao_nome, false);
  if (nome.erro) return { erro: nome.erro };
  if (nome.valor == null) return { erro: 'Informe o nome da versão.' };
  var u = _url(v.url);
  if (u.erro) return { erro: u.erro.replace('Referência', 'O link') };
  if (u.valor == null) return { erro: 'Informe o link da versão.' };
  for (var i = 0; i < existentes.length; i++) {
    if (existentes[i] && existentes[i].url === u.valor) return { erro: 'Este link já é uma versão deste documento.' };
  }
  return { valor: { id: ctx.randomUUID(), nome: nome.valor, url: u.valor, autor_id: autorId, em: agora } };
}
