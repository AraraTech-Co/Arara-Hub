// POST /documentos — cria um documento com a primeira versão, que já nasce vigente. O dono é quem cria.
// Mesma regra de chave_criacao dos cartões: repetir a chave devolve o documento já criado (200).
async function _rota(ctx) {
  var g = await _guarda(ctx);
  if (g.resposta) return g.resposta;
  var semPapel = _exigeEditor(ctx, g);
  if (semPapel) return semPapel;
  if (!ctx.models.Documento) return _erro(ctx, 503, 'nao_configurado', 'Os documentos ainda não foram configurados.');
  var b = _corpo(ctx);
  if (!b) return _erro(ctx, 400, 'corpo_invalido', 'Corpo da requisição inválido.');
  var chave = b.chave_criacao;
  if (typeof chave !== 'string' || !/^[A-Za-z0-9-]{8,100}$/.test(chave)) {
    return _erro(ctx, 400, 'chave_invalida', 'chave_criacao ausente ou inválida.');
  }
  var existentes = (await ctx.models.Documento.findMany({ chave_criacao: chave, limit: 1 })) || [];
  if (existentes.length > 0) {
    if (existentes[0].criado_por !== g.pessoa.id) {
      return _erro(ctx, 409, 'chave_em_uso', 'Esta chave de criação já foi usada. Gere outra e tente de novo.');
    }
    return ctx.reply.status(200).send({ documento: _docPublico(existentes[0], true), repetido: true });
  }
  var titulo = _texto(b.titulo, 'Título', LIMITE.titulo, false);
  if (titulo.erro) return _erro(ctx, 400, 'campo_invalido', titulo.erro, { campo: 'titulo' });
  if (titulo.valor == null) return _erro(ctx, 400, 'campo_invalido', 'Título é obrigatório.', { campo: 'titulo' });
  var tipo = _opcao(b.tipo, TIPOS_DOC, 'Tipo');
  if (tipo.erro) return _erro(ctx, 400, 'campo_invalido', tipo.erro, { campo: 'tipo' });
  if (tipo.valor == null) return _erro(ctx, 400, 'campo_invalido', 'Escolha o tipo.', { campo: 'tipo' });
  var vis = _opcao(b.visibilidade, VISIBILIDADES, 'Visibilidade');
  if (vis.erro) return _erro(ctx, 400, 'campo_invalido', vis.erro, { campo: 'visibilidade' });
  var agora = _agora();
  var primeira = _versaoNova(ctx, b.versao_inicial, g.pessoa.id, agora, []);
  if (primeira.erro) return _erro(ctx, 400, 'campo_invalido', primeira.erro, { campo: 'versao_inicial' });
  var novo = {
    id: ctx.randomUUID(),
    chave_criacao: chave,
    titulo: titulo.valor,
    tipo: tipo.valor,
    dono_id: g.pessoa.id,
    visibilidade: vis.valor || 'equipe',
    versoes: [primeira.valor],
    vigente_id: primeira.valor.id,
    criado_por: g.pessoa.id,
    criado_em: agora,
    alterado_por: g.pessoa.id,
    alterado_em: agora,
    versao: 1,
  };
  var criado = await ctx.models.Documento.create(novo);
  var d = criado && criado.id === novo.id ? criado : novo;
  return ctx.reply.status(201).send({ documento: _docPublico(d, true) });
}
