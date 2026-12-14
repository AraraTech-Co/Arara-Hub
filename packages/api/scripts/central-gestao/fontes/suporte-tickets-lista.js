/**
 * GET /tickets/lista-gestao?indicador=dev.ativos&mes=AAAA-MM&offset=0 — os registros por trás de um número da
 * Central de Gestão. Só lê. 50 por página, com `total` e `proximo_offset`.
 * Indicadores: tickets.ativos, tickets.sem_responsavel, tickets.criados_periodo (pede `mes`), dev.ativos,
 * dev.sem_responsavel e dev.previsao_vencida. Conta com a mesma regra de GET /tickets/resumo-gestao.
 * Cada linha: tipo, id, codigo, titulo, status_nome, responsavel (só o nome), previsao, criado_em, atualizado_em e url.
 * Se a leitura não terminar, `complete: false`, sem lista. Nível mínimo: suporte.
 */
async function handler(ctx) {
  var T = ctx.models && ctx.models.Ticket;
  if (!T) return ctx.reply.status(503).send({ success: false, error: "Model Ticket missing" });
  var PAGINA = 50;
  var SITE = "https://suporte.arara-tech.com/admin/";
  var INDICADORES = ["tickets.ativos", "tickets.sem_responsavel", "tickets.criados_periodo", "dev.ativos", "dev.sem_responsavel", "dev.previsao_vencida"];
  var q = ctx.query || {};
  var indicador = q.indicador;
  if (typeof indicador !== "string" || INDICADORES.indexOf(indicador) < 0) {
    return ctx.reply.status(400).send({ success: false, error: "Indicador inválido" });
  }
  var mes = null;
  if (indicador === "tickets.criados_periodo") {
    mes = q.mes;
    if (typeof mes !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) {
      return ctx.reply.status(400).send({ success: false, error: "mes deve ser AAAA-MM" });
    }
  }
  var offset = 0;
  if (q.offset !== undefined && q.offset !== "") {
    if (typeof q.offset !== "string" || !/^\d{1,6}$/.test(q.offset)) return ctx.reply.status(400).send({ success: false, error: "offset inválido" });
    offset = Number(q.offset);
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

  // Nomes iguais aos da tela do portal (lib/ticket-status.ts e lib/kanban-dev.ts).
  var NOMES = {
    tck: {
      novos_chamados: "Backlog", triagem: "Em Triagem", pendencia_suporte: "Pendência", pendencia_dev: "Pendência DEV",
      em_atendimento: "Em Atendimento", em_teste: "Teste e Homologação", aguardando_cliente: "Pendência — Cliente",
      resolvido: "Resolvido", resolvido_com_manual: "Resolvido c/ Manual", resolvido_sem_manual: "Resolvido s/ Manual",
      post_mortem: "Post-Mortem", cancelado: "Cancelado", fechado: "Fechado", acompanhamento_deploy: "Acompanhamento Deploy",
      migracao_sat_nfce: "Migração SAT/NFC-e", migracao_concluida: "Migração Concluída",
    },
    dev: {
      no_status: "Backlog", backlog: "Aguardando Início", em_desenvolvimento: "Em Desenvolvimento", pausado: "Pausado",
      desenvolvimento_finalizado: "Dev Finalizado", pronto_para_teste: "Pronto para Teste", em_testes: "Em Testes",
      teste_reprovado: "Teste Reprovado", teste_aprovado: "Teste Aprovado", aplicado_no_cliente: "Aplicado no Cliente",
      descartado: "Descartado",
    },
  };

  function tipoDe(t) { return String(t.quadro || "suporte") === "dev" ? "dev" : "tck"; }
  function zeros(n, casas) { var s = String(n); while (s.length < casas) s = "0" + s; return s; }
  // Cartão Dev antigo, sem número próprio, aparece no quadro como DEV- mais o número do chamado.
  function codigoDe(t) {
    var n = String(t.ticket_number || "").trim();
    if (tipoDe(t) === "tck") return n || null;
    var d = String(t.dev_ticket_number || "").trim();
    if (d) return d;
    if (n.indexOf("DEV-") === 0) return n;
    var m = n.match(/(\d+)\s*$/);
    return m ? "DEV-" + zeros(parseInt(m[1], 10), 5) : (n || null);
  }

  var pessoas = {};
  async function nomeDe(quem) {
    var P = ctx.models.Profile;
    if (!pessoas[quem]) {
      pessoas[quem] = (async function () {
        var p = await P.findById(quem);
        if (!p) p = ((await P.findMany({ user_id: quem, limit: 1 })) || [])[0];
        return (p && (p.full_name || p.fullName || p.name)) || "Responsável não identificado";
      })().catch(function () { return "Responsável não identificado"; });
    }
    return pessoas[quem];
  }

  var todos = await lerTickets();
  if (!todos) return ctx.reply.send({ indicador: indicador, complete: false });
  var hoje = diaSP(Date.now());
  var achados = todos.filter(function (t) { return noIndicador(t, indicador, mes, hoje); });
  function instante(v) { var n = new Date(v || "").getTime(); return isNaN(n) ? 0 : n; }
  function criado(t) { return t.created_at || t.createdAt || null; }
  function mudou(t) { return t.updated_at || t.updatedAt || null; }
  // Previsão mais antiga primeiro; criados, o mais novo; nos demais, o que mudou por último. O id desempata.
  achados.sort(function (a, b) {
    var d = 0;
    if (indicador === "dev.previsao_vencida") d = diaPrevisto(a) < diaPrevisto(b) ? -1 : diaPrevisto(a) > diaPrevisto(b) ? 1 : 0;
    else if (indicador === "tickets.criados_periodo") d = instante(criado(b)) - instante(criado(a));
    else d = instante(mudou(b)) - instante(mudou(a));
    return d || (String(a.id) < String(b.id) ? -1 : 1);
  });
  async function linha(t) {
    var tipo = tipoDe(t);
    var id = String(t.id);
    var st = String(t.status || (tipo === "dev" ? "no_status" : "novos_chamados"));
    var quem = t.assigned_to || t.assignedTo;
    return {
      tipo: tipo,
      id: id,
      codigo: codigoDe(t),
      titulo: typeof t.title === "string" ? t.title : "",
      status_nome: NOMES[tipo][st] || st,
      responsavel: quem ? await nomeDe(String(quem)) : null,
      previsao: tipo === "dev" ? diaPrevisto(t) || null : null,
      criado_em: criado(t),
      atualizado_em: mudou(t),
      url: SITE + (tipo === "dev" ? "kanban-dev/?cardId=" : "tickets/view/?id=") + encodeURIComponent(id),
    };
  }
  var itens = await Promise.all(achados.slice(offset, offset + PAGINA).map(linha));
  return ctx.reply.send({
    indicador: indicador,
    mes: mes,
    complete: true,
    total: achados.length,
    proximo_offset: offset + PAGINA < achados.length ? offset + PAGINA : null,
    itens: itens,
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
  if (eu.nivel < _gsRANK["support"]) {
    return ctx.reply.status(403).send({ success: false, error: "Sem permissão para esta operação" });
  }
  return _gsOriginal(ctx);
}
module.exports = { handler: _gsComSessao };
