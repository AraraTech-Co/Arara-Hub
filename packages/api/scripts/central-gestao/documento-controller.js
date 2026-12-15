// GET /documentos/:id — o documento com todas as versões e os cartões que o citam.
// Sem acesso e inexistente dão o mesmo 404: quem não vê o restrito não descobre que ele existe.
async function _rota(ctx) {
  var g = await _guarda(ctx);
  if (g.resposta) return g.resposta;
  if (!ctx.models.Documento) return _erro(ctx, 503, 'nao_configurado', 'Os documentos ainda não foram configurados.');
  var id = _idParam(ctx);
  if (!id) return _erro(ctx, 404, 'nao_encontrado', 'Documento não encontrado.');
  var d = await _docOuNada(ctx, g, id);
  if (!d) return _erro(ctx, 404, 'nao_encontrado', 'Documento não encontrado.');
  var r = await _lerTodos(ctx.models.Cartao, {});
  var cartoes = [];
  for (var i = 0; i < r.itens.length; i++) {
    var c = r.itens[i];
    if (typeof c.titulo !== 'string') continue;
    var l = Array.isArray(c.vinculos) ? c.vinculos : [];
    for (var j = 0; j < l.length; j++) {
      if (l[j] && l[j].tipo === 'documento' && l[j].codigo === d.id) {
        cartoes.push({ id: c.id, titulo: c.titulo, status: c.status, arquivado: c.arquivado === true });
        break;
      }
    }
  }
  cartoes.sort(function (a, b) { return a.titulo.localeCompare(b.titulo, 'pt-BR'); });
  var corpo = { documento: _docPublico(d, true), cartoes: cartoes };
  if (!r.completo) corpo.cartoes_incompleto = true;
  return ctx.reply.status(200).send(corpo);
}
