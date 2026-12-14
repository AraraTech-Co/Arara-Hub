// GET /lista?indicador=kanban.vencidos&mes=AAAA-MM&offset=0 — os registros por trás de um número do Resumo.
// Só lê. 50 por página. Responde 200 com o estado no corpo; 400 para pedido inválido.
// Chamados e Kanban Dev vêm do Portal com o JWT de quem consulta (lá exige suporte ou acima).
// Cartões e marketing são da Central e usam a mesma regra que conta no Resumo.
async function _rota(ctx) {
  var g = await _guarda(ctx);
  if (g.resposta) return g.resposta;
  var q = ctx.query || {};
  var key = q.indicador;
  if (typeof key !== 'string' || !Object.prototype.hasOwnProperty.call(LISTAVEIS, key)) {
    return _erro(ctx, 400, 'filtro_invalido', 'Este número não tem lista.');
  }
  var offset = 0;
  if (q.offset !== undefined && q.offset !== '') {
    if (typeof q.offset !== 'string' || !/^\d{1,6}$/.test(q.offset)) return _erro(ctx, 400, 'filtro_invalido', 'Offset inválido.');
    offset = Number(q.offset);
  }
  var hoje = _hojeSP();
  var per = _periodo(q.mes, hoje);
  if (per.erro) return _erro(ctx, 400, 'filtro_invalido', per.erro);
  var def = LISTAVEIS[key];
  var area = key.split('.')[0];
  var POR_PAGINA = 50;

  function responder(motivo, total, itens) {
    return ctx.reply.status(200).send({
      indicador: key,
      label: def.label,
      area: { tickets: 'Tickets de Suporte', dev: 'Kanban Dev', marketing: 'Marketing', kanban: 'Kanban da gestão' }[area],
      universe: def.universo,
      tipo: def.tipo,
      periodo: def.tipo === 'periodo' ? per : null,
      state: motivo ? _estadoDaFonte(motivo) : 'ok',
      reason_code: motivo,
      lido_em: _agora(),
      total: motivo ? null : total,
      proximo_offset: !motivo && offset + POR_PAGINA < total ? offset + POR_PAGINA : null,
      itens: motivo ? [] : itens,
    });
  }

  if (area === 'tickets' || area === 'dev') {
    var r = await _consultarFonte(ctx, '/v1/r/portal-suporte/tickets/lista-gestao?indicador=' + key +
      (def.tipo === 'periodo' ? '&mes=' + per.mes : '') + '&offset=' + offset);
    if (!r.corpo) return responder(r.motivo);
    if (typeof r.corpo.total !== 'number' || !Array.isArray(r.corpo.itens)) return responder('falha_leitura');
    var texto = function (v) { return typeof v === 'string' && v ? v : null; };
    return responder(null, r.corpo.total, r.corpo.itens.map(function (x) {
      return {
        tipo: x.tipo === 'dev' ? 'dev' : 'tck',
        id: String(x.id),
        codigo: texto(x.codigo),
        titulo: texto(x.titulo),
        status_nome: texto(x.status_nome),
        responsavel: texto(x.responsavel),
        previsao: texto(x.previsao),
        criado_em: texto(x.criado_em),
        atualizado_em: texto(x.atualizado_em),
        url: texto(x.url) && x.url.indexOf('https://') === 0 ? x.url : null,
      };
    }));
  }

  var mkt = area === 'marketing';
  var Model = mkt ? ctx.models.RegistroMarketing : ctx.models.Cartao;
  if (!Model) return responder('fonte_nao_configurada');
  var lido;
  try {
    lido = await _lerTodos(Model, mkt ? {} : { arquivado: false });
  } catch (e) {
    return responder('falha_leitura');
  }
  if (!lido.completo) return responder('leitura_incompleta');
  var achados = lido.itens.filter(function (x) {
    return mkt ? _mktNoIndicador(x, key, per) : _cartaoNoIndicador(x, key, per, hoje);
  });
  // Vencidos: o prazo mais antigo primeiro. Nos demais, o que mudou por último. O id desempata.
  achados.sort(function (a, b) {
    var d = key === 'kanban.vencidos' ? a.prazo.localeCompare(b.prazo) : String(b.alterado_em || '').localeCompare(String(a.alterado_em || ''));
    return d || String(a.id).localeCompare(String(b.id));
  });
  return responder(null, achados.length, achados.slice(offset, offset + POR_PAGINA).map(function (x) {
    return { tipo: mkt ? 'marketing' : 'cartao', id: String(x.id), registro: mkt ? _mktPublico(x) : _publico(x, hoje) };
  }));
}
