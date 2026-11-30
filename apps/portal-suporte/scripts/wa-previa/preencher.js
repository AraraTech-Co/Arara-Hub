// ── Preencher a prévia das conversas que já existem (30/11/2026) ───────────
// Fonte legível da rota POST /whatsapp/manutencao/previas, gravada no
// routes.generated.ts por scripts/wa-previa-gravar.py, logo depois do bloco de
// scripts/wa-previa/previa.js.
//
// Quem chama é src/apps/portal-suporte/agendador.ts, uma vez por hora. A rota
// não tem caminho por HTTP: a prova de origem é a mesma do arquivamento.
//
// Pega até 30 conversas sem `previa_conferida_em`, abertas primeiro, depois
// as resolvidas, as arquivadas e as outras encerradas. Para cada uma, busca a
// última mensagem (`limit: 1`, sem o anexo) e grava `previa` e
// `previa_conferida_em`. Conversa sem mensagem fica com `previa: null` e a
// marca, para não ser buscada de novo. Leitura que falha não marca: a
// conversa volta na hora seguinte.
//
// `updated_at` não é tocado: é por ele que a lista ordena e é ele o relógio do
// arquivamento.

function _igualEmTempoConstante(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  var diferenca = 0;
  for (var i = 0; i < a.length; i++) diferenca |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diferenca === 0;
}
function _souOAgendador(ctx) {
  try {
    return _igualEmTempoConstante(globalThis.__araraAgendadorToken, ctx && ctx.agendadorInterno);
  } catch (e) { return false; }
}

var _PRE_TETO_POR_VEZ = 30;
var _PRE_PAGINA = 500;
var _PRE_MAX_PAGINAS = 10;

async function _prLerPaginas(Conv, filtro) {
  var saida = [];
  for (var p = 0; p < _PRE_MAX_PAGINAS; p++) {
    var f = Object.assign({}, filtro, { limit: _PRE_PAGINA, offset: p * _PRE_PAGINA });
    var lote = (await Conv.findMany(f)) || [];
    for (var i = 0; i < lote.length; i++) saida.push(lote[i]);
    if (lote.length < _PRE_PAGINA) break;
  }
  return saida;
}

async function handler(ctx) {
  if (!_souOAgendador(ctx)) return ctx.reply.status(401).send();

  var Conv = ctx.models.WhatsAppConversation;
  var Msg = ctx.models.WhatsAppMessage;
  if (!Conv || !Msg) return ctx.reply.status(500).send({ success: false, error: "Model ausente" });

  // A ordem das leituras é a ordem de prioridade. A última pega a encerrada
  // em outra fase (conversa movida no quadro sem reabrir).
  var leituras = [{ status: "open" }, { phase: "resolvido" }, { phase: "arquivada" }, { status: "closed" }];
  var vistos = {}, candidatas = [], falhasDeLeitura = 0;
  for (var l = 0; l < leituras.length; l++) {
    var linhas = [];
    try { linhas = await _prLerPaginas(Conv, leituras[l]); }
    catch (e) { falhasDeLeitura++; continue; }
    for (var i = 0; i < linhas.length; i++) {
      var c = linhas[i];
      if (!c || !c.id || vistos[c.id]) continue;
      vistos[c.id] = true;
      if (c.previa_conferida_em) continue;
      candidatas.push(c);
    }
  }

  var preenchidas = 0, semMensagem = 0, falhas = 0;
  var alvos = candidatas.slice(0, _PRE_TETO_POR_VEZ);
  for (var a = 0; a < alvos.length; a++) {
    var alvo = alvos[a];
    var ultima = null;
    try {
      var achadas = (await Msg.findMany({ conversation_id: alvo.id, limit: 1, mascararCampos: ["media_data"] })) || [];
      for (var k = 0; k < achadas.length; k++) {
        var mk = achadas[k];
        if (String(mk.conversation_id || mk.conversationId || "") !== String(alvo.id)) continue;
        if (!ultima || String(mk.timestamp || mk.created_at || "") > String(ultima.timestamp || ultima.created_at || "")) ultima = mk;
      }
    } catch (e) { falhas++; continue; }
    try {
      // Uma mensagem pode ter chegado depois da leitura e já gravado a prévia:
      // essa ganha, e a conversa fica como está.
      var agora = await Conv.findById(String(alvo.id));
      if (agora && agora.previa_conferida_em) continue;
      await Conv.update(String(alvo.id), {
        previa: ultima ? _previaDe(ultima) : null,
        previa_conferida_em: new Date().toISOString(),
      });
      if (ultima) preenchidas++; else semMensagem++;
    } catch (e) { falhas++; }
  }
  return ctx.reply.send({
    success: true,
    data: {
      preenchidas: preenchidas,
      sem_mensagem: semMensagem,
      falhas: falhas,
      restantes: Math.max(0, candidatas.length - alvos.length),
      falhas_de_leitura: falhasDeLeitura,
    },
  });
}

module.exports = { handler: handler };
