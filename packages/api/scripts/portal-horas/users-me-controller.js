/**
 * GET /users/me — StaffProfile for logged-in platform user.
 *
 * Without a StaffProfile (the person has the app membership, checked by the
 * platform before this handler, but nobody filled the Horas registration yet):
 * a minimal profile computed here, at the lowest level, WITHOUT writing.
 * The StaffProfile is only created by the Horas Users screen.
 */
async function handler(ctx) {
  const Profile = ctx.models.StaffProfile;
  if (!Profile) return ctx.reply.status(500).send({ error: 'StaffProfile model missing' });

  const requester = ctx.user;
  if (!requester || !requester.id) {
    return ctx.reply.status(401).send({ error: 'Login required' });
  }

  const self = await Profile.findById(String(requester.id));
  if (!self) {
    return ctx.reply.send({
      data: { id: String(requester.id), role: 'user', active: true, cadastro_incompleto: true },
    });
  }
  // Desativado na tela Usuários: barra a entrada na hora (a tela também tira a membership).
  if (self.active === false) {
    return ctx.reply.status(403).send({
      error: 'cadastro_desativado',
      mensagem: 'Seu cadastro no Gestão de Horas está desativado. Fale com quem administra o Horas.',
    });
  }
  return ctx.reply.send({ data: self });
}
module.exports = { handler };
