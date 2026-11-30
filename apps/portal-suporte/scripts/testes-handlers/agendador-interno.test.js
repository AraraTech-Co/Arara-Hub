// Relógio interno da API — packages/api/src/apps/portal-suporte/agendador.ts
//
// O que este teste prova, e por quê:
//
// 1. A trava de reentrada. Dois ticks ao mesmo tempo avisariam o plantonista
//    duas vezes; o segundo tem de pular sem chamar o handler.
// 2. A trava LIBERA quando o tick quebra. Um `rodando = true` sem `finally`
//    congelaria o agendador para sempre depois do primeiro erro — e ninguém
//    perceberia, porque o sintoma é silêncio.
// 3. O tick manda o token do processo, que o caminho HTTP não tem.
//
// O relógio é falso em dois sentidos: o cron nunca agenda nada (o stub guarda
// o callback e o teste o dispara), e o fim do trabalho é decidido pelo teste
// (o handler devolve uma promessa que o teste resolve na hora que quiser).
// Assim a janela "tick 1 ainda rodando" existe de verdade, sem esperar.
//
// Roda com: node agendador-interno.test.js
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { registerHooks } = require('node:module')
const { ok, fim } = require('./_carregar.js')

// AGENDADOR_ALVO existe para apontar o teste a uma cópia mutada e conferir que
// ele REPROVA o agendador quebrado. Um teste que só sabe passar não prova nada.
const AGENDADOR = process.env.AGENDADOR_ALVO || path.resolve(
  __dirname, '../../../../packages/api/src/apps/portal-suporte/agendador.ts',
)

// ── Espião: estado compartilhado entre os stubs e o teste ───────────────────
const espiao = {
  cron: null,       // como o CronJob foi construído
  tick: null,       // o callback que o cron chamaria a cada minuto
  paradas: 0,       // quantas vezes job.stop() foi chamado
  hooks: {},        // hooks que o agendador registrou no Fastify
  rotas: [],
  logs: { info: [], warn: [], error: [] },
  chamadas: [],     // um registro por chamada ao handler da varredura
  push: [],         // um registro por chamada ao envio de push
}
globalThis.__espiaoAgendador = espiao

// ── Stubs dos imports, servidos sem tocar no disco ──────────────────────────
// O agendador é importado DE VERDADE; só as dependências são substituídas.
// Reescrever o fonte por regex já me custou caro antes.
const STUBS = {
  cron: `
    export class CronJob {
      constructor(expressao, callback, onComplete, iniciar, fuso) {
        const e = globalThis.__espiaoAgendador
        e.cron = { expressao, fuso, iniciar, temOnComplete: onComplete !== null && onComplete !== undefined }
        e.tick = callback
      }
      stop() { globalThis.__espiaoAgendador.paradas++ }
    }`,
  '../../lib/static-registry.js': `
    export function getAppRoutes() { return globalThis.__espiaoAgendador.rotas }`,
  '../../lib/models.js': `
    export async function buildModelsApi() { return { marcador: 'models' } }`,
  '../../lib/app-slugs.js': `
    export function resolveStorageSlug(slug) { return slug }`,
  // O envio de push é um MÓDULO de verdade (`push.ts`), importado como
  // `./push.js` porque o build compila TypeScript. Sem stub, o teste nem
  // carrega o agendador — e um stub que só devolve zero ainda prova a ordem
  // em que o tick chama as três tarefas.
  './push.js': `
    export async function enviarPushPendente(app, models, segredos) {
      globalThis.__espiaoAgendador.push.push({ models, segredos })
      return { enviadas: 0, inscricoesApagadas: 0 }
    }`,
  '../../lib/build-handler-ctx.js': `
    // O de verdade preenche headers, params, query, body e models — e nada que
    // se pareça com \`agendadorInterno\`. Este stub tem a mesma superfície.
    export async function buildHandlerCtx(entrada) { return { ...entrada } }`,
}

registerHooks({
  resolve(especificador, contexto, proximo) {
    if (Object.prototype.hasOwnProperty.call(STUBS, especificador)) {
      return { url: 'stub-agendador:' + especificador, shortCircuit: true }
    }
    return proximo(especificador, contexto)
  },
  load(url, contexto, proximo) {
    if (url.startsWith('stub-agendador:')) {
      return {
        format: 'module',
        source: STUBS[url.slice('stub-agendador:'.length)],
        shortCircuit: true,
      }
    }
    return proximo(url, contexto)
  },
})

function appFalso({ status = 'active' } = {}) {
  return {
    log: {
      info: (...a) => espiao.logs.info.push(a),
      warn: (...a) => espiao.logs.warn.push(a),
      error: (...a) => espiao.logs.error.push(a),
    },
    prisma: {
      app: {
        findUnique: async () => ({ id: 'app-1', slug: 'portal-suporte', name: 'Portal', status }),
      },
    },
    ouvindo: false,
    addHook(nome, fn) {
      if (this.ouvindo) throw new Error('Fastify instance is already listening. Cannot call "addHook"!')
      espiao.hooks[nome] = fn
    },
  }
}

/**
 * Handler da varredura sob controle do teste: devolve uma promessa pendente e
 * entrega o `resolver`/`rejeitar` da chamada mais recente.
 */
function rotaControlada() {
  const controlado = (path) => ({
    method: 'POST',
    path,
    handler: (ctx) => new Promise((resolver, rejeitar) => {
      espiao.chamadas.push({ path, ctx, resolver, rejeitar })
    }),
  })
  // O tick tem DUAS tarefas: a varredura do plantão e a de "sem resposta",
  // que entra pelo webhook porque o motor do fluxo vive lá.
  espiao.rotas = [
    controlado('/whatsapp/plantao/varrer'),
    controlado('/whatsapp/inbound'),
    controlado('/whatsapp/manutencao/arquivar'),
    controlado('/whatsapp/manutencao/previas'),
  ]
}

/** Resolve todas as chamadas pendentes, para o tick terminar. */
function resolverTudo(valor = { body: { data: {} } }) {
  for (const c of espiao.chamadas) if (!c.pronto) { c.pronto = true; c.resolver(valor) }
}

/** Quantas vezes CADA rota foi chamada — contar o total esconde qual tarefa rodou. */
const vezes = (path) => espiao.chamadas.filter((c) => c.path === path).length
const VARRER = '/whatsapp/plantao/varrer'
const INBOUND = '/whatsapp/inbound'
const ARQUIVAR = '/whatsapp/manutencao/arquivar'
const PREVIAS = '/whatsapp/manutencao/previas'

/** A chamada pendente mais recente (a que o tick está esperando). */
const pendente = () => espiao.chamadas.filter((c) => !c.pronto).pop()
function responder(valor = { body: { data: {} } }) {
  const c = pendente()
  if (!c) throw new Error('nada pendente para responder')
  c.pronto = true
  c.resolver(valor)
  return c
}
function quebrar(erro) {
  const c = pendente()
  if (!c) throw new Error('nada pendente para quebrar')
  c.pronto = true
  c.rejeitar(erro)
  return c
}

/** Deixa o microtask queue drenar — o tick é assíncrono. */
const respira = () => new Promise((r) => setImmediate(r))

async function rodar() {
  const { iniciarAgendadorPortalSuporte, prepararAgendadorPortalSuporte } = await import(pathToFileURL(AGENDADOR).href)

  // ── Como o relógio é montado ─────────────────────────────────────────────
  rotaControlada()
  // A ordem do server.ts: gancho, listen, relógio. Depois do listen o app falso
  // recusa gancho, como o Fastify.
  const app = appFalso()
  prepararAgendadorPortalSuporte(app)
  app.ouvindo = true
  let erroAoLigar = null
  try { iniciarAgendadorPortalSuporte(app) } catch (e) { erroAoLigar = e }
  ok('ligar o relógio depois do listen não lança', erroAoLigar === null, erroAoLigar && erroAoLigar.message)
  ok('  e registra no log que ligou',
    espiao.logs.info.some((a) => JSON.stringify(a).includes('relógio do portal de suporte ligado')), espiao.logs.info)

  ok('o cron é de minuto em minuto', espiao.cron?.expressao === '* * * * *', espiao.cron)
  ok('  no fuso de São Paulo', espiao.cron?.fuso === 'America/Sao_Paulo', espiao.cron)
  ok('  e já começa ligado', espiao.cron?.iniciar === true, espiao.cron)
  ok('  nada rodou só por ligar', espiao.chamadas.length === 0, espiao.chamadas.length)
  ok('  o job é parado no onClose', typeof espiao.hooks.onClose === 'function', Object.keys(espiao.hooks))

  // O primeiro tick depois da subida, até o fim, respondendo o que pedir: se
  // uma tarefa de hora em hora sair aqui, a asserção diz qual, em vez de o
  // resto do teste travar esperando por ela.
  {
    const t = espiao.tick()
    await respira()
    while (pendente()) { responder(); await respira() }
    await t
    ok('no primeiro tick da subida, o arquivamento não roda', vezes(ARQUIVAR) === 0, vezes(ARQUIVAR))
    ok('no primeiro tick da subida, as prévias não rodam', vezes(PREVIAS) === 0, vezes(PREVIAS))
    espiao.chamadas.length = 0
    espiao.push.length = 0
  }

  // ── A trava de reentrada ─────────────────────────────────────────────────
  const tick1 = espiao.tick()
  await respira()
  ok('o primeiro tick chama a varredura do plantão', vezes(VARRER) === 1, espiao.chamadas.map((c) => c.path))
  ok('  e ainda não a tarefa do fluxo (uma espera a outra)', vezes(INBOUND) === 0, vezes(INBOUND))

  const tick2 = espiao.tick()   // enquanto o tick 1 NÃO terminou
  await respira()
  ok('o tick de cima não entra enquanto o anterior roda',
    espiao.chamadas.length === 1, espiao.chamadas.map((c) => c.path))
  const avisou = espiao.logs.warn.some((a) => JSON.stringify(a).includes('pulando'))
  ok('  e deixa dito no log por que pulou', avisou, espiao.logs.warn)
  await tick2

  // ── O token, que o caminho HTTP não tem ──────────────────────────────────
  const ctx = espiao.chamadas[0].ctx
  ok('o tick manda o token do processo',
    typeof ctx.agendadorInterno === 'string'
      && ctx.agendadorInterno === globalThis.__araraAgendadorToken,
    typeof ctx.agendadorInterno)
  ok('  com 32 bytes em hexadecimal', /^[0-9a-f]{64}$/.test(ctx.agendadorInterno || ''),
    (ctx.agendadorInterno || '').length)
  ok('  e nada no corpo, query ou headers que explique a origem',
    JSON.stringify({ b: ctx.body, q: ctx.query, h: ctx.headers, p: ctx.params }) === '{"b":{},"q":{},"h":{},"p":{}}',
    { b: ctx.body, q: ctx.query, h: ctx.headers, p: ctx.params })

  // ── As DUAS tarefas do tick ──────────────────────────────────────────────
  responder({ body: { data: { avisou: false, conversas: 0 } } })   // plantão
  await respira()
  ok('terminada a do plantão, o tick chama a do fluxo', vezes(INBOUND) === 1, espiao.chamadas.map((c) => c.path))
  // Entre as duas varreduras o tick esvazia a fila de push. Contar a chamada
  // é o que prova que o envio participa do minuto, e não só existe.
  ok('  e, no caminho, esvazia a fila de push uma vez', espiao.push.length === 1, espiao.push.length)
  ok('  com os models do tick e sem chave nenhuma a oferecer',
    espiao.push[0]?.models?.marcador === 'models'
      && espiao.push[0]?.segredos?.publica === null
      && espiao.push[0]?.segredos?.privada === null,
    espiao.push[0])
  const ctxFluxo = espiao.chamadas.find((c) => c.path === INBOUND).ctx
  ok('  com a tarefa dita no corpo, e só ela',
    JSON.stringify(ctxFluxo.body) === '{"__tarefa":"sem-resposta"}', ctxFluxo.body)
  ok('  e com a mesma prova de origem',
    ctxFluxo.agendadorInterno === globalThis.__araraAgendadorToken, typeof ctxFluxo.agendadorInterno)
  responder({ body: { data: { seguidas: 0 } } })
  await tick1
  ok('tick vazio não escreve no log',
    espiao.logs.info.filter((a) => /varredura|sem resposta/.test(JSON.stringify(a))).length === 0,
    espiao.logs.info)

  // ── A trava libera quando o trabalho acaba ───────────────────────────────
  const tick3 = espiao.tick()
  await respira()
  ok('terminado o anterior, o tick seguinte entra', vezes(VARRER) === 2, vezes(VARRER))
  responder({ body: { data: { avisou: true, conversas: 3 } } })
  await respira()
  ok('  e quando avisa, registra quantas conversas',
    espiao.logs.info.some((a) => JSON.stringify(a).includes('"conversas":3')), espiao.logs.info)
  responder({ body: { data: { seguidas: 2 } } })
  await tick3
  ok('  mensagem a CLIENTE por tempo sempre deixa rastro no log',
    espiao.logs.info.some((a) => JSON.stringify(a).includes('"seguidas":2')), espiao.logs.info)

  // ── Uma tarefa falhar não cancela a outra ───────────────────────────────
  const tick4 = espiao.tick()
  await respira()
  ok('o tick que quebra é um tick de verdade', vezes(VARRER) === 3, vezes(VARRER))
  quebrar(new Error('banco fora'))                       // a do plantão quebra
  await respira()
  ok('a do plantão falhou e a do fluxo rodou mesmo assim', vezes(INBOUND) === 3, vezes(INBOUND))
  ok('  com o erro da primeira registrado',
    espiao.logs.error.some((a) => JSON.stringify(a).includes('varredura do plantão falhou')), espiao.logs.error)
  quebrar(new Error('motor fora'))                       // e a do fluxo também
  await tick4
  ok('  e o erro da segunda também',
    // O JSON escapa as aspas do nome da tarefa, então a busca é pelas duas
    // partes e não pela frase literal.
    espiao.logs.error.some((a) => /sem-resposta.*falhou/.test(JSON.stringify(a))), espiao.logs.error)

  // ── A trava libera MESMO quando o tick quebra ────────────────────────────
  // Sem o `finally`, o agendador morreria calado aqui.
  const tick5 = espiao.tick()
  await respira()
  ok('depois dos erros o relógio continua andando', vezes(VARRER) === 4, vezes(VARRER))
  responder({ body: { data: { avisou: false } } })
  await respira()
  responder({ body: { data: {} } })
  await tick5

  // ── App desligado: não varre, e a trava não fica presa ───────────────────
  const antes = vezes(VARRER)
  const appParado = appFalso({ status: 'inactive' })
  espiao.tick = null
  iniciarAgendadorPortalSuporte(appParado)
  await espiao.tick()
  ok('app inativo não é varrido', vezes(VARRER) === antes, vezes(VARRER))

  // Mesmo tick, agora com o app ativo de novo: se o `return` de cima tivesse
  // deixado `rodando` em true, este tick pularia.
  espiao.tick = null
  iniciarAgendadorPortalSuporte(appFalso())
  const tick6 = espiao.tick()
  await respira()
  ok('  e a trava não ficou presa pelo caminho do return',
    vezes(VARRER) === antes + 1, vezes(VARRER))
  responder()
  await respira()
  responder()
  await tick6

  // ── Arquivamento das conversas, de hora em hora (28/11/2026) ─────────────
  // A conta é do boot: todos os ticks de cima rodaram nos primeiros minutos.
  ok('logo depois do boot, nenhum tick arquiva', vezes(ARQUIVAR) === 0, vezes(ARQUIVAR))
  ok('  nem preenche prévias', vezes(PREVIAS) === 0, vezes(PREVIAS))
  const relogioReal = Date.now
  try {
    // Primeira rodada cedo: 5 min o arquivamento, 10 min as prévias.
    const tickAos = async (min) => {
      Date.now = () => relogioReal() + min * 60_000
      const t = espiao.tick()
      await respira()
      while (pendente()) { responder(); await respira() }
      await t
      return vezes(ARQUIVAR) + ',' + vezes(PREVIAS)
    }
    espiao.tick = null
    iniciarAgendadorPortalSuporte(appFalso())
    let conta = await tickAos(4)
    ok('aos 4 min da subida, nenhuma das duas rodou', conta === '0,0', conta)
    conta = await tickAos(6)
    ok('aos 6 min, só o arquivamento rodou', conta === '1,0', conta)
    conta = await tickAos(9)
    ok('aos 9 min, as prévias ainda não', conta === '1,0', conta)
    conta = await tickAos(11)
    ok('aos 11 min, as prévias rodaram, uma vez', conta === '1,1', conta)
    conta = await tickAos(50)
    ok('e depois da primeira, só de hora em hora', conta === '1,1', conta)

    Date.now = () => relogioReal() + 72 * 60_000
    espiao.tick = null
    iniciarAgendadorPortalSuporte(appFalso())
    const t1 = espiao.tick()
    await respira()
    const doPlantao = responder()
    await respira()
    responder()
    await respira()
    ok('passada uma hora, o tick chama o arquivamento', vezes(ARQUIVAR) === 2, espiao.chamadas.map((c) => c.path))
    ok('  depois das outras tarefas', espiao.chamadas[espiao.chamadas.length - 1].path === ARQUIVAR,
      espiao.chamadas.slice(-3).map((c) => c.path))
    const doArquivo = pendente()
    ok('  com a mesma prova de origem',
      !!doArquivo && doArquivo.ctx.agendadorInterno === doPlantao.ctx.agendadorInterno, doArquivo && doArquivo.ctx)
    responder({ body: { data: { arquivadas: 7, falhas: 0, restantes: 3, falhas_de_leitura: 0 } } })
    await respira()
    // ── Prévias das conversas, de hora em hora (30/11/2026) ──
    ok('passada uma hora, o tick chama o preenchimento das prévias', vezes(PREVIAS) === 2, espiao.chamadas.map((c) => c.path))
    ok('  depois do arquivamento', espiao.chamadas[espiao.chamadas.length - 1].path === PREVIAS,
      espiao.chamadas.slice(-2).map((c) => c.path))
    const dasPrevias = pendente()
    ok('  com a mesma prova de origem',
      !!dasPrevias && dasPrevias.ctx.agendadorInterno === doPlantao.ctx.agendadorInterno, dasPrevias && dasPrevias.ctx)
    responder({ body: { data: { preenchidas: 12, sem_mensagem: 1, falhas: 0, restantes: 18, falhas_de_leitura: 0 } } })
    await t1
    ok('  e deixa no log quantas preencheu',
      espiao.logs.info.some((a) => JSON.stringify(a).includes('preenchidas') && JSON.stringify(a).includes('12')), espiao.logs.info)
    ok('  e deixa no log quantas arquivou',
      espiao.logs.info.some((a) => JSON.stringify(a).includes('arquivadas') && JSON.stringify(a).includes('7')), espiao.logs.info)

    const t2 = espiao.tick()
    await respira(); responder(); await respira(); responder(); await respira()
    ok('o tick seguinte, na mesma hora, não arquiva de novo', vezes(ARQUIVAR) === 2, vezes(ARQUIVAR))
    ok('  nem preenche de novo', vezes(PREVIAS) === 2, vezes(PREVIAS))
    // Se arquivou (o defeito), responde para o tick terminar e o teste seguir.
    while (pendente()) { responder(); await respira() }
    await t2

    Date.now = () => relogioReal() + 144 * 60_000
    const t3 = espiao.tick()
    await respira(); responder(); await respira(); responder(); await respira()
    ok('na hora seguinte arquiva outra vez', vezes(ARQUIVAR) === 3, vezes(ARQUIVAR))
    quebrar(new Error('banco fora'))
    await respira()
    ok('  a falha do arquivamento não impede o preenchimento', vezes(PREVIAS) === 3, vezes(PREVIAS))
    quebrar(new Error('banco fora'))
    await t3
    ok('  e a falha do preenchimento também vai para o log',
      espiao.logs.error.some((a) => JSON.stringify(a).includes('prévias')), espiao.logs.error)
    ok('  e a falha vai para o log, sem travar o relógio',
      espiao.logs.error.some((a) => JSON.stringify(a).includes('arquivamento')), espiao.logs.error)
    const t4 = espiao.tick()
    await respira()
    ok('  o tick seguinte entra normalmente', pendente() && pendente().path === VARRER, pendente() && pendente().path)
    responder(); await respira(); responder(); await t4
    ok('  e a falha não faz repetir a cada minuto', vezes(ARQUIVAR) === 3 && vezes(PREVIAS) === 3,
      { arquivar: vezes(ARQUIVAR), previas: vezes(PREVIAS) })
  } finally {
    Date.now = relogioReal
  }

  // ── Rota ausente: fala, em vez de ficar quieto ───────────────────────────
  espiao.rotas = []
  espiao.tick = null
  iniciarAgendadorPortalSuporte(appFalso())
  await espiao.tick()
  ok('rota ausente no registry vira erro no log',
    espiao.logs.error.some((a) => JSON.stringify(a).includes('registry')), espiao.logs.error)

  // ── onClose para o relógio ───────────────────────────────────────────────
  const servidor = require('node:fs').readFileSync(path.resolve(__dirname, '../../../../packages/api/src/server.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '')
  const iGancho = servidor.indexOf('prepararAgendadorPortalSuporte(app)')
  const iListen = servidor.indexOf('await app.listen(')
  const iLiga = servidor.indexOf('iniciarAgendadorPortalSuporte(app)')
  ok('o server.ts registra o gancho antes do listen e liga o relógio depois',
    iGancho > 0 && iGancho < iListen && iListen < iLiga, { iGancho, iListen, iLiga })

  await espiao.hooks.onClose()
  ok('fechar a API para o relógio', espiao.paradas > 0, espiao.paradas)

  fim()
}

rodar().catch((err) => { console.error(err); process.exit(1) })
