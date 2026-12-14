/**
 * GET /tickets/resumo-gestao?mes=AAAA-MM — contagens para a Central de Gestão, sem devolver tickets.
 * Chamados: quadro suporte (campo `quadro` ausente ou "suporte"), sem arquivados (`is_archived === true` fora).
 *   - ativos: status em novos_chamados, triagem, em_atendimento, em_teste, aguardando_cliente,
 *     pendencia_suporte, pendencia_dev;
 *   - sem_responsavel: ativos sem `assigned_to`/`assignedTo`;
 *   - criados_no_mes: `created_at` (data local de São Paulo) dentro do mês, qualquer status.
 * Kanban Dev (`dev`): quadro dev, fora de aplicado, descartado e fechado. Só de suporte para cima; abaixo, `null`.
 *   - previsao_vencida: `previsao_entrega` anterior a hoje (São Paulo); sem_previsao: os sem data.
 * Lê TODOS os tickets de 500 em 500 (limit/offset). Se não terminar a leitura, `complete: false`, sem números.
 * Mesmo nível mínimo de GET /tickets (user), pela guarda de sessão do portal.
 * A lista de cada número sai de GET /tickets/lista-gestao, com a mesma regra.
 */
async function handler(ctx) {
  var T = ctx.models && ctx.models.Ticket;
  if (!T) return ctx.reply.status(503).send({ success: false, error: "Model Ticket missing" });
  var mes = (ctx.query || {}).mes;
  if (typeof mes !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) {
    return ctx.reply.status(400).send({ success: false, error: "mes deve ser AAAA-MM" });
  }
  // ── Regra dos indicadores: este bloco é igual em suporte-tickets-resumo.js e suporte-tickets-lista.js ──
  var ATIVOS = ["novos_chamados", "triagem", "em_atendimento", "em_teste", "aguardando_cliente", "pendencia_suporte", "pendencia_dev"];
  var DEV_FORA = ["aplicado_no_cliente", "descartado", "fechado"];
  function diaSP(v) {
    var d = new Date(v);
    if (isNaN(d.getTime())) return "";
    var p = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d);
    var o = {};
    for (var i = 0; i < p.length; i++) o[p[i].type] = p[i].value;
    return o.year + "-" + o.month + "-" + o.day;
  }
  // Dia escrito na previsão (com ou sem hora), como o quadro lê. Vazio quando não há data.
  function diaPrevisto(t) {
    var m = String(t.previsao_entrega || "").match(/^\d{4}-\d{2}-\d{2}/);
    return m ? m[0] : "";
  }
  function noIndicador(t, indicador, mes, hoje) {
    var quadro = String(t.quadro || "suporte");
    var status = String(t.status || "");
    var semPessoa = !(t.assigned_to || t.assignedTo);
    if (indicador.indexOf("dev.") === 0) {
      if (quadro !== "dev" || DEV_FORA.indexOf(status) >= 0) return false;
      if (indicador === "dev.sem_responsavel") return semPessoa;
      if (indicador === "dev.previsao_vencida") return !!diaPrevisto(t) && diaPrevisto(t) < hoje;
      if (indicador === "dev.sem_previsao") return !diaPrevisto(t);
      return indicador === "dev.ativos";
    }
    if (quadro !== "suporte" || t.is_archived === true) return false;
    if (indicador === "tickets.criados_periodo") {
      var c = t.created_at || t.createdAt;
      return !!c && diaSP(c).slice(0, 7) === mes;
    }
    if (ATIVOS.indexOf(status) < 0) return false;
    if (indicador === "tickets.sem_responsavel") return semPessoa;
    return indicador === "tickets.ativos";
  }
  // Todos os registros, de 500 em 500. `null` se a leitura não terminar.
  async function lerTickets() {
    var LOTE = 500;
    var TETO = 40;
    var vistos = {};
    var itens = [];
    for (var l = 0; l < TETO; l++) {
      var linhas = (await T.findMany({ limit: LOTE, offset: l * LOTE })) || [];
      for (var j = 0; j < linhas.length; j++) {
        var id = String(linhas[j].id);
        if (!vistos[id]) { vistos[id] = true; itens.push(linhas[j]); }
      }
      if (linhas.length < LOTE) return itens;
    }
    return null;
  }
  // ── Fim da regra dos indicadores ──
  var itens = await lerTickets();
  if (!itens) return ctx.reply.send({ mes: mes, complete: false });
  var hoje = diaSP(Date.now());
  function contar(indicador) {
    var n = 0;
    for (var k = 0; k < itens.length; k++) if (noIndicador(itens[k], indicador, mes, hoje)) n += 1;
    return n;
  }
  var eu = await _gsEuSou(ctx);
  var veDev = !!eu && eu.nivel >= _gsRANK["support"];
  return ctx.reply.send({
    mes: mes,
    complete: true,
    ativos: contar("tickets.ativos"),
    sem_responsavel: contar("tickets.sem_responsavel"),
    criados_no_mes: contar("tickets.criados_periodo"),
    dev: veDev ? {
      ativos: contar("dev.ativos"),
      sem_responsavel: contar("dev.sem_responsavel"),
      previsao_vencida: contar("dev.previsao_vencida"),
      sem_previsao: contar("dev.sem_previsao"),
    } : null,
  });
}

// ── Guarda de sessão (scripts/guarda-sessao.py) ──
// Nada responde sem pessoa identificada. A identidade vem do JWT (`ctx.user`)
// ou da sessão do portal (`x-portal-sessao`); sem nenhuma das duas, 401.
// Chave de API de app não carrega pessoa, então não identifica ninguém.
// Membro desativado (`active: false` no Profile) recebe 403 em toda rota.
async function _gsSessao(ctx) {
  try {
    var h = (ctx.headers && (ctx.headers["x-portal-sessao"] || ctx.headers["X-Portal-Sessao"])) || "";
    var partes = String(h).split(".");
    if (partes.length !== 2 || !partes[0] || !partes[1]) return null;
    var S = ctx.models && ctx.models.Sessao;
    if (!S) return null;
    var linha = await S.findById("ses_" + partes[0]);
    if (!linha || linha.revogada === true) return null;
    if (String(linha.verificador || "") !== partes[1]) return null;
    if (linha.expira_em && new Date(linha.expira_em).getTime() < Date.now()) return null;
    return linha.user_id || null;
  } catch (e) { return null; }
}
var _gsRANK = { user: 10, support: 20, developer: 30, admin: 40 };
var _gsAPELIDOS = { master: "admin", gerente: "admin", member: "support", agent: "support", vendedor: "user" };
function _gsCanonico(cru) {
  var v = String(cru || "").trim().toLowerCase();
  return _gsRANK[v] !== undefined ? v : (_gsAPELIDOS[v] || "");
}
async function _gsEuSou(ctx) {
  var u = ctx.user || {};
  var quem = u.id || u.userId || (await _gsSessao(ctx));
  if (!quem) return null;
  var p = null;
  if (ctx.models && ctx.models.Profile) {
    p = await ctx.models.Profile.findById(quem).catch(function () { return null; });
  }
  return {
    id: quem,
    nivel: _gsRANK[_gsCanonico(p ? p.role : "")] || 0,
    // Só `false` literal desativa: cadastro sem o campo é de antes dele existir.
    desativado: !!(p && p.active === false),
  };
}
var _gsOriginal = handler;
async function _gsComSessao(ctx) {
  var eu = await _gsEuSou(ctx);
  if (!eu) {
    return ctx.reply.status(401).send({ success: false, error: "Requer sessão do portal" });
  }
  if (eu.desativado) {
    return ctx.reply.status(403).send({ success: false, error: "Acesso desativado", desativado: true });
  }
  if (eu.nivel < _gsRANK["user"]) {
    return ctx.reply.status(403).send({ success: false, error: "Sem permissão para esta operação" });
  }
  return _gsOriginal(ctx);
}
module.exports = { handler: _gsComSessao };
