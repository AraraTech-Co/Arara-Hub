/**
 * GET /finance/resumo-gestao?month=YYYY-MM — custo do mês da equipe para a Central de Gestão.
 * Devolve só dois totais, sem linha por pessoa:
 *   - custo_extras = "Custo incremental" do Financeiro (extras + atendimento + prontidão + backup);
 *   - custo_total  = "Custo total" do Financeiro (base + incremental).
 * O cálculo é o do próprio Financeiro (`_financeiro`, cópia gerada de finance-controller.js por
 * gerar-finance-resumo-gestao.mjs), na visão do time inteiro e com o mesmo retrato do mês fechado.
 * Quem pode: quem já vê as horas no resumo (admin da plataforma, perfil admin/master ou gestor no
 * Horas) E está na Central de Gestão (GET /v1/r/central-gestao/me com o mesmo JWT responde 200).
 */
async function handler(ctx) {
  var BASE = 'https://api.arara-tech.com';
  var requester = ctx.user;
  if (!requester || !requester.id) {
    return ctx.reply.status(401).send({ error: 'Login required' });
  }
  var Profile = ctx.models.StaffProfile;
  if (!Profile) return ctx.reply.status(503).send({ error: 'StaffProfile model missing' });

  var month = (ctx.query || {}).month;
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    return ctx.reply.status(400).send({ error: 'month must be YYYY-MM' });
  }

  var profile;
  try {
    profile = await Profile.findById(String(requester.id));
  } catch (e) {
    return ctx.reply.status(503).send({ error: 'perfil_indisponivel' });
  }
  var roles = requester.roles || [];
  var gestor =
    roles.indexOf('admin') >= 0 ||
    !!(profile && (profile.role === 'admin' || profile.role === 'master' || profile.manager_role || profile.managerRole));
  if (!gestor) return ctx.reply.status(403).send({ error: 'Admin only' });

  // Só quem está na Central de Gestão vê o custo.
  var auth = ctx.headers && typeof ctx.headers.authorization === 'string' ? ctx.headers.authorization : '';
  if (!auth) return ctx.reply.status(403).send({ error: 'fora_da_central' });
  if (typeof ctx.fetch !== 'function') return ctx.reply.status(503).send({ error: 'central_indisponivel' });
  var rc;
  try {
    rc = await ctx.fetch(BASE + '/v1/r/central-gestao/me', { method: 'GET', headers: { authorization: auth, accept: 'application/json' } });
  } catch (e) {
    return ctx.reply.status(503).send({ error: 'central_indisponivel' });
  }
  if (!rc || typeof rc.status !== 'number') return ctx.reply.status(503).send({ error: 'central_indisponivel' });
  if (rc.status === 401 || rc.status === 403) return ctx.reply.status(403).send({ error: 'fora_da_central' });
  if (rc.status !== 200) return ctx.reply.status(503).send({ error: 'central_indisponivel' });

  // O Financeiro na visão do time inteiro; a resposta dele fica aqui dentro.
  var cap = { status: 200, body: undefined };
  var interno = {
    status: function (n) { cap.status = n; return interno; },
    code: function (n) { cap.status = n; return interno; },
    send: function (v) { cap.body = v; return v; },
  };
  var comoAdmin = { id: String(requester.id), email: requester.email, roles: ['admin'] };
  try {
    await _financeiro(Object.assign({}, ctx, { user: comoAdmin, reply: interno, query: { month: month } }));
  } catch (e) {
    return ctx.reply.status(503).send({ error: 'leitura_incompleta' });
  }
  var t = cap.body && cap.body.totals;
  if (cap.status !== 200 || !t || typeof t.totalCost !== 'number' || typeof t.incrementalTotal !== 'number') {
    return ctx.reply.status(503).send({ error: 'leitura_incompleta' });
  }
  return ctx.reply.send({
    month: month,
    complete: true,
    custo_extras: t.incrementalTotal,
    custo_total: t.totalCost,
    congelado: !!cap.body.congelado,
  });
}
