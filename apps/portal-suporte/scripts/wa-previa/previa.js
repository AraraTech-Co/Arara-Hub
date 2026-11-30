// ── Prévia guardada na conversa (30/11/2026, scripts/wa-previa-gravar.py) ──
// Desenho: SGC-CCODE/docs/portal-suporte/2026-11-30-desenho-previa-na-conversa.md
//
// A conversa guarda em `previa` a última mensagem, com os campos que a lista
// devolve em `last_message`, e em `previa_conferida_em` quando isso foi feito.
// Este bloco é COPIADO igual em cada rota que grava mensagem (o handler é uma
// string compilada à parte, sem import); o teste confere que as cópias são
// idênticas a este arquivo.
//
// Nada aqui lança: falhar ao gravar a prévia não pode derrubar a mensagem.
var _PREVIA_MAX_TEXTO = 300;
function _previaDe(m) {
  m = m || {};
  return {
    id: m.id || null,
    message_id: m.message_id != null ? m.message_id : (m.messageId || null),
    from_me: !!(m.from_me != null ? m.from_me : m.fromMe),
    sender_name: m.sender_name != null ? m.sender_name : (m.senderName || null),
    body: String(m.body || "").slice(0, _PREVIA_MAX_TEXTO),
    media_type: m.media_type != null ? m.media_type : (m.mediaType || null),
    apagada: m.apagada === true,
    editada: m.editada === true,
    timestamp: m.timestamp || m.created_at || m.createdAt || null,
  };
}
function _tsPrevia(p) {
  return String((p && p.timestamp) || "");
}
/**
 * Grava a prévia se ela não for mais antiga que a guardada. Relê a conversa
 * antes, para comparar com o que está gravado agora e não com o que a rota
 * leu no começo.
 */
async function _gravarPrevia(ctx, convId, previa) {
  var Cv = ctx && ctx.models && ctx.models.WhatsAppConversation;
  if (!Cv || !convId || !previa || !previa.id) return false;
  try {
    var atual = null;
    try { atual = await Cv.findById(String(convId)); } catch (e) { atual = null; }
    if (atual && atual.previa && _tsPrevia(previa) < _tsPrevia(atual.previa)) return false;
    await Cv.update(String(convId), { previa: previa, previa_conferida_em: new Date().toISOString() });
    return true;
  } catch (e) { return false; }
}
/**
 * Ajusta campos da prévia SÓ se ela ainda for a mensagem `msgId` (editar,
 * apagar, eco que troca o `message_id`). Mensagem que não é a da prévia não
 * mexe em nada.
 */
async function _ajustarPrevia(ctx, convId, msgId, campos) {
  var Cv = ctx && ctx.models && ctx.models.WhatsAppConversation;
  if (!Cv || !convId || !msgId) return false;
  try {
    var atual = await Cv.findById(String(convId));
    if (!atual || !atual.previa || String(atual.previa.id) !== String(msgId)) return false;
    var nova = Object.assign({}, atual.previa, campos || {});
    nova.body = String(nova.body || "").slice(0, _PREVIA_MAX_TEXTO);
    await Cv.update(String(convId), { previa: nova });
    return true;
  } catch (e) { return false; }
}
