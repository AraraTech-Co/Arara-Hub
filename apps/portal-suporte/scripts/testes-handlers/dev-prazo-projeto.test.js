const { ok, fim } = require('./_carregar.js')
const { registrarTS, importarTela } = require('./_tela.js')

registrarTS([])

;(async () => {
  const { prazoDoCard, podeReestimar } = await importarTela('lib/dev-prazo.ts')

  const agora = new Date('2026-03-10T15:00:00.000Z').getTime()
  const slaEstourado = { breached: true, minutes_remaining: -120 }

  // Card de projeto: ignora SLA e ASAP; só a previsão do Roadmap.
  {
    const comSla = prazoDoCard({
      status: 'em_desenvolvimento',
      projeto_id: 'prj_1',
      origem_ticket_id: 't_origem',
      origem: { sla: slaEstourado },
      previsao_entrega: '2026-03-20',
      esforco_entrega: 'asap',
    }, agora)
    ok('projeto-ignora-sla-e-asap',
      comSla.fonte === 'previsao' && comSla.situacao === 'no_prazo' && comSla.urgente === false,
      comSla)

    const atrasado = prazoDoCard({
      status: 'em_desenvolvimento',
      projeto_id: 'prj_1',
      previsao_entrega: '2026-03-01',
      origem_ticket_id: 't_origem',
      origem: { sla: { breached: false, minutes_remaining: 9999 } },
    }, agora)
    ok('projeto-atrasa-pela-previsao',
      atrasado.fonte === 'previsao' && atrasado.situacao === 'vencido' && atrasado.urgente === true,
      atrasado)

    const semData = prazoDoCard({
      status: 'em_desenvolvimento',
      projeto_id: 'prj_1',
      origem_ticket_id: 't_origem',
      origem: { sla: slaEstourado },
      esforco_entrega: 'asap',
    }, agora)
    ok('projeto-sem-previsao-e-sem-prazo',
      semData.situacao === 'sem_prazo' && semData.fonte === null,
      semData)
  }

  // Sem projeto: SLA continua valendo.
  {
    const semProj = prazoDoCard({
      status: 'em_desenvolvimento',
      origem_ticket_id: 't_origem',
      origem: { sla: slaEstourado },
      previsao_entrega: '2026-03-20',
    }, agora)
    ok('sem-projeto-sla-vence',
      semProj.fonte === 'sla' && semProj.situacao === 'vencido',
      semProj)
  }

  // Reestimar no quadro não vale para card de projeto.
  {
    ok('projeto-nao-reestima-no-quadro',
      podeReestimar({
        status: 'em_desenvolvimento',
        projeto_id: 'prj_1',
        previsao_entrega: '2026-01-01',
      }, agora) === false,
      null)
    ok('sem-projeto-reestima-quando-atrasado',
      podeReestimar({
        status: 'em_desenvolvimento',
        previsao_entrega: '2026-01-01',
      }, agora) === true,
      null)
  }

  fim()
})()
