// GET /acessos — quem tem acesso à Central e com que papel. Só admin.
// Inclui quem entra só pela membership (sem Profile), que vale `leitor`.
async function _rota(ctx) {
  var g = await _guarda(ctx);
  if (g.resposta) return g.resposta;
  var semPapel = _exigeAdmin(ctx, g);
  if (semPapel) return semPapel;
  var lista;
  try {
    lista = await _acessos(ctx);
  } catch (e) {
    return _erro(ctx, 503, 'falha_leitura', 'Não foi possível carregar os acessos agora.');
  }
  return ctx.reply.status(200).send({ itens: lista.itens, incompleto: lista.completo ? undefined : true });
}
