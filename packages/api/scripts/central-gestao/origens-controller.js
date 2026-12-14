// GET /origens?codigos=TCK001002,DEV-00194&ids=abc — situação, na origem, dos vínculos de chamado e Kanban Dev.
// Repassa a consulta ao Portal de Suporte com o JWT de quem está usando: a permissão de lá vale sozinha.
// Nada é gravado na Central. O estado da consulta vem no corpo, para o cartão abrir mesmo com a origem fora.
async function _rota(ctx) {
  var g = await _guarda(ctx);
  if (g.resposta) return g.resposta;
  var q = ctx.query || {};
  var partes = [];
  var total = 0;
  var nomes = ['codigos', 'ids'];
  for (var n = 0; n < nomes.length; n++) {
    var v = q[nomes[n]];
    if (v === undefined || v === '') continue;
    if (typeof v !== 'string') return _erro(ctx, 400, 'filtro_invalido', 'Código ou registro inválido.');
    var l = v.split(',');
    for (var i = 0; i < l.length; i++) {
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(l[i])) return _erro(ctx, 400, 'filtro_invalido', 'Código ou registro inválido.');
    }
    total += l.length;
    partes.push(nomes[n] + '=' + l.join(','));
  }
  if (!total || total > VINCULOS_MAX) return _erro(ctx, 400, 'filtro_invalido', 'Consulte de 1 a ' + VINCULOS_MAX + ' registros.');

  var r = await _consultarFonte(ctx, '/v1/r/portal-suporte/tickets/origens?' + partes.join('&'));
  var itens = r.corpo && Array.isArray(r.corpo.itens) ? r.corpo.itens : null;
  var motivo = itens ? null : r.motivo || 'falha_leitura';
  function texto(x) { return typeof x === 'string' ? x : null; }
  return ctx.reply.status(200).send({
    state: itens ? 'ok' : _estadoDaFonte(motivo),
    reason_code: motivo,
    lido_em: _agora(),
    // Campo a campo: o que a origem mandar a mais não passa.
    itens: (itens || []).map(function (x) {
      var p = x.pedido || {};
      var o = { pedido: { codigo: texto(p.codigo), id: texto(p.id) }, estado: texto(x.estado) };
      if (x.estado !== 'ok') return o;
      var z = x.prazo || {};
      return Object.assign(o, {
        tipo: texto(x.tipo), id: texto(x.id), codigo: texto(x.codigo), url: texto(x.url) && x.url.indexOf('https://') === 0 ? x.url : null, status: texto(x.status),
        status_nome: texto(x.status_nome), responsavel: texto(x.responsavel),
        prazo: { data: texto(z.data), fonte: texto(z.fonte) }, atualizado_em: texto(x.atualizado_em),
      });
    }),
  });
}
