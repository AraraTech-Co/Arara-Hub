/**
 * POST /hour-entries/:id/rejection-response
 * Body: { action: 'accept' } | { action: 'contest', message }
 * Só o dono do lançamento responde, e só a lançamento REJECTED cuja rejeição
 * ainda não foi aceita.
 *   accept  → grava rejection_accepted_at; o lançamento continua REJECTED e o
 *             dono não edita nem exclui mais (regra do PATCH/DELETE).
 *   contest → mensagem com pelo menos 31 caracteres (o mesmo mínimo da tela);
 *             o lançamento volta a PENDING e a mensagem entra na trilha
 *             (review_history, ação CONTEST), que a tela de Aprovações mostra.
 * Mês fechado recusa como as demais rotas que gravam lançamentos.
 */
async function handler(ctx) {
  var Hour = ctx.models.HourEntries || ctx.models.HourEntry;
  if (!Hour) return ctx.reply.status(500).send({ error: 'HourEntries model missing' });

  var requester = ctx.user;
  if (!requester || !requester.id) {
    return ctx.reply.status(401).send({ error: 'Login required' });
  }

  // <mes-fechado> Fechamento de mês (desenho 2026-11-24-desenho-horas-fechamento-mes).
  // Mesmo texto em todas as rotas que gravam lançamentos; a fonte é
  // packages/api/scripts/portal-horas/mes-fechado.js e o teste
  // trava-mes-fechado.test.mjs confere que as cópias são iguais.
  // Sem o model MonthClosures nenhum mês pode ter sido fechado: segue aberto.
  // Falha na leitura propaga; quem chama responde 503 (na dúvida, não grava).
  async function mesFechado(data) {
    var M = ctx.models.MonthClosures;
    if (!M) return false;
    var mes = String(data || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(mes)) return false;
    var r = await M.findById(mes);
    return !!(r && String(r.status || '') === 'fechado');
  }
  function recusaMesFechado(data) {
    return ctx.reply.status(409).send({ error: 'mes_fechado', month: String(data || '').slice(0, 7) });
  }
  function recusaLeituraFechamento() {
    return ctx.reply.status(503).send({ error: 'leitura_fechamento' });
  }
  // </mes-fechado>

  var MIN_CONTESTACAO = 31;
  var id = ctx.params && ctx.params.id != null ? String(ctx.params.id) : '';
  var entry = id ? await Hour.findById(id) : null;
  if (!entry) return ctx.reply.status(404).send({ error: 'Not found' });

  var dono = String(entry.user_id || entry.userId || '');
  if (dono !== String(requester.id)) {
    // Lançamento de outra pessoa: não revela que existe.
    return ctx.reply.status(404).send({ error: 'Not found' });
  }

  var body = ctx.body || {};
  var action = String(body.action || '').toLowerCase();
  if (action !== 'accept' && action !== 'contest') {
    return ctx.reply.status(400).send({ error: 'action must be accept|contest' });
  }
  if (String(entry.status || '') !== 'REJECTED') {
    return ctx.reply.status(409).send({ error: 'nao_rejeitado' });
  }
  if (entry.rejection_accepted_at || entry.rejectionAcceptedAt) {
    return ctx.reply.status(409).send({ error: 'rejeicao_aceita' });
  }
  var mensagem = typeof body.message === 'string' ? body.message.trim() : '';
  if (action === 'contest' && mensagem.length < MIN_CONTESTACAO) {
    return ctx.reply.status(400).send({ error: 'mensagem_curta', min: MIN_CONTESTACAO });
  }

  var dataEntry = entry.date || entry.work_date;
  try {
    if (await mesFechado(dataEntry)) return recusaMesFechado(dataEntry);
  } catch (e) {
    return recusaLeituraFechamento();
  }

  var Profile = ctx.models.StaffProfile;
  var profile = Profile ? await Profile.findById(String(requester.id)) : null;
  var nome =
    (profile && (profile.full_name || profile.fullName || profile.name)) ||
    requester.name ||
    requester.email ||
    'Colaborador';
  var agora = new Date().toISOString();
  var historico = Array.isArray(entry.review_history)
    ? entry.review_history.slice()
    : Array.isArray(entry.reviewHistory)
      ? entry.reviewHistory.slice()
      : [];

  var patch = { updated_at: agora };
  if (action === 'accept') {
    patch.rejection_accepted_at = agora;
    historico.push({
      at: agora,
      actorId: String(requester.id),
      actorName: nome,
      actorRole: 'user',
      action: 'ACCEPT_REJECTION',
      message: null,
    });
  } else {
    patch.status = 'PENDING';
    historico.push({
      at: agora,
      actorId: String(requester.id),
      actorName: nome,
      actorRole: 'user',
      action: 'CONTEST',
      message: mensagem,
    });
  }
  patch.review_history = historico;

  try {
    var updated = await Hour.update(id, patch);
    return ctx.reply.send({ data: updated });
  } catch (e2) {
    return ctx.reply.status(400).send({ error: String(e2.message || e2) });
  }
}
module.exports = { handler };
