// PATCH /acessos/:id — muda o papel de uma pessoa da Central. Só admin.
// Corpo: { papel, papel_atual }. `papel_atual` é o que a tela mostrou: se mudou, 409.
// Não tira o último admin (409). Sem Profile, cria um com o papel escolhido.
// Sem transação: dois admins rebaixando um ao outro ao mesmo tempo podem passar (ver desenho).
async function _rota(ctx) {
  var g = await _guarda(ctx);
  if (g.resposta) return g.resposta;
  var semPapel = _exigeAdmin(ctx, g);
  if (semPapel) return semPapel;
  var id = _idParam(ctx);
  if (!id) return _erro(ctx, 404, 'nao_encontrado', 'Pessoa não encontrada na Central.');
  var b = _corpo(ctx);
  if (!b) return _erro(ctx, 400, 'corpo_invalido', 'Corpo da requisição inválido.');
  if (typeof b.papel !== 'string' || PAPEIS.indexOf(b.papel) < 0) {
    return _erro(ctx, 400, 'campo_invalido', 'Papel inválido.', { campo: 'papel' });
  }
  if (typeof b.papel_atual !== 'string' || PAPEIS.indexOf(b.papel_atual) < 0) {
    return _erro(ctx, 400, 'campo_invalido', 'papel_atual ausente ou inválido.', { campo: 'papel_atual' });
  }

  var lista;
  try {
    lista = await _acessos(ctx);
  } catch (e) {
    return _erro(ctx, 503, 'falha_leitura', 'Não foi possível conferir os acessos agora. Tente de novo.');
  }
  if (!lista.completo) return _erro(ctx, 503, 'falha_leitura', 'Não foi possível conferir os acessos agora. Tente de novo.');
  var alvo = null;
  var admins = 0;
  for (var i = 0; i < lista.itens.length; i++) {
    if (lista.itens[i].papel === 'admin') admins += 1;
    if (lista.itens[i].id === id) alvo = lista.itens[i];
  }
  if (!alvo) return _erro(ctx, 404, 'nao_encontrado', 'Pessoa não encontrada na Central.');
  if (alvo.papel !== b.papel_atual) {
    return _erro(ctx, 409, 'conflito', 'O papel desta pessoa mudou. Recarregue para ver o atual.', { atual: alvo });
  }
  if (alvo.papel === b.papel) return ctx.reply.status(200).send({ pessoa: alvo });
  if (alvo.papel === 'admin' && admins <= 1) {
    return _erro(ctx, 409, 'ultimo_admin', 'A Central precisa de pelo menos um admin.');
  }

  var agora = _agora();
  var marca = { autor_id: g.pessoa.id, antes: alvo.papel, depois: b.papel, em: agora };
  var Profile = ctx.models.Profile;
  var p = await Profile.findById(id);
  if (p && String(p.id) === id) {
    var hist = Array.isArray(p.historico_papel) ? p.historico_papel.slice(-49) : [];
    hist.push(marca);
    await Profile.update(id, { role: b.papel, historico_papel: hist });
  } else {
    await Profile.create({ id: id, name: alvo.name, role: b.papel, active: true, historico_papel: [marca] });
  }
  return ctx.reply.status(200).send({
    pessoa: { id: id, name: alvo.name, papel: b.papel, tem_cadastro: true, historico: _historico(p && p.historico_papel, marca) },
  });
}
