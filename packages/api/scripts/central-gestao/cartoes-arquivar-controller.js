// POST /cartoes/:id/arquivar — tira do quadro e dos totais. Não apaga nada.
async function _rota(ctx) {
  var g = await _guarda(ctx);
  if (g.resposta) return g.resposta;
  var semPapel = _exigeEditor(ctx, g);
  if (semPapel) return semPapel;
  if (!ctx.models.Cartao) return _erro(ctx, 503, 'nao_configurado', 'A Central de Gestão ainda não foi configurada.');
  var id = _idParam(ctx);
  if (!id) return _erro(ctx, 404, 'nao_encontrado', 'Cartão não encontrado.');
  var hoje = _hojeSP();
  var cur = await _cartaoOuNada(ctx, id);
  if (!cur) return _erro(ctx, 404, 'nao_encontrado', 'Cartão não encontrado.');
  if (cur.arquivado === true) return ctx.reply.status(200).send({ cartao: _publico(cur, hoje) });
  var agora = _agora();
  var salvo = await ctx.models.Cartao.update(cur.id, {
    arquivado: true,
    arquivado_em: agora,
    alterado_por: g.pessoa.id,
    alterado_em: agora,
    versao: cur.versao + 1,
  });
  var ok = await _evento(ctx, cur.id, 'arquivado', { arquivado: false }, { arquivado: true }, g.pessoa.id, agora);
  var corpo = { cartao: _publico(salvo || cur, hoje) };
  if (!ok) corpo.historico_incompleto = true;
  return ctx.reply.status(200).send(corpo);
}
