// GET /membros — pessoas ativas da Central (Profile ativo ou membership sem Profile), para escolher o responsável.
async function _rota(ctx) {
  var g = await _guarda(ctx);
  if (g.resposta) return g.resposta;
  var r;
  try {
    r = await _pessoasDaCentral(ctx);
  } catch (e) {
    return _erro(ctx, 503, 'falha_leitura', 'Não foi possível carregar as pessoas da Central agora.');
  }
  return ctx.reply.status(200).send(r.lista);
}
