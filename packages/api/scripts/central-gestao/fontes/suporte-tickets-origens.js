/**
 * GET /tickets/origens?codigos=TCK001002,DEV-00194&ids=abc — situação de chamados e cartões do Kanban Dev
 * para a Central de Gestão. Só lê. Até 20 por chamada, somando códigos e ids.
 * Para cada pedido devolve `estado`: ok, nao_encontrado, ambiguo (mais de um registro com o código) ou invalido.
 * Em `ok`: tipo, id, codigo, url, status, status_nome, responsavel, prazo e atualizado_em. Nunca título, cliente ou descrição.
 * O código aceita minúscula e número sem os zeros; vale o tipo do registro: TCK é chamado, DEV é quadro dev.
 * Nível mínimo: suporte.
 */
async function handler(ctx) {
  var T = ctx.models && ctx.models.Ticket;
  if (!T) return ctx.reply.status(503).send({ success: false, error: "Model Ticket missing" });
  var MAX = 20;
  var SITE = "https://suporte.arara-tech.com/admin/";
  var q = ctx.query || {};
  function lista(v) {
    if (v === undefined || v === "") return [];
    if (typeof v !== "string") return null;
    return v.split(",").map(function (x) { return x.trim(); }).filter(function (x) { return x; });
  }
  var codigos = lista(q.codigos);
  var ids = lista(q.ids);
  if (!codigos || !ids) return ctx.reply.status(400).send({ success: false, error: "codigos e ids devem ser texto" });
  var total = codigos.length + ids.length;
  if (!total || total > MAX) return ctx.reply.status(400).send({ success: false, error: "Informe de 1 a " + MAX + " registros" });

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
  // Encerrado não tem prazo a cobrar.
  var ENCERRADOS = {
    tck: ["resolvido", "resolvido_com_manual", "resolvido_sem_manual", "cancelado", "fechado", "migracao_concluida"],
    dev: ["aplicado_no_cliente", "descartado"],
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
  async function porCodigo(cru) {
    var m = cru.toUpperCase().match(/^(TCK|DEV)-?(\d{1,9})$/);
    if (!m) return { estado: "invalido" };
    var tipo = m[1] === "DEV" ? "dev" : "tck";
    var num = parseInt(m[2], 10);
    var codigo = tipo === "dev" ? "DEV-" + zeros(num, 5) : "TCK" + zeros(num, 6);
    var filtros = tipo === "tck"
      ? [{ ticket_number: codigo }]
      : [{ dev_ticket_number: codigo }, { ticket_number: codigo }, { ticket_number: "TCK" + zeros(num, 6) }];
    var vistos = {};
    var achados = [];
    for (var f = 0; f < filtros.length; f++) {
      var linhas = (await T.findMany(Object.assign({ limit: 20 }, filtros[f]))) || [];
      for (var i = 0; i < linhas.length; i++) {
        var t = linhas[i];
        if (tipoDe(t) !== tipo || codigoDe(t) !== codigo || vistos[String(t.id)]) continue;
        vistos[String(t.id)] = true;
        achados.push(t);
      }
    }
    if (!achados.length) return { estado: "nao_encontrado" };
    return achados.length > 1 ? { estado: "ambiguo" } : { registro: achados[0] };
  }
  async function porId(id) {
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return { estado: "invalido" };
    var t = await T.findById(id);
    return t ? { registro: t } : { estado: "nao_encontrado" };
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
  // Prazo do SLA do chamado; `indisponivel` quando a leitura falha, para não parecer "sem prazo".
  async function slaDe(ticketId) {
    try {
      var l = (await ctx.models.SLATracking.findMany({ ticket_id: ticketId, limit: 20 })) || [];
      var d = l.length ? l[l.length - 1].resolution_deadline : null;
      return d ? { data: String(d), fonte: "sla" } : null;
    } catch (e) { return { data: null, fonte: "indisponivel" }; }
  }
  // Mesma ordem de lib/dev-prazo.ts: projeto → previsão; ASAP; SLA do chamado de origem; previsão.
  async function prazoDe(t, tipo) {
    var SEM = { data: null, fonte: null };
    if (ENCERRADOS[tipo].indexOf(String(t.status || "")) >= 0) return SEM;
    if (tipo === "tck") return (await slaDe(String(t.id))) || SEM;
    var prev = t.previsao_entrega ? { data: String(t.previsao_entrega), fonte: "previsao" } : SEM;
    if (String(t.projeto_id || "").trim()) return prev;
    if (t.esforco_entrega === "asap") return { data: null, fonte: "asap" };
    return (t.origem_ticket_id && (await slaDe(String(t.origem_ticket_id)))) || prev;
  }
  async function situacao(t) {
    var tipo = tipoDe(t);
    var id = String(t.id);
    var st = String(t.status || (tipo === "dev" ? "no_status" : "novos_chamados"));
    var quem = t.assigned_to || t.assignedTo;
    return {
      estado: "ok",
      tipo: tipo,
      id: id,
      codigo: codigoDe(t),
      url: SITE + (tipo === "dev" ? "kanban-dev/?cardId=" : "tickets/view/?id=") + encodeURIComponent(id),
      status: st,
      status_nome: NOMES[tipo][st] || st,
      responsavel: quem ? await nomeDe(String(quem)) : null,
      prazo: await prazoDe(t, tipo),
      atualizado_em: t.updated_at || t.updatedAt || null,
    };
  }

  var pedidos = codigos.map(function (c) { return { codigo: c }; }).concat(ids.map(function (i) { return { id: i }; }));
  async function resolver(p) {
    var a = p.codigo !== undefined ? await porCodigo(p.codigo) : await porId(p.id);
    return Object.assign({ pedido: p }, a.registro ? await situacao(a.registro) : { estado: a.estado });
  }
  // De cinco em cinco, para uma lista cheia não ocupar o banco de uma vez.
  var itens = [];
  for (var l = 0; l < pedidos.length; l += 5) {
    itens = itens.concat(await Promise.all(pedidos.slice(l, l + 5).map(resolver)));
  }
  return ctx.reply.send({ complete: true, itens: itens });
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
