// PATCH /cartoes/:id — edita campo a campo. O corpo traz a `versao` que a tela leu;
// se o cartão mudou desde então, responde 409 com o cartão atual e não grava.
async function _rota(ctx) {
  var g = await _guarda(ctx);
  if (g.resposta) return g.resposta;
  var semPapel = _exigeEditor(ctx, g);
  if (semPapel) return semPapel;
  if (!ctx.models.Cartao) return _erro(ctx, 503, 'nao_configurado', 'A Central de Gestão ainda não foi configurada.');
  var id = _idParam(ctx);
  if (!id) return _erro(ctx, 404, 'nao_encontrado', 'Cartão não encontrado.');
  var b = _corpo(ctx);
  if (!b) return _erro(ctx, 400, 'corpo_invalido', 'Corpo da requisição inválido.');
  if (typeof b.versao !== 'number' || !Number.isInteger(b.versao) || b.versao < 1) {
    return _erro(ctx, 400, 'versao_invalida', 'versao ausente ou inválida.');
  }

  var hoje = _hojeSP();
  var cur = await _cartaoOuNada(ctx, id);
  if (!cur) return _erro(ctx, 404, 'nao_encontrado', 'Cartão não encontrado.');
  if (cur.arquivado === true) {
    return _erro(ctx, 409, 'arquivado', 'Cartão arquivado: restaure antes de editar.', { atual: _publico(cur, hoje) });
  }
  if (cur.versao !== b.versao) {
    return _erro(ctx, 409, 'conflito', 'Outra pessoa alterou este cartão. Recarregue para ver a versão atual.', { atual: _publico(cur, hoje) });
  }

  var novos = {};
  var t;
  if (b.titulo !== undefined) {
    t = _texto(b.titulo, 'Título', LIMITE.titulo, false);
    if (t.erro) return _erro(ctx, 400, 'campo_invalido', t.erro, { campo: 'titulo' });
    if (t.valor == null || t.valor.length < 1) return _erro(ctx, 400, 'campo_invalido', 'Título é obrigatório.', { campo: 'titulo' });
    novos.titulo = t.valor;
  }
  t = _texto(b.descricao, 'Descrição', LIMITE.descricao, true);
  if (t.erro) return _erro(ctx, 400, 'campo_invalido', t.erro, { campo: 'descricao' });
  if (t.valor !== undefined) novos.descricao = t.valor;
  t = _texto(b.decisao, 'Decisão', LIMITE.decisao, true);
  if (t.erro) return _erro(ctx, 400, 'campo_invalido', t.erro, { campo: 'decisao' });
  if (t.valor !== undefined) novos.decisao = t.valor;
  t = _texto(b.origem_texto, 'Origem', LIMITE.origem_texto, false);
  if (t.erro) return _erro(ctx, 400, 'campo_invalido', t.erro, { campo: 'origem_texto' });
  if (t.valor !== undefined) novos.origem_texto = t.valor;
  t = _opcao(b.origem_tipo, ORIGENS, 'Tipo de origem');
  if (t.erro) return _erro(ctx, 400, 'campo_invalido', t.erro, { campo: 'origem_tipo' });
  if (t.valor !== undefined) novos.origem_tipo = t.valor;
  if (b.status !== undefined) {
    t = _opcao(b.status, STATUS, 'Status');
    if (t.erro || t.valor == null) return _erro(ctx, 400, 'campo_invalido', t.erro || 'Status inválido.', { campo: 'status' });
    novos.status = t.valor;
  }
  t = _prazo(b.prazo);
  if (t.erro) return _erro(ctx, 400, 'campo_invalido', t.erro, { campo: 'prazo' });
  if (t.valor !== undefined) novos.prazo = t.valor;
  t = _url(b.referencia_url);
  if (t.erro) return _erro(ctx, 400, 'campo_invalido', t.erro, { campo: 'referencia_url' });
  if (t.valor !== undefined) novos.referencia_url = t.valor;
  t = await _responsavel(ctx, b.responsavel_id);
  if (t.falha) return _erro(ctx, 503, 'falha_leitura', 'Não foi possível conferir o responsável agora. Tente de novo.');
  if (t.erro) return _erro(ctx, 400, 'campo_invalido', t.erro, { campo: 'responsavel_id' });
  if (t.valor !== undefined) novos.responsavel_id = t.valor;
  var respFinal = novos.responsavel_id !== undefined ? novos.responsavel_id : cur.responsavel_id == null ? null : cur.responsavel_id;
  var apoiosAtuais = _listaApoios(cur);
  t = await _apoios(ctx, b.apoios_ids, respFinal, apoiosAtuais);
  if (t.falha) return _erro(ctx, 503, 'falha_leitura', 'Não foi possível conferir os apoios agora. Tente de novo.');
  if (t.erro) return _erro(ctx, 400, 'campo_invalido', t.erro, { campo: 'apoios_ids' });
  if (t.valor !== undefined) novos.apoios_ids = t.valor;
  else if (respFinal && apoiosAtuais.indexOf(respFinal) >= 0) {
    // Quem vira responsável sai dos apoios.
    novos.apoios_ids = apoiosAtuais.filter(function (x) { return x !== respFinal; }).sort();
  }
  var passoAtual = _passoPublico(cur.proximo_passo);
  t = await _proximoPasso(ctx, b.proximo_passo, passoAtual);
  if (t.falha) return _erro(ctx, 503, 'falha_leitura', 'Não foi possível conferir quem faz o próximo passo agora. Tente de novo.');
  if (t.erro) return _erro(ctx, 400, 'campo_invalido', t.erro, { campo: 'proximo_passo' });
  if (t.valor !== undefined) novos.proximo_passo = t.valor;
  t = _texto(b.evidencia, 'Evidência', LIMITE.evidencia, true);
  if (t.erro) return _erro(ctx, 400, 'campo_invalido', t.erro, { campo: 'evidencia' });
  if (t.valor !== undefined) novos.evidencia = t.valor;
  t = _opcao(b.marco, MARCOS, 'Marco');
  if (t.erro) return _erro(ctx, 400, 'campo_invalido', t.erro, { campo: 'marco' });
  if (t.valor !== undefined) novos.marco = t.valor;
  var vinculosAtuais = _vinculosPublicos(cur.vinculos);
  t = _vinculos(ctx, b.vinculos, vinculosAtuais);
  if (t.erro) return _erro(ctx, 400, 'campo_invalido', t.erro, { campo: 'vinculos' });
  if (t.valor !== undefined) novos.vinculos = t.valor;

  // Concluir exige evidência: ao mover para Concluído e ao apagar a evidência de um concluído.
  // Concluído antigo sem evidência pode ser editado sem ela (fica "legado a revisar").
  var statusFinal = novos.status !== undefined ? novos.status : cur.status;
  var evidenciaFinal = novos.evidencia !== undefined ? novos.evidencia : cur.evidencia;
  var concluindo = statusFinal === 'concluido' && (cur.status !== 'concluido' || novos.evidencia === null);
  if (concluindo && !evidenciaFinal) return _erro(ctx, 400, 'evidencia_obrigatoria', 'Para concluir, registre a evidência do que foi entregue.', { campo: 'evidencia' });

  var agora = _agora();
  var antes = {};
  var depois = {};
  var mudou = false;
  for (var k in novos) {
    if (!Object.prototype.hasOwnProperty.call(novos, k)) continue;
    var velho = k === 'apoios_ids' ? apoiosAtuais.slice().sort() : k === 'proximo_passo' ? passoAtual : k === 'vinculos' ? vinculosAtuais : cur[k] == null ? null : cur[k];
    var igual = k === 'apoios_ids' ? JSON.stringify(velho) === JSON.stringify(novos[k]) : velho === novos[k];
    if (k === 'proximo_passo' || k === 'vinculos') igual = JSON.stringify(velho) === JSON.stringify(novos[k]);
    if (!igual) {
      antes[k] = velho;
      depois[k] = novos[k];
      mudou = true;
    }
  }
  if (!mudou) return ctx.reply.status(200).send({ cartao: _publico(cur, hoje) });

  if (depois.status !== undefined) {
    if (depois.status === 'concluido') {
      antes.concluido_em = cur.concluido_em == null ? null : cur.concluido_em;
      depois.concluido_em = agora;
    } else if (antes.status === 'concluido') {
      antes.concluido_em = cur.concluido_em == null ? null : cur.concluido_em;
      depois.concluido_em = null;
    }
  }

  var grava = { alterado_por: g.pessoa.id, alterado_em: agora, versao: cur.versao + 1 };
  for (var k2 in depois) {
    if (Object.prototype.hasOwnProperty.call(depois, k2)) grava[k2] = depois[k2];
  }
  var salvo = await ctx.models.Cartao.update(cur.id, grava);
  var tipo = 'edicao';
  var chaves = Object.keys(depois);
  var soStatus = true;
  for (var i = 0; i < chaves.length; i++) {
    if (chaves[i] !== 'status' && chaves[i] !== 'concluido_em') soStatus = false;
  }
  if (soStatus) tipo = 'status';
  else if (chaves.length === 1 && chaves[0] === 'apoios_ids') tipo = 'apoios';
  else if (chaves.length === 1 && chaves[0] === 'proximo_passo') tipo = 'proximo_passo';
  else if (chaves.length === 1 && chaves[0] === 'vinculos') tipo = 'vinculo';
  if (depois.status === 'concluido') tipo = 'fechamento';
  else if (chaves.every(function (x) { return x === 'evidencia' || x === 'marco'; })) tipo = 'fechamento';
  var ok = await _evento(ctx, cur.id, tipo, antes, depois, g.pessoa.id, agora);
  var corpo = { cartao: _publico(salvo || cur, hoje) };
  if (!ok) corpo.historico_incompleto = true;
  return ctx.reply.status(200).send(corpo);
}
