// POST /documentos/:id/versoes — acrescenta uma versão (nome e link https), com `versao` (409 se mudou).
// Vira a vigente, a menos que venha `vigente: false`. Até 50 versões; link repetido é recusado.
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
  if (b.vigente !== undefined && typeof b.vigente !== 'boolean') return _erro(ctx, 400, 'campo_invalido', 'vigente inválido.', { campo: 'vigente' });
  var cur = await _docOuNada(ctx, g, id);
  if (!cur) return _erro(ctx, 404, 'nao_encontrado', 'Documento não encontrado.');
  if (cur.versao !== b.versao) {
    return _erro(ctx, 409, 'conflito', 'Outra pessoa alterou este documento. Recarregue para ver a versão atual.', { atual: _docPublico(cur, true) });
  }
  var atuais = Array.isArray(cur.versoes) ? cur.versoes : [];
  if (atuais.length >= VERSOES_MAX) return _erro(ctx, 400, 'limite', 'Este documento já tem ' + VERSOES_MAX + ' versões.');
  var agora = _agora();
  var nova = _versaoNova(ctx, b, g.pessoa.id, agora, atuais);
  if (nova.erro) return _erro(ctx, 400, 'campo_invalido', nova.erro);
  var grava = {
    versoes: atuais.concat([nova.valor]),
    alterado_por: g.pessoa.id,
    alterado_em: agora,
    versao: cur.versao + 1,
  };
  if (b.vigente !== false) grava.vigente_id = nova.valor.id;
  var salvo = await ctx.models.Documento.update(cur.id, grava);
  return ctx.reply.status(201).send({ documento: _docPublico(salvo || Object.assign({}, cur, grava), true) });
}
