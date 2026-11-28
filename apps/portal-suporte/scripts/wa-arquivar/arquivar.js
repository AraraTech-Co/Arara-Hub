// ── Arquivar conversas encerradas sem atividade (28/11/2026) ────────────────
// Fonte legível da rota POST /whatsapp/manutencao/arquivar, gravada no
// routes.generated.ts por scripts/wa-arquivar-conversas.py.
//
// Quem chama é src/apps/portal-suporte/agendador.ts, uma vez por hora. A rota
// não tem caminho por HTTP: a prova de origem é a mesma da varredura do
// plantão (490m).
//
// Arquivar = a fase passa a `arquivada`, com `arquivada_em` e a fase de antes
// em `fase_antes_de_arquivar`. O `status` continua `closed`: o código inteiro
// trata como ABERTA toda conversa cujo status não é `closed` (a entrada de
// mensagens faz isso em 8 pontos), então mexer no status mandaria mensagem
// para conversa arquivada. Nada é apagado; mensagens, chamado, etiquetas e
// notas continuam ligados à conversa.
//
// O prazo e o relógio são os mesmos da reabertura na entrada de mensagens
// (`_REABRE_MS` e `resolved_at || updated_at`, rota 485): conversa arquivada
// já não seria reaberta, e o cliente que volta ganha conversa nova, como hoje.
//
// `updated_at` não é tocado: é por ele que a lista ordena e é ele o relógio
// da inatividade.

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

var _ARQ_PRAZO_MS = 7 * 24 * 60 * 60 * 1000;
var _ARQ_TETO_POR_VEZ = 100;
var _ARQ_PAGINA = 500;
var _ARQ_MAX_PAGINAS = 10;

function _ultimaAtividade(c) {
  var t = new Date(c.resolved_at || c.resolvedAt || c.updated_at || c.updatedAt || "").getTime();
  return isFinite(t) ? t : null;
}

async function _lerPaginas(Conv, filtro, maxPaginas) {
  var saida = [];
  for (var p = 0; p < maxPaginas; p++) {
    var f = Object.assign({}, filtro, { limit: _ARQ_PAGINA, offset: p * _ARQ_PAGINA });
    var lote = (await Conv.findMany(f)) || [];
    for (var i = 0; i < lote.length; i++) saida.push(lote[i]);
    if (lote.length < _ARQ_PAGINA) break;
  }
  return saida;
}

async function handler(ctx) {
  if (!_souOAgendador(ctx)) return ctx.reply.status(401).send();

  var Conv = ctx.models.WhatsAppConversation;
  if (!Conv) return ctx.reply.status(500).send({ success: false, error: "Model WhatsAppConversation missing" });

  // Duas leituras: as resolvidas, que são quase todas, por páginas; e a página
  // mais nova das encerradas, que pega a encerrada com outra fase (há
  // conversas `closed` na fase `novo`). Leitura que falha não arquiva nada
  // dela: arquivar a menos é inofensivo, a rota roda de novo na hora seguinte.
  var leituras = [
    { filtro: { phase: "resolvido" }, paginas: _ARQ_MAX_PAGINAS },
    { filtro: { status: "closed" }, paginas: 1 },
  ];
  var corte = Date.now() - _ARQ_PRAZO_MS;
  var vistos = {}, candidatas = [], falhasDeLeitura = 0;
  for (var l = 0; l < leituras.length; l++) {
    var linhas = [];
    try { linhas = await _lerPaginas(Conv, leituras[l].filtro, leituras[l].paginas); }
    catch (e) { falhasDeLeitura++; continue; }
    for (var i = 0; i < linhas.length; i++) {
      var c = linhas[i];
      if (!c || !c.id || vistos[c.id]) continue;
      vistos[c.id] = true;
      // O filtro da camada é a primeira garantia; esta é a que vale. Aberta
      // nunca arquiva, venha de onde vier.
      if (String(c.status || "open") !== "closed") continue;
      if (String(c.phase || "") === "arquivada") continue;
      var quando = _ultimaAtividade(c);
      // Sem data legível, fica: não dá para dizer que está inativa.
      if (quando === null || quando >= corte) continue;
      candidatas.push({ c: c, quando: quando });
    }
  }
  // A mais antiga primeiro: a primeira carga anda do fundo para a frente.
  candidatas.sort(function (a, b) { return a.quando - b.quando; });

  var lote = candidatas.slice(0, _ARQ_TETO_POR_VEZ);
  var agora = new Date().toISOString();
  var arquivadas = 0, falhas = 0;
  for (var k = 0; k < lote.length; k++) {
    var alvo = lote[k].c;
    try {
      await Conv.update(alvo.id, {
        phase: "arquivada",
        arquivada_em: agora,
        fase_antes_de_arquivar: String(alvo.phase || ""),
      });
      arquivadas++;
    } catch (e) { falhas++; }
  }
  return ctx.reply.send({
    success: true,
    data: {
      arquivadas: arquivadas,
      falhas: falhas,
      restantes: candidatas.length - arquivadas,
      falhas_de_leitura: falhasDeLeitura,
    },
  });
}
module.exports = { handler };
