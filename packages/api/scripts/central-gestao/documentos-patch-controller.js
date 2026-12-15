// PATCH /documentos/:id — título, tipo, versão vigente e visibilidade, com `versao` (409 se mudou).
// A visibilidade só o dono ou um admin muda. A vigente é um campo só: nunca há duas.
async function _rota(ctx) {
  var g = await _guarda(ctx);
  if (g.resposta) return g.resposta;
  var semPapel = _exigeEditor(ctx, g);
  if (semPapel) return semPapel;
  if (!ctx.models.Documento) return _erro(ctx, 503, 'nao_configurado', 'Os documentos ainda não foram configurados.');
  var id = _idParam(ctx);
  if (!id) return _erro(ctx, 404, 'nao_encontrado', 'Documento não encontrado.');
  var b = _corpo(ctx);
  if (!b) return _erro(ctx, 400, 'corpo_invalido', 'Corpo da requisição inválido.');
  if (typeof b.versao !== 'number' || !Number.isInteger(b.versao) || b.versao < 1) {
    return _erro(ctx, 400, 'versao_invalida', 'versao ausente ou inválida.');
  }
  var cur = await _docOuNada(ctx, g, id);
  if (!cur) return _erro(ctx, 404, 'nao_encontrado', 'Documento não encontrado.');
  if (cur.versao !== b.versao) {
    return _erro(ctx, 409, 'conflito', 'Outra pessoa alterou este documento. Recarregue para ver a versão atual.', { atual: _docPublico(cur, true) });
  }
  var novos = {};
  var t;
  if (b.titulo !== undefined) {
    t = _texto(b.titulo, 'Título', LIMITE.titulo, false);
    if (t.erro) return _erro(ctx, 400, 'campo_invalido', t.erro, { campo: 'titulo' });
    if (t.valor == null) return _erro(ctx, 400, 'campo_invalido', 'Título é obrigatório.', { campo: 'titulo' });
    novos.titulo = t.valor;
  }
  if (b.tipo !== undefined) {
    t = _opcao(b.tipo, TIPOS_DOC, 'Tipo');
    if (t.erro || t.valor == null) return _erro(ctx, 400, 'campo_invalido', t.erro || 'Escolha o tipo.', { campo: 'tipo' });
    novos.tipo = t.valor;
  }
  if (b.vigente_id !== undefined) {
    var achou = false;
    var l = _versoesDe(cur);
    for (var i = 0; i < l.length; i++) if (typeof b.vigente_id === 'string' && l[i].id === b.vigente_id) achou = true;
    if (!achou) return _erro(ctx, 400, 'campo_invalido', 'Esta versão não é deste documento.', { campo: 'vigente_id' });
    novos.vigente_id = b.vigente_id;
  }
  if (b.visibilidade !== undefined) {
    t = _opcao(b.visibilidade, VISIBILIDADES, 'Visibilidade');
    if (t.erro || t.valor == null) return _erro(ctx, 400, 'campo_invalido', t.erro || 'Visibilidade inválida.', { campo: 'visibilidade' });
    var atualVis = cur.visibilidade === 'restrito' ? 'restrito' : 'equipe';
    if (t.valor !== atualVis && cur.dono_id !== g.pessoa.id && g.pessoa.role !== 'admin') {
      return _erro(ctx, 403, 'sem_permissao', 'Só o dono do documento ou um admin muda quem vê.');
    }
    novos.visibilidade = t.valor;
  }
  var grava = {};
  var mudou = false;
  for (var k in novos) {
    if (!Object.prototype.hasOwnProperty.call(novos, k)) continue;
    var velho = cur[k] == null ? null : cur[k];
    if (velho !== novos[k]) {
      grava[k] = novos[k];
      mudou = true;
    }
  }
  if (!mudou) return ctx.reply.status(200).send({ documento: _docPublico(cur, true) });
  grava.alterado_por = g.pessoa.id;
  grava.alterado_em = _agora();
  grava.versao = cur.versao + 1;
  var salvo = await ctx.models.Documento.update(cur.id, grava);
  return ctx.reply.status(200).send({ documento: _docPublico(salvo || Object.assign({}, cur, grava), true) });
}
