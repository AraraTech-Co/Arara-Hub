// GET /documentos?q=&tipo=&ids=&offset= — documentos que a pessoa pode ver, de 200 em 200, alterados por último primeiro.
// `ids` (até 20, separados por vírgula) é o que o cartão pede para mostrar os seus vínculos.
// O total conta só o que a pessoa vê: o restrito de outra pessoa não aparece nem no número.
async function _rota(ctx) {
  var g = await _guarda(ctx);
  if (g.resposta) return g.resposta;
  if (!ctx.models.Documento) return _erro(ctx, 503, 'nao_configurado', 'Os documentos ainda não foram configurados.');
  var q = ctx.query || {};
  var tipo = q.tipo;
  if (tipo !== undefined && tipo !== '' && (typeof tipo !== 'string' || TIPOS_DOC.indexOf(tipo) < 0)) {
    return _erro(ctx, 400, 'filtro_invalido', 'Tipo inválido.');
  }
  var busca = q.q;
  if (busca !== undefined && (typeof busca !== 'string' || busca.length > LIMITE.q)) {
    return _erro(ctx, 400, 'filtro_invalido', 'Busca inválida.');
  }
  var ids = null;
  if (q.ids !== undefined && q.ids !== '') {
    if (typeof q.ids !== 'string') return _erro(ctx, 400, 'filtro_invalido', 'Lista de documentos inválida.');
    ids = q.ids.split(',');
    if (ids.length > VINCULOS_MAX) return _erro(ctx, 400, 'filtro_invalido', 'Peça até ' + VINCULOS_MAX + ' documentos por vez.');
    for (var k = 0; k < ids.length; k++) {
      if (!ID_DOC.test(ids[k])) return _erro(ctx, 400, 'filtro_invalido', 'Lista de documentos inválida.');
    }
  }
  var offset = 0;
  if (q.offset !== undefined && q.offset !== '') {
    if (typeof q.offset !== 'string' || !/^\d{1,6}$/.test(q.offset)) return _erro(ctx, 400, 'filtro_invalido', 'Offset inválido.');
    offset = Number(q.offset);
  }
  function _norm(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }
  var termo = busca ? _norm(busca.trim()) : '';
  var r = await _lerTodos(ctx.models.Documento, {});
  var lista = [];
  for (var i = 0; i < r.itens.length; i++) {
    var d = r.itens[i];
    if (typeof d.titulo !== 'string' || !_podeVerDoc(g, d)) continue;
    if (tipo && d.tipo !== tipo) continue;
    if (ids && ids.indexOf(String(d.id)) < 0) continue;
    if (termo && _norm(d.titulo).indexOf(termo) < 0) continue;
    lista.push(d);
  }
  // Empate no mesmo instante: o criado por último, depois o id, para a página não mudar de ordem entre leituras.
  lista.sort(function (a, b) {
    return String(b.alterado_em || '').localeCompare(String(a.alterado_em || '')) ||
      String(b.criado_em || '').localeCompare(String(a.criado_em || '')) ||
      String(a.id).localeCompare(String(b.id));
  });
  var pagina = lista.slice(offset, offset + PAGINA);
  var itens = [];
  for (var j = 0; j < pagina.length; j++) itens.push(_docPublico(pagina[j], false));
  var corpo = { itens: itens, total: lista.length, proximo_offset: offset + PAGINA < lista.length ? offset + PAGINA : null };
  if (!r.completo) corpo.incompleto = true;
  return ctx.reply.status(200).send(corpo);
}
