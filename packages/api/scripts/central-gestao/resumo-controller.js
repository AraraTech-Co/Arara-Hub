// GET /resumo?mes=AAAA-MM — resumo da gestão no envelope de indicador do PRD 6.1.
// Só lê. Áreas sem fonte ou sem acesso vêm sem número (nunca 0). Uma área com falha não derruba as outras.
// Suporte, CRM e Horas são lidos pelas rotas de resumo deles, com o JWT de quem consulta (a permissão
// da fonte vale sozinha) e só totais voltam: nada de ticket, negócio, nome ou salário.
async function _rota(ctx) {
  var g = await _guarda(ctx);
  if (g.resposta) return g.resposta;
  var TZ = 'America/Sao_Paulo';
  var q = ctx.query || {};
  var hoje = _hojeSP();

  var per = _periodo(q.mes, hoje);
  if (per.erro) return _erro(ctx, 400, 'filtro_invalido', per.erro);
  var mes = per.mes;
  var inicio = per.inicio;
  var fim = per.fim;

  // Envelope de um indicador. `valor` só é publicado quando o estado é ok.
  function ind(o, agora) {
    var d = LISTAVEIS[o.key];
    if (d) o = Object.assign({}, d, o);
    var per = o.tipo === 'periodo';
    var ok = o.state === 'ok';
    return {
      metric_key: o.key,
      label: o.label,
      unit: o.unit,
      tem_lista: !!d && ok && o.semLista !== true,
      value: ok && typeof o.valor === 'number' ? o.valor : null,
      tipo: o.tipo,
      source_key: o.source_key,
      source_label: o.source_label,
      universe: o.universo,
      period_start: per ? inicio : null,
      period_end: per ? fim : null,
      timezone: TZ,
      snapshot_at: !per && ok ? agora : null,
      last_success_at: ok ? agora : null,
      fetched_at: agora,
      state: o.state,
      reason_code: o.reason || null,
      detail: ok && typeof o.detalhe === 'string' ? o.detalhe : null,
    };
  }
  function semFonte(key, label, state, reason) {
    return { area_key: key, label: label, state: state, reason_code: reason, indicadores: [] };
  }

  function consultar(caminho) { return _consultarFonte(ctx, caminho); }
  var estadoDe = _estadoDaFonte;

  var resultados = await Promise.all([
    consultar('/v1/r/portal-suporte/tickets/resumo-gestao?mes=' + mes),
    consultar('/v1/r/portal-crm/vendas/resumo-gestao?mes=' + mes),
    consultar('/v1/r/portal-horas/hour-entries/resumo?month=' + mes),
    consultar('/v1/r/portal-horas/finance/resumo-gestao?month=' + mes),
  ]);
  var agoraFontes = _agora();

  // ── Tickets ──
  var rt = resultados[0];
  var tEstado = rt.corpo ? 'ok' : estadoDe(rt.motivo);
  var tc = rt.corpo || {};
  // O Portal só manda o Kanban Dev (e só abre as listas) para suporte ou acima.
  var dv = tc.dev && typeof tc.dev === 'object' ? tc.dev : null;
  var tFonte = { source_key: 'portal-suporte.tickets', source_label: 'Portal de Suporte' };
  function tInd(o) {
    o.source_key = tFonte.source_key;
    o.source_label = tFonte.source_label;
    o.semLista = !dv;
    if (o.state === undefined) {
      o.state = tEstado;
      o.reason = rt.motivo;
    }
    return ind(o, agoraFontes);
  }
  var areaTickets = {
    area_key: 'tickets',
    label: 'Tickets de Suporte',
    state: tEstado,
    reason_code: rt.corpo ? null : rt.motivo,
    indicadores: [
      tInd({ key: 'tickets.ativos', valor: tc.ativos }),
      tInd({ key: 'tickets.sem_responsavel', valor: tc.sem_responsavel }),
      tInd({ key: 'tickets.criados_periodo', valor: tc.criados_no_mes }),
      tInd({ key: 'tickets.resolvidos_periodo', label: 'Resolvidos no período', tipo: 'periodo', unit: 'tickets',
        state: 'definicao_pendente', reason: 'resolucao_sem_data_confiavel',
        universo: 'A data de resolução não é gravada em todas as mudanças de status do Suporte' }),
    ],
  };

  // ── Kanban Dev ── (mesma leitura dos chamados)
  var dMotivo = !rt.corpo ? rt.motivo : dv ? null : 'sem_permissao';
  var dEstado = dMotivo ? estadoDe(dMotivo) : 'ok';
  function dInd(key, valor, detalhe) {
    return ind({ key: key, valor: valor, detalhe: detalhe, state: dEstado, reason: dMotivo,
      source_key: 'portal-suporte.kanban-dev', source_label: tFonte.source_label }, agoraFontes);
  }
  var semPrevisao = dv ? dv.sem_previsao : 0;
  var areaDev = {
    area_key: 'dev',
    label: 'Kanban Dev',
    state: dEstado,
    reason_code: dMotivo,
    indicadores: [
      dInd('dev.ativos', dv && dv.ativos),
      dInd('dev.sem_responsavel', dv && dv.sem_responsavel),
      dInd('dev.previsao_vencida', dv && dv.previsao_vencida,
        semPrevisao > 0 ? semPrevisao + ' sem data de previsão' : undefined),
    ],
  };

  // ── Vendas ──
  var rv = resultados[1];
  var vEstado = rv.corpo ? 'ok' : estadoDe(rv.motivo);
  var vc = rv.corpo || {};
  var temMeta = rv.corpo && typeof vc.meta === 'number' && vc.meta > 0;
  function vInd(o) {
    o.source_key = 'portal-crm.vendas';
    o.source_label = 'CRM';
    o.tipo = 'periodo';
    if (o.state === undefined) {
      o.state = vEstado;
      o.reason = rv.motivo;
    }
    return ind(o, agoraFontes);
  }
  var areaVendas = {
    area_key: 'vendas',
    label: 'Vendas',
    state: vEstado,
    reason_code: rv.corpo ? null : rv.motivo,
    indicadores: [
      vInd({ key: 'vendas.vendido', label: 'Vendido no período', unit: 'BRL', valor: vc.vendido,
        universo: 'Soma do valor dos negócios ganhos com fechamento (fuso de São Paulo) no período, de todos os vendedores' }),
      vInd({ key: 'vendas.ganhos', label: 'Negócios ganhos', unit: 'negócios', valor: vc.ganhos,
        universo: 'Negócios com status ganho e fechamento no período' }),
      vInd(rv.corpo && !temMeta
        ? { key: 'vendas.meta', label: 'Meta da equipe', unit: 'BRL', state: 'sem_configuracao', reason: 'meta_nao_cadastrada',
            universo: 'Soma das metas do período, a mais recente de cada vendedor' }
        : { key: 'vendas.meta', label: 'Meta da equipe', unit: 'BRL', valor: vc.meta,
            universo: 'Soma das metas do período, a mais recente de cada vendedor' }),
      vInd(rv.corpo && !temMeta
        ? { key: 'vendas.atingimento', label: 'Atingimento da meta', unit: '%', state: 'sem_configuracao', reason: 'meta_nao_cadastrada',
            universo: 'Vendido ÷ meta da equipe' }
        : { key: 'vendas.atingimento', label: 'Atingimento da meta', unit: '%',
            valor: temMeta ? Math.round((vc.vendido / vc.meta) * 1000) / 10 : null,
            universo: 'Vendido ÷ meta da equipe' }),
    ],
  };

  // ── Horas ──
  var rh = resultados[2];
  var hEstado = rh.corpo ? 'ok' : estadoDe(rh.motivo);
  var hc = rh.corpo || {};
  function hInd(o) {
    o.source_key = 'portal-horas.lancamentos';
    o.source_label = 'Gestão de Horas';
    o.tipo = 'periodo';
    if (o.state === undefined) {
      o.state = hEstado;
      o.reason = rh.motivo;
    }
    return ind(o, agoraFontes);
  }
  // Custo: rota de totais do Financeiro do Horas (só quem vê as horas e está na Central).
  var rf = resultados[3];
  var fEstado = rf.corpo ? 'ok' : estadoDe(rf.motivo);
  var fc = rf.corpo || {};
  function fInd(o) {
    o.source_key = 'portal-horas.financeiro';
    o.source_label = 'Gestão de Horas';
    o.tipo = 'periodo';
    o.state = fEstado;
    o.reason = rf.motivo;
    return ind(o, agoraFontes);
  }
  var UNIV_H = 'Lançamentos do período, fora os de administradores';
  var areaHoras = {
    area_key: 'horas',
    label: 'Horas e custo',
    state: hEstado,
    reason_code: rh.corpo ? null : rh.motivo,
    indicadores: [
      hInd({ key: 'horas.aprovadas', label: 'Horas aprovadas', unit: 'minutos', valor: hc.approved_minutes,
        universo: UNIV_H + '; status aprovado ou ajustado, todos os tipos de hora' }),
      hInd({ key: 'horas.pendentes', label: 'Horas pendentes', unit: 'minutos', valor: hc.pending_minutes,
        universo: UNIV_H + '; status pendente' }),
      hInd(rh.corpo && hc.avg_approved_minutes_per_analyst == null
        ? { key: 'horas.media', label: 'Média por analista', unit: 'minutos', state: 'ok', reason: 'sem_analistas', valor: null,
            universo: 'Horas aprovadas ÷ analistas' }
        : { key: 'horas.media', label: 'Média por analista', unit: 'minutos', valor: hc.avg_approved_minutes_per_analyst,
            detalhe: typeof hc.analysts === 'number' ? (hc.analysts === 1 ? '1 analista' : hc.analysts + ' analistas') : undefined,
            universo: 'Horas aprovadas ÷ analistas (pessoas com ao menos um lançamento)' }),
      fInd({ key: 'horas.custo_extras', label: 'Custo horas extras', unit: 'BRL', valor: fc.custo_extras,
        universo: 'Hora extra, atendimento, prontidão e backup aprovados no período, fora os administradores (Financeiro do Horas)' }),
      fInd({ key: 'horas.custo_total', label: 'Custo total', unit: 'BRL', valor: fc.custo_total,
        universo: 'Base paga + custo das horas extras no período, fora os administradores (Financeiro do Horas)' }),
    ],
  };

  // ── Marketing (base própria da Central) ──
  var agora = _agora();
  var areaMkt;
  if (!ctx.models.RegistroMarketing) {
    areaMkt = semFonte('marketing', 'Marketing', 'sem_configuracao', 'base_nao_cadastrada');
  } else {
    var mv = null;
    var mEstado = 'ok';
    var mMotivo = null;
    try {
      var rm = await _lerTodos(ctx.models.RegistroMarketing, {});
      if (!rm.completo) {
        mEstado = 'erro';
        mMotivo = 'leitura_incompleta';
      } else {
        mv = { criados: 0, abertos: 0 };
        for (var x = 0; x < rm.itens.length; x++) {
          if (_mktNoIndicador(rm.itens[x], 'marketing.nao_concluidos', per)) mv.abertos += 1;
          if (_mktNoIndicador(rm.itens[x], 'marketing.criados_periodo', per)) mv.criados += 1;
        }
      }
    } catch (e) {
      mEstado = 'erro';
      mMotivo = 'falha_leitura';
      mv = null;
    }
    var mInd = function (key, valor) {
      return ind({ key: key, valor: valor, state: mEstado, reason: mMotivo,
        source_key: 'central-gestao.marketing', source_label: 'Marketing (base da Central)' }, agora);
    };
    areaMkt = {
      area_key: 'marketing', label: 'Marketing', state: mEstado, reason_code: mMotivo,
      indicadores: [
        mInd('marketing.criados_periodo', mv && mv.criados),
        mInd('marketing.nao_concluidos', mv && mv.abertos),
      ],
    };
  }

  // ── Kanban da gestão ──
  var defs = ['kanban.para_decidir', 'kanban.em_andamento', 'kanban.aguardando', 'kanban.concluidos_periodo', 'kanban.vencidos'];
  var valores = null;
  var estado = 'ok';
  var motivo = null;
  try {
    if (!ctx.models.Cartao) throw new Error('sem model');
    var r = await _lerTodos(ctx.models.Cartao, { arquivado: false });
    if (!r.completo) {
      estado = 'erro';
      motivo = 'leitura_incompleta';
    } else {
      valores = {};
      for (var k = 0; k < defs.length; k++) {
        valores[defs[k]] = 0;
        for (var i = 0; i < r.itens.length; i++) if (_cartaoNoIndicador(r.itens[i], defs[k], per, hoje)) valores[defs[k]] += 1;
      }
    }
  } catch (e) {
    estado = 'erro';
    motivo = 'falha_leitura';
    valores = null;
  }
  var indicadores = [];
  for (var j = 0; j < defs.length; j++) {
    indicadores.push(ind({ key: defs[j], source_key: 'central-gestao.kanban', source_label: 'Kanban da gestão', state: estado, reason: motivo,
      valor: valores ? valores[defs[j]] : null }, agora));
  }

  return ctx.reply.status(200).send({
    gerado_em: agora,
    timezone: TZ,
    periodo: { inicio: inicio, fim: fim, mes: mes },
    areas: [
      areaTickets,
      areaDev,
      areaMkt,
      areaVendas,
      areaHoras,
      { area_key: 'kanban', label: 'Kanban da gestão', state: estado, reason_code: motivo, indicadores: indicadores },
    ],
  });
}
