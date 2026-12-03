/**
 * GET /hour-entries/:id — o dono do lançamento, admin ou gestor (o mesmo
 * critério do GET /hour-entries). Lançamento de outra pessoa responde 404,
 * sem revelar que existe.
 */
async function handler(ctx) {
  var Hour = ctx.models.HourEntries || ctx.models.HourEntry;
  if (!Hour) return ctx.reply.status(500).send({ error: 'HourEntries model missing' });

  var requester = ctx.user;
  if (!requester || !requester.id) {
    return ctx.reply.status(401).send({ error: 'Login required' });
  }
  var id = ctx.params && ctx.params.id != null ? String(ctx.params.id) : '';
  var row = id ? await Hour.findById(id) : null;
  if (!row) return ctx.reply.status(404).send({ error: 'not found' });

  var dono = String(row.user_id || row.userId || '');
  if (dono !== String(requester.id)) {
    var Profile = ctx.models.StaffProfile;
    var profile = Profile ? await Profile.findById(String(requester.id)) : null;
    var roles = requester.roles || [];
    var admin =
      roles.indexOf('admin') >= 0 ||
      !!(profile && (profile.role === 'admin' || profile.role === 'master' || profile.manager_role || profile.managerRole));
    if (!admin) return ctx.reply.status(404).send({ error: 'not found' });
  }
  return ctx.reply.send({ data: row });
}
module.exports = { handler };
