// ── Arquivar cards Dev em "Aplicado no Cliente" (segunda 00:00 BRT) ──────────
// Fonte legível da rota POST /dev/manutencao/arquivar-aplicados.
// Quem chama: packages/api/src/apps/portal-suporte/agendador.ts (toda segunda).
//
// Arquivar = grava `dev_arquivado_em`. O status continua `aplicado_no_cliente`.
// O GET /tickets/kanban?quadro=dev esconde esses cards salvo `?arquivados=1`.
// Nada é apagado; Issue no GitHub já foi fechada na entrada da coluna.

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

var _TETO_POR_VEZ = 200;
var _PAGINA = 500;
var _MAX_PAGINAS = 20;

async function _candidatos(Ticket) {
  // findMany da plataforma pode ignorar filtro por quadro — pagina e filtra aqui.
  var saida = [], vistos = {};
  for (var p = 0; p < _MAX_PAGINAS; p++) {
    var lote = (await Ticket.findMany({ limit: _PAGINA, offset: p * _PAGINA })) || [];
    for (var i = 0; i < lote.length; i++) {
      var t = lote[i];
      if (!t || !t.id || vistos[t.id]) continue;
      vistos[t.id] = 1;
      if (String(t.quadro || "suporte") !== "dev") continue;
      if (String(t.status || "") !== "aplicado_no_cliente") continue;
      if (t.dev_arquivado_em || t.devArquivadoEm) continue;
      saida.push(t);
    }
    if (lote.length < _PAGINA) break;
  }
  return saida;
}

async function handler(ctx) {
  if (!_souOAgendador(ctx)) return ctx.reply.status(401).send();

  var Ticket = ctx.models.Ticket;
  var Log = ctx.models.ActivityLog;
  if (!Ticket) return ctx.reply.status(500).send({ success: false, error: "Model Ticket missing" });

  var agora = new Date().toISOString();
  var candidatos = [];
  try { candidatos = await _candidatos(Ticket); }
  catch (e) {
    return ctx.reply.status(500).send({
      success: false,
      error: "falha ao ler cards Dev aplicados: " + String((e && e.message) || e).slice(0, 200),
    });
  }

  var arquivados = 0, falhas = 0;
  var teto = Math.min(candidatos.length, _TETO_POR_VEZ);
  for (var j = 0; j < teto; j++) {
    var card = candidatos[j];
    try {
      await Ticket.update(card.id, {
        dev_arquivado_em: agora,
        updated_at: agora,
      });
      arquivados++;
      try {
        if (Log) {
          await Log.create({
            ticket_id: card.id,
            user_id: null,
            action: "dev_aplicado_arquivado",
            details: { origem: "agendador_segunda", status: "aplicado_no_cliente" },
            created_at: agora,
            visible_to_client: false,
          });
        }
      } catch (eLog) {}
    } catch (e) { falhas++; }
  }

  return ctx.reply.send({
    success: true,
    data: {
      arquivados: arquivados,
      falhas: falhas,
      restantes: candidatos.length - arquivados,
    },
  });
}
module.exports = { handler };
