#!/usr/bin/env python3
# =============================================================================
# Bloco comum das rotas do módulo `projetos` — identidade, permissão, datas,
# log e progresso.
#
# Vive num arquivo só porque a guarda de identidade não pode divergir entre
# scripts: duas cópias do mesmo trecho de autorização é como uma delas fica
# para trás numa correção. `projetos-regras.py` e `projetos-regras-fase3.py`
# importam daqui.
# =============================================================================

import json
import os
import urllib.error
import urllib.request

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def env():
    caminho = os.path.join(RAIZ, ".env.local")
    if not os.path.isfile(caminho):
        raise FileNotFoundError(caminho)
    vals = {}
    for linha in open(caminho):
        linha = linha.strip()
        if linha and not linha.startswith("#") and "=" in linha:
            k, v = linha.split("=", 1)
            vals[k.strip()] = v.strip().strip('"').strip("'")
    return vals["NEXT_PUBLIC_ARARA_API_URL"], vals["ARARA_API_KEY"]


try:
    API, KEY = env()
except FileNotFoundError:
    API, KEY = "", ""
MOD = f"{API}/v1/apps/portal-suporte/modules/projetos" if API else ""


def req(url, metodo="GET", dados=None):
    if not KEY:
        raise RuntimeError("apps/portal-suporte/.env.local ausente — use --sync-routes no monorepo")
    corpo = json.dumps(dados).encode() if dados is not None else None
    cab = {"x-api-key": KEY}
    if corpo:
        cab["Content-Type"] = "application/json"
    r = urllib.request.Request(url, data=corpo, headers=cab, method=metodo)
    try:
        with urllib.request.urlopen(r, timeout=240) as resp:
            return resp.status, json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace")[:400]


# ── Bloco injetado no topo de cada controller ────────────────────────────────
COMUM = """
async function _sessaoDoPortal(ctx) {
  try {
    var h = (ctx.headers && (ctx.headers["x-portal-sessao"] || ctx.headers["X-Portal-Sessao"])) || "";
    var partes = String(h).split(".");
    if (partes.length !== 2 || !partes[0] || !partes[1]) return null;
    var S = ctx.models.Sessao;
    if (!S) return null;
    var linha = await S.findById("ses_" + partes[0]);
    if (!linha || linha.revogada === true) return null;
    if (String(linha.verificador || "") !== partes[1]) return null;
    if (linha.expira_em && new Date(linha.expira_em).getTime() < Date.now()) return null;
    return linha.user_id || null;
  } catch (e) { return null; }
}

var _RANK = { user: 10, support: 20, developer: 30, admin: 40 };
var _APELIDOS = { master: "admin", gerente: "admin", member: "support", agent: "support", vendedor: "user" };
function _canonico(cru) {
  var v = String(cru || "").trim().toLowerCase();
  return _RANK[v] !== undefined ? v : (_APELIDOS[v] || "");
}
async function _perfilDe(ctx) {
  var u = ctx.user || {};
  var quem = u.id || u.userId || (await _sessaoDoPortal(ctx));
  if (!quem || !ctx.models || !ctx.models.Profile) return { id: quem, nivel: 99, grants: [], servico: !quem };
  var p = await ctx.models.Profile.findById(quem).catch(function () { return null; });
  var grants = (p && (p.feature_grants || p.featureGrants)) || [];
  if (!Array.isArray(grants)) grants = [];
  return { id: quem, nivel: _RANK[_canonico(p ? p.role : "")] || 0, grants: grants, servico: false };
}
// Ver o módulo: o campo "Projetos" em Editar membro, e mais nada. Decisão do
// Leonardo (30/10): "libera projetos para todos os membros, mas quem vai ter
// acesso aos projetos é na área de membros que eu decido, selecionando as
// caixas e dando permissão".
//
// A porta antiga — developer+ por cargo, ou o grant `qa` como passe — SAI. Ela
// existia só enquanto não houvesse quem marcasse as caixas, e quem marca é o
// Leonardo. Quem entrava por cargo e ainda não tem o campo marcado perde o
// módulo no deploy: é o combinado, não um efeito colateral.
//
// Quem planeja continua entrando sem o campo: o grant `planejamento` abre o
// POST e o PATCH de atividade, e sem isto a pessoa criaria atividade sem ver
// nenhuma. Planejar continua sendo outra porta, `_podePlanejar`.
// O piso do módulo: as caixas de permissão de Projetos valem a partir de
// `support`. `user` é o nível de CLIENTE no portal (e `vendedor` é apelido
// dele), e projeto interno é coisa da equipe. Adm e master entram por nível;
// abaixo de `support`, nenhuma caixa abre o módulo nem deixa planejar.
//
// O piso mora aqui e as três portas o consultam: repetido em três lugares,
// ficaria em dois na próxima correção.
function _daEquipe(eu) {
  return eu.nivel >= _RANK.support;
}
function _podeVer(eu) {
  if (eu.servico) return true;
  if (eu.nivel >= _RANK.admin) return true;
  if (!_daEquipe(eu)) return false;
  if (eu.grants.indexOf("projetos") >= 0) return true;
  return eu.grants.indexOf("planejamento") >= 0;
}
function _podePlanejar(eu) {
  if (eu.servico) return true;
  if (eu.nivel >= _RANK.admin) return true;
  if (!_daEquipe(eu)) return false;
  return eu.grants.indexOf("planejamento") >= 0;
}
function _podeMexerNoCard(eu) {
  if (eu.servico) return true;
  if (eu.nivel >= _RANK.developer) return true;
  if (!_daEquipe(eu)) return false;
  return eu.grants.indexOf("planejamento") >= 0;
}

function _agora() { return new Date().toISOString(); }
function _id(pre) {
  return pre + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// Data de CALENDÁRIO. Timestamp aqui faz o prazo de 27/08 virar dia 26 para
// quem estiver num fuso a oeste — e o portal é usado de vários lugares.
function _dataCal(v) {
  if (v === null || v === undefined || v === "") return "";
  var s = String(v).slice(0, 10);
  return /^\\d{4}-\\d{2}-\\d{2}$/.test(s) ? s : null;
}
function _janelaValida(inicio, fim) {
  if (!inicio || !fim) return true;
  return inicio <= fim;
}

// Progresso derivado do status do fluxo Dev. Ninguém digita "62%" num card; o
// status já diz onde a coisa está. `progresso` preenchido vence — é o escape
// para quem discordar.
var _PCT = {
  no_status: 0, backlog: 0,
  em_desenvolvimento: 25, pausado: 25, teste_reprovado: 40,
  desenvolvimento_finalizado: 50, em_revisao: 60,
  pronto_para_teste: 70, em_testes: 80, teste_aprovado: 90,
  aplicado_no_cliente: 100,
};
function _progressoDoCard(t) {
  if (t.progresso !== null && t.progresso !== undefined && t.progresso !== "") {
    var m = Number(t.progresso);
    if (!isNaN(m)) return Math.max(0, Math.min(100, m));
  }
  var p = _PCT[String(t.status || "")];
  return p === undefined ? 0 : p;
}
// Média ponderada pela estimativa (peso 1 para card sem estimativa). Card
// descartado sai do denominador: se ficasse, o projeto ENCOLHERIA de progresso
// ao descartar trabalho morto.
function _progressoDe(cards) {
  var soma = 0, peso = 0;
  for (var i = 0; i < (cards || []).length; i++) {
    var t = cards[i];
    if (String(t.status || "") === "descartado") continue;
    var w = Number(t.estimativa_min || 0) > 0 ? Number(t.estimativa_min) : 1;
    soma += _progressoDoCard(t) * w;
    peso += w;
  }
  return peso === 0 ? 0 : Math.round(soma / peso);
}
function _atrasado(t) {
  var fim = _dataCal(t.previsao_entrega);
  if (!fim) return false;
  if (["aplicado_no_cliente", "descartado"].indexOf(String(t.status || "")) >= 0) return false;
  return fim < new Date().toISOString().slice(0, 10);
}

// Campos do card que o planejamento usa. A resposta é enxuta pelo mesmo motivo
// do quadro: `description` não cabe numa lista.
var _CAMPOS_CARD = ["id", "ticket_number", "title", "status", "quadro", "severity",
  "priority", "assigned_to", "company_id", "company_name", "unit_id", "version",
  "projeto_id", "fase_id", "inicio_planejado", "previsao_entrega", "estimativa_min",
  "progresso", "resolved_at", "created_at", "updated_at"];
function _card(t) {
  var o = {};
  for (var i = 0; i < _CAMPOS_CARD.length; i++) {
    if (t[_CAMPOS_CARD[i]] !== undefined) o[_CAMPOS_CARD[i]] = t[_CAMPOS_CARD[i]];
  }
  o.progresso_efetivo = _progressoDoCard(t);
  o.atrasado = _atrasado(t);
  return o;
}

// Histórico: reusa o ActivityLog que já registra as movimentações do quadro
// desde 18/08. Um segundo sistema de histórico só criaria mais um lugar para
// procurar quando alguém perguntar "quem mudou essa data?".
async function _log(ctx, eu, acao, projetoId, ticketId, detalhes) {
  try {
    var L = ctx.models.ActivityLog;
    if (!L) return;
    await L.create({
      id: _id("plog"),
      action: acao,
      projeto_id: projetoId || "",
      ticket_id: ticketId || "",
      user_id: eu && eu.id ? String(eu.id) : "",
      details: JSON.stringify(detalhes || {}).slice(0, 900),
      occurred_at: _agora(),
      created_at: _agora(),
      visible_to_client: false,
    });
  } catch (e) {}
}

// Concorrência otimista (§49 do PRD): quem grava manda o updated_at que leu.
function _conflito(row, body) {
  var visto = String((body && (body.updated_at || body.updatedAt)) || "");
  if (!visto) return false;
  var atual = String(row.updated_at || "");
  return !!atual && atual !== visto;
}

// Pastéis suaves do Projeto — espelho de app/lib/projetos-cores.ts.
// Sem lima/âmbar neon: wash no card Dev não pode lavar o texto.
var _CORES_PASTEL = [
  "#E8C5C5","#E8D2B8","#E2D9A8","#D2DEC4","#C5D9CF","#C2D6D4","#C2D2DC","#C5CCE0",
  "#CFC8E0","#DAC5DC","#E0C5D0","#DCC8C8","#D4D0C8","#CCD2CE","#D0CCD4","#C8D0D8"
];
function _corPastelDeId(id) {
  var s = String(id || "");
  var h = 2166136261;
  for (var i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return _CORES_PASTEL[(h >>> 0) % _CORES_PASTEL.length];
}
function _corNaPaleta(cor) {
  var c = String(cor || "").trim().toUpperCase();
  if (!c) return false;
  for (var i = 0; i < _CORES_PASTEL.length; i++) {
    if (_CORES_PASTEL[i].toUpperCase() === c) return true;
  }
  return false;
}
function _proximaCorLivre(usadas, paraId) {
  var ocup = {};
  if (usadas) {
    for (var i = 0; i < usadas.length; i++) {
      var c = String(usadas[i] || "").trim().toUpperCase();
      if (c) ocup[c] = 1;
    }
  }
  for (var j = 0; j < _CORES_PASTEL.length; j++) {
    if (!ocup[_CORES_PASTEL[j].toUpperCase()]) return _CORES_PASTEL[j];
  }
  return _corPastelDeId(paraId || String((usadas && usadas.length) || 0));
}
function _corValida(cor) {
  return _corNaPaleta(cor);
}
"""

