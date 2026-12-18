/**
 * O motor de triagem (`_triagem` de 485): roda depois de a mensagem do
 * cliente estar gravada, e também quando o agendador pede para seguir a saída
 * "sem resposta" (`seguirPorta: 'timeout'`, a tarefa de `motor/sem-resposta.ts`).
 *
 * Ordem do que ele faz, igual à de lá:
 *   1. conversa com dono: avisa o dono por push (se a mensagem é do cliente) e cala;
 *   2. robô pausado por humano: cala;
 *   3. saída "sem resposta" pedida pelo agendador: confere o prazo do card no
 *      fluxo publicado e caminha pela saída `timeout`;
 *   4. renova o carimbo da espera, se havia;
 *   5. IA ligada: teto de 3 respostas, chave e prompt; responde e para;
 *   6. menu desligado: rodízio (se ligado) e para;
 *   7. fluxo publicado: na fila e já falamos → espera (e varre o plantão);
 *      sem card → caminha da raiz; card pergunta → valida; card menu → escolhe.
 *
 * O que mudou de lugar, sem mudar o resultado:
 *   - os dados do WhatsApp vêm do banco próprio (`T.*`); a plataforma
 *     (SystemSettings, Profile, SupportSchedule, push, segredos) pelo `ctx.plat`;
 *   - "agora" é o `ctx.relogio`, lido a cada uso como os `Date.now()` de lá;
 *   - a espera do card "Atraso" é `dormir` (injetável: o teste não espera);
 *   - leituras que lá eram cortadas em 500 (abertas da varredura do plantão,
 *     todas as conversas do rodízio) são completas (mudança nº 3).
 *
 * Reproduzido de propósito, para registro: o card de ETIQUETA não faz nada.
 * `_mexerEtiquetas` lia `ctx.models.WaTag` e `ctx.models.WaConversationTag`,
 * nomes que não existem (os models são `WaTags` e `WaConversationTags`), e
 * saía logo no começo. Ver `mexerEtiquetas` abaixo.
 */
import { ClienteAvisa } from '../avisa/cliente.js'
import { avConfig, avContagem, avCuidada, avDaVez, avHora, avRenderizar } from '../conversas/avisos.js'
import { contaDoToken, tokenDaConta } from '../conversas/conta.js'
import { enfileirarPush } from '../conversas/push.js'
import { T } from '../db/esquema.js'
import { agoraIso, type Contexto } from '../nucleo/contexto.js'
import { escolher, fluxoNoAr, indexar, textoDoMenu, validarResposta, type Grafo, type No } from './grafo.js'
import { Expediente, horarioConfig } from './horario.js'
import { enfileirarPushFila } from './push-fila.js'

type Obj = Record<string, any>

export type Dormir = (ms: number) => Promise<void>
export const dormirDeVerdade: Dormir = (ms) => new Promise((r) => setTimeout(r, ms))

export type OpcoesTriagem = {
  /** A porta que o agendador pede para seguir (`'timeout'`). */
  seguirPorta?: string | null
  /** O instante de referência do agendador para o prazo. */
  agoraMs?: number
  /** A mensagem que disparou é NOSSA (o `ctx.body.from_me` de lá). */
  deNos?: boolean
  dormir?: Dormir
}

export type ResultadoPorta = { seguiu: boolean; motivo?: string; faltam_min?: number; de?: string; para?: string }

const TETO_ESPERA_CARD = 3
const TETO_ESPERA_TOTAL = 6
const CAMPOS_RESPOSTA: Record<string, 1> = { resposta_1: 1, resposta_2: 1, resposta_3: 1, documento: 1, email_informado: 1, telefone_informado: 1 }
const URL_INBOX = 'https://suporte.arara-tech.com/inbox'

/** Id como `prefixo_<ms base 36><n caracteres aleatórios>`, os que o motor gerava. */
function idCom(ctx: Pick<Contexto, 'relogio'>, prefixo: string, n: number): string {
  return prefixo + '_' + ctx.relogio.agora().toString(36) + Math.random().toString(36).slice(2, 2 + n)
}

/** `_carregarGrafo`: o fluxo no ar, já indexado; sem fluxo ou sem card, `null`. */
export async function carregarGrafo(ctx: Pick<Contexto, 'db'>): Promise<(GrafoCarregado) | null> {
  let g: any = null
  let noAr: Obj | null = null
  try {
    noAr = fluxoNoAr(await T.fluxos.buscar(ctx.db))
    g = noAr ? noAr.published : null
    if (typeof g === 'string') g = JSON.parse(g)
  } catch {
    return null
  }
  if (!g || !g.nodes || !g.nodes.length) return null
  return { grafo: g as Grafo, fluxoNoAr: noAr, ...indexar(g as Grafo) }
}
export type GrafoCarregado = { grafo: Grafo; fluxoNoAr: Obj | null; porId: Record<string, No>; saidas: Record<string, string> }

export async function triagem(ctx: Contexto, conv: Obj, textoCliente: unknown, opcoes: OpcoesTriagem = {}): Promise<ResultadoPorta | undefined> {
  const db = ctx.db
  const dormir = opcoes.dormir ?? dormirDeVerdade
  const agora = agoraIso(ctx)
  const portaForcada = opcoes.seguirPorta || null
  const agoraMs = () => ctx.relogio.agora()

  const ligado = (linha: Obj | null, chave: string) => !!linha && (linha[chave] === true || linha[chave] === 'true')
  let cfg: Obj | null = null
  try {
    cfg = (((await ctx.plat.models.SystemSettings.findMany({})) || []) as Obj[])[0] || null
  } catch {
    /* sem configuração */
  }
  const menuLigado = ligado(cfg, 'waMenuEnabled')
  const rodizioLigado = ligado(cfg, 'waAutoAssignEnabled')
  const iaLigada = ligado(cfg, 'waIaEnabled')

  // Humano no comando: o bot cala; mensagem do cliente avisa o dono.
  const jaTemAtendente = !!(conv.assigned_to_id || conv.assignedToId)
  if (jaTemAtendente) {
    if (opcoes.deNos !== true) {
      await enfileirarPush(
        ctx, conv.assigned_to_id || conv.assignedToId, 'minha_conversa',
        'Mensagem de ' + (conv.contact_name || conv.remote_jid || 'cliente'),
        String(textoCliente || '').slice(0, 140),
        '/inbox?c=' + encodeURIComponent(conv.id),
      )
    }
    return undefined
  }

  const pausadoAte = String(conv.robo_pausado_ate || conv.roboPausadoAte || '')
  if (pausadoAte && pausadoAte > agora) return undefined

  // ── Envio, pela conta DA CONVERSA ─────────────────────────────────────────
  const token = await tokenDaConta(ctx, contaDoToken(conv))
  const avisa = token ? new ClienteAvisa(ctx, token) : null
  let enviadas = 0
  const numeroDoCliente = () => {
    let numero = String(conv.remote_jid || '').replace(/[^0-9]/g, '')
    if (numero.length <= 11) numero = '55' + numero
    return numero
  }
  const evento = async (prefixo: string, kind: string, payload: Obj) => {
    try {
      await T.eventos.criar(db, { id: idCom(ctx, prefixo, 4), conversation_id: conv.id, kind, payload: JSON.stringify(payload), created_at: agoraIso(ctx) })
    } catch {
      /* registro é extra */
    }
  }
  const gravarFalaDoRobo = async (texto: string) => {
    try {
      await T.mensagens.criar(db, {
        id: idCom(ctx, 'wam', 6),
        conversation_id: conv.id,
        message_id: 'bot_' + ctx.relogio.agora(),
        from_me: true,
        sender_name: 'Atendimento automático',
        body: texto,
        timestamp: agoraIso(ctx),
        created_at: agoraIso(ctx),
      })
    } catch {
      /* não derruba o motor */
    }
  }

  /** `_dizer`: até 4 envios por entrada; confere a resposta ANTES de gravar. */
  async function dizer(texto: unknown): Promise<void> {
    if (!texto || enviadas >= 4 || !avisa) return
    enviadas++
    const numero = numeroDoCliente()
    let r: Awaited<ReturnType<ClienteAvisa['enviarTexto']>> | null = null
    try {
      r = await avisa.enviarTexto(numero, texto as string)
    } catch {
      r = null
    }
    if (!r || r.status >= 300) {
      await evento('env', 'envio_falhou', { para: numero, http: r ? r.status : null, resposta: String((r && r.body) || '').slice(0, 300) })
      return
    }
    await gravarFalaDoRobo(texto as string)
  }

  /** `_cortar`: corta no espaço mais próximo. */
  function cortar(texto: unknown, limite: number): string {
    const t = String(texto || '').trim()
    if (t.length <= limite) return t
    let pedaco = t.slice(0, limite - 1)
    const espaco = pedaco.lastIndexOf(' ')
    if (espaco > limite * 0.6) pedaco = pedaco.slice(0, espaco)
    return pedaco + '…'
  }

  /** `_dizerLista`: menu clicável; `false` manda cair no menu numerado. */
  async function dizerLista(pergunta: unknown, ops: Obj[]): Promise<boolean> {
    if (!avisa || enviadas >= 4 || !ops || !ops.length) return false
    const numero = numeroDoCliente()
    const linhas: Obj[] = []
    for (let i = 0; i < ops.length && i < 10; i++) {
      linhas.push({ title: cortar(ops[i].label, 24), description: cortar(ops[i].label, 72), rowId: String(ops[i].id) })
    }
    try {
      const r = await avisa.enviarLista(numero, String(pergunta || '').slice(0, 1024), 'Ver opções', [{ title: 'Opções', rows: linhas }])
      if (!r || r.status >= 300) {
        await evento('env', 'lista_falhou', { http: r ? r.status : null, resposta: String((r && r.body) || '').slice(0, 300) })
        return false
      }
      await evento('env', 'lista_enviada', { http: r.status, resposta: String(r.body || '').slice(0, 300) })
    } catch {
      return false
    }
    enviadas++
    const resumo = [pergunta]
    for (let k = 0; k < linhas.length; k++) resumo.push('• ' + ops[k].label)
    await gravarFalaDoRobo(resumo.join('\n'))
    return true
  }

  // ── Horário ──────────────────────────────────────────────────────────────
  const exp = new Expediente(horarioConfig(cfg), agoraMs)
  const comVariaveis = (texto: unknown): any => {
    if (!texto) return texto
    const nome = String(conv.contact_name || conv.contactName || '').trim()
    return String(texto)
      .replace(/\{\{\s*nome\s*\}\}/gi, nome || 'tudo bem')
      .replace(/\{\{\s*proxima_abertura\s*\}\}/gi, () => exp.textoProximaAbertura())
  }

  // ── Rodízio ──────────────────────────────────────────────────────────────
  async function rodizio(): Promise<Obj | null> {
    if (!rodizioLigado) return null
    let perfis: Obj[] = []
    try {
      perfis = ((await ctx.plat.models.Profile.findMany({})) || []) as Obj[]
    } catch {
      return null
    }
    const papeisValidos: Record<string, 1> = { support: 1, developer: 1, admin: 1, master: 1, member: 1, agent: 1 }
    let candidatos = perfis.filter((p) => p && p.role && papeisValidos[String(p.role).toLowerCase()] && p.active !== false)
    if (!candidatos.length) return null
    const presenca: Record<string, Obj> = {}
    try {
      for (const a of await T.agentes.buscar(db)) presenca[String(a.profile_id || a.profileId)] = a
    } catch {
      /* sem presença */
    }
    candidatos = candidatos.filter((p) => {
      const a = presenca[String(p.id)]
      return a && (a.online === true || a.online === 'true')
    })
    if (!candidatos.length) return null
    let todas: Obj[] = []
    try {
      todas = (await T.conversas.buscar(db)) || []
    } catch {
      /* conta a menos: distribui pior, não duplica */
    }
    const abertas: Record<string, number> = {}
    const ultima: Record<string, string> = {}
    for (const c of todas) {
      const dono = c.assigned_to_id || c.assignedToId
      if (!dono) continue
      const quando = String(c.assigned_at || c.updated_at || '')
      if (!ultima[dono] || quando > ultima[dono]) ultima[dono] = quando
      if (String(c.status || 'open') !== 'closed' && c.phase !== 'resolvido') abertas[dono] = (abertas[dono] || 0) + 1
    }
    const comVaga = candidatos.filter((p) => {
      const a = presenca[String(p.id)] || {}
      const teto = Number(a.max_concurrent || a.maxConcurrent || 5)
      return (abertas[p.id] || 0) < teto
    })
    if (!comVaga.length) return null
    comVaga.sort((a, b) => {
      const ua = ultima[a.id] || ''
      const ub = ultima[b.id] || ''
      if (ua !== ub) return ua < ub ? -1 : 1
      return (abertas[a.id] || 0) - (abertas[b.id] || 0)
    })
    return comVaga[0] || null
  }

  // ── Aviso ao plantonista ─────────────────────────────────────────────────
  const telPlantao = (perfil: Obj | null): string | null => {
    const cru = String((perfil && (perfil.phone || perfil.telefone)) || '').replace(/[^0-9]/g, '')
    if (cru.length < 10) return null
    return cru.length === 10 || cru.length === 11 ? '55' + cru : cru
  }
  async function filaDePlantao(): Promise<Array<{ id: string; tel: string; nome: string | null }>> {
    const rel = exp.rel()
    let linhas: Obj[] = []
    try {
      linhas = ((await ctx.plat.models.SupportSchedule.findMany({})) || []) as Obj[]
    } catch {
      return []
    }
    let melhor: { origem: string; ids: unknown[] } | null = null
    let peso = 0
    const PESOS: Record<string, number> = { plantao: 3, diario: 2, semanal: 1 }
    for (const row of linhas) {
      let cand: { origem: string; ids: unknown[] } | null = null
      const dData = String(row.date || row.data || '').slice(0, 10)
      if (dData) {
        const tipo = String(row.type || '').toLowerCase()
        if (tipo === 'warroom' || tipo === 'war_room') continue
        if (dData !== rel.data) continue
        cand = { origem: String(row.kind || '') === 'plantao' ? 'plantao' : 'diario', ids: Array.isArray(row.agent_ids) ? row.agent_ids : [] }
      } else if (row.week_start) {
        const ini = String(row.week_start).slice(0, 10)
        const fim = String(row.week_end || row.week_start).slice(0, 10)
        if (rel.data < ini || rel.data > fim) continue
        const ordem: string[] = []
        for (const campo of ['n1_assigned', 'n2_assigned', 'n3_assigned', 'backup_assigned']) {
          if (row[campo] && ordem.indexOf(String(row[campo])) < 0) ordem.push(String(row[campo]))
        }
        cand = { origem: 'semanal', ids: ordem }
      }
      if (!cand) continue
      if (PESOS[cand.origem] > peso) { melhor = cand; peso = PESOS[cand.origem] }
    }
    if (!melhor || !melhor.ids.length) return []
    const fila: Array<{ id: string; tel: string; nome: string | null }> = []
    for (const id of melhor.ids) {
      let perfil: Obj | null = null
      try {
        perfil = (await ctx.plat.models.Profile.findById(String(id))) as Obj | null
      } catch {
        perfil = null
      }
      const tel = telPlantao(perfil)
      if (tel) fila.push({ id: String(id), tel, nome: (perfil && (perfil.full_name || perfil.name)) || null })
    }
    return fila
  }
  /** `_mandarPara`: as variantes do nono dígito, até o provedor aceitar. */
  async function mandarPara(tel: string, texto: string, contaId: unknown): Promise<Obj> {
    const tk = await tokenDaConta(ctx, contaId)
    if (!tk) return { ok: false, motivo: 'sem token' }
    const cli = new ClienteAvisa(ctx, tk)
    const candidatos = [tel]
    if (tel.length === 13) candidatos.push(tel.slice(0, 4) + tel.slice(5))
    else if (tel.length === 12) candidatos.push(tel.slice(0, 4) + '9' + tel.slice(4))
    let ultimo: Obj | null = null
    for (const c of candidatos) {
      try {
        ultimo = await cli.enviarTexto(c, texto)
      } catch {
        ultimo = null
      }
      if (ultimo && ultimo.status < 300) return { ok: true, status: ultimo.status, digitos: c.length }
    }
    return { ok: false, status: ultimo ? ultimo.status : null }
  }
  async function avisarPlantonista(conversas: Obj[]): Promise<Obj> {
    if (!conversas.length) return { avisou: false, motivo: 'nada na fila' }
    const fila = await filaDePlantao()
    if (!fila.length) return { avisou: false, motivo: 'sem plantonista com telefone' }
    const avCfg = await avConfig(ctx)
    const fuso = exp.h.fuso
    const linhas = conversas.slice(0, 3).map((c) => {
      const quem = c.contact_name || c.contactName || String(c.remote_jid || '').replace(/@.*$/, '')
      const desde = avHora(c.aguardando_desde, fuso)
      return '• ' + quem + (desde ? ' (desde ' + desde + ')' : '')
    })
    const q1 = conversas[0].contact_name || conversas[0].contactName || String(conversas[0].remote_jid || '').replace(/@.*$/, '')
    const d1 = avHora(conversas[0].aguardando_desde, fuso)
    const texto = conversas.length === 1
      ? avRenderizar('texto_uma', avCfg.texto_uma, { nome: q1, desde: d1 }) + '\n\n' + URL_INBOX + '?c=' + encodeURIComponent(conversas[0].id)
      : avRenderizar('texto_varias', avCfg.texto_varias, {
          quantas: conversas.length,
          lista: linhas.join('\n') + (conversas.length > 3 ? '\n• e mais ' + (conversas.length - 3) : ''),
        }) + '\n\n' + URL_INBOX
    let desfecho: Obj | null = null
    let quem: { id: string } | null = null
    for (const p of fila) {
      desfecho = await mandarPara(p.tel, texto, contaDoToken(conversas[0]))
      quem = p
      if (desfecho.ok) break
    }
    const agoraAv = agoraIso(ctx)
    const janela = String(exp.inicioDaJanelaDePlantao(agoraMs()))
    for (const c of conversas) {
      try {
        await T.conversas.atualizar(db, c.id, { aviso_plantao_em: agoraAv, aviso_plantao_n: avContagem(c, janela), aviso_plantao_janela: janela, updated_at: agoraAv })
      } catch {
        /* segue para as outras */
      }
    }
    try {
      await T.eventos.criar(db, {
        id: idCom(ctx, 'avp', 4),
        conversation_id: conversas[0].id,
        kind: 'aviso_plantao',
        payload: JSON.stringify({
          para: quem ? quem.id : null,
          enviado: !!(desfecho && desfecho.ok),
          http: desfecho ? desfecho.status : null,
          conversas: conversas.length,
          recibo: 'a Avisa não confirma entrega',
        }),
        created_at: agoraAv,
      })
    } catch {
      /* registro é extra */
    }
    return { avisou: !!(desfecho && desfecho.ok), para: quem ? quem.id : null }
  }
  /** `_varrerFila`: dentro da janela, junta quem espera e manda UM aviso. */
  async function varrerFila(atual: Obj | null): Promise<Obj> {
    if (!exp.emPlantao()) return { varreu: false, motivo: 'fora da janela de plantão' }
    const ms = agoraMs()
    const avP = await avConfig(ctx)
    const janela = String(exp.inicioDaJanelaDePlantao(ms))
    const iso = new Date(ms).toISOString()
    let abertas: Obj[] = []
    try {
      // Mudança nº 3: todas as abertas (lá, até 500).
      abertas = await T.conversas.buscar(db, { status: 'open' })
    } catch {
      abertas = []
    }
    const esperando: Obj[] = []
    for (const c of abertas) {
      if (c.is_group || c.isGroup) continue
      if (!c.aguardando_desde) continue
      if (avCuidada(c, iso)) continue
      if (!avDaVez(c, janela, ms)) continue
      if (!exp.prazoDeAvisoVencido(c, ms, avP.prazo_min)) continue
      esperando.push(c)
    }
    if (atual && !esperando.some((c) => c.id === atual.id) && avDaVez(atual, janela, ms) && exp.prazoDeAvisoVencido(atual, ms, avP.prazo_min)) {
      esperando.push(atual)
    }
    esperando.sort((a, b) => (String(a.aguardando_desde || '') < String(b.aguardando_desde || '') ? -1 : 1))
    if (!esperando.length) return { varreu: true, avisou: false, motivo: 'ninguém novo na fila' }
    const r = await avisarPlantonista(esperando)
    return { varreu: true, avisou: r.avisou, para: r.para, conversas: esperando.length }
  }

  const textoHandoffPadrao = () => {
    const cru = cfg && (cfg.waTextoHandoff || cfg.wa_texto_handoff)
    const t = String(cru == null ? '' : cru).trim()
    return t || 'Nossa equipe já foi avisada e entra em contato em instantes.'
  }
  const notificarAtribuida = async (escolhido: Obj) => {
    await ctx.plat.notify({
      userId: String(escolhido.id),
      title: 'Conversa atribuída a você',
      body: 'A conversa com ' + (conv.contact_name || conv.remote_jid || 'cliente') + ' entrou na sua fila pelo rodízio.',
      severity: 'info',
      href: URL_INBOX + '?c=' + encodeURIComponent(conv.id),
      sourceApp: 'portal-suporte',
    })
  }
  async function entregarAoHumano(texto: unknown): Promise<void> {
    await dizer(texto)
    const patch: Obj = { menu_node: null, fluxo_esperando_desde: null, phase: 'em_atendimento', updated_at: agora }
    let precisaAvisarPlantao = false
    const escolhido = await rodizio()
    if (escolhido) {
      patch.assigned_to_id = escolhido.id
      patch.assigned_at = agora
      try {
        await notificarAtribuida(escolhido)
      } catch {
        /* o sino é extra */
      }
      await enfileirarPush(
        ctx, escolhido.id, 'minha_conversa', 'Conversa atribuída a você',
        (conv.contact_name || conv.remote_jid || 'cliente') + ' entrou na sua fila.',
        '/inbox?c=' + encodeURIComponent(conv.id),
      )
    } else {
      patch.phase = 'novo'
      if (!conv.aguardando_desde) patch.aguardando_desde = agora
      precisaAvisarPlantao = true
      await enfileirarPushFila(
        ctx, 'Conversa nova na fila',
        (conv.contact_name || conv.remote_jid || 'Um cliente') + ' está esperando atendimento.',
        '/inbox?c=' + encodeURIComponent(conv.id),
      )
    }
    try {
      await T.conversas.atualizar(db, conv.id, patch)
    } catch {
      /* o estado fica o anterior */
    }
    if (precisaAvisarPlantao) {
      try {
        await varrerFila(Object.assign({}, conv, patch))
      } catch {
        /* aviso é extra */
      }
    }
  }

  // ── O grafo (preenchido pelo desvio "sem resposta" ou pela seleção normal) ─
  let grafo: Grafo | null = null
  let porId: Record<string, No> = {}
  let saidas: Record<string, string> = {}

  /** `_mexerEtiquetas`: lia `WaTag`/`WaConversationTag`, que não existem — saía aqui. Reproduzido. */
  async function mexerEtiquetas(_dados: unknown): Promise<void> {
    return
  }

  const carimbarEspera = (no: No): Obj => {
    const m = Math.round(Number((no && no.data && no.data.semRespostaMin) || 0))
    if (!(m > 0) || !isFinite(m)) return { fluxo_esperando_desde: null }
    return { fluxo_esperando_desde: agora }
  }
  let esperado = 0

  /** `_caminhar`: anda até 12 passos, até parar num card que espera ou numa pessoa. */
  async function caminhar(idInicial: string | undefined): Promise<void> {
    let idNo = idInicial
    for (let passo = 0; passo < 12; passo++) {
      const no = idNo !== undefined ? porId[idNo] : undefined
      if (!no) return
      const tipo = no.type
      // Sem `|| {}`: card sem `data` lança, como lá (`no.data.text`).
      const data = no.data as Obj
      if (tipo === 'menu') {
        let tentarLista = false
        try { tentarLista = ligado(cfg, 'waListaClicavel') } catch { /* numerado */ }
        const saiuLista = tentarLista ? await dizerLista(data.text, data.options || []) : false
        if (!saiuLista) await dizer(comVariaveis(textoDoMenu(no)))
        try {
          await T.conversas.atualizar(db, conv.id, Object.assign({ menu_node: no.id, phase: 'triagem', updated_at: agora }, carimbarEspera(no)))
        } catch { /* segue */ }
        return
      }
      if (tipo === 'content') {
        if (no.data && no.data.umaVezPorJanela) {
          const avisadoEm = conv.ausencia_avisada_em || conv.ausenciaAvisadaEm || null
          if (avisadoEm) {
            const reabre = exp.proximaAbertura(avisadoEm)
            // Sem fuso no texto, como lá: a data é lida no fuso do processo.
            const reabreMs = reabre ? new Date(reabre.data + 'T' + reabre.hora + ':00').getTime() : null
            if (reabreMs === null || reabreMs > agoraMs()) return
          }
          try {
            await T.conversas.atualizar(db, conv.id, { ausencia_avisada_em: agora, fora_do_horario: true, updated_at: agora })
          } catch { /* segue */ }
        }
        await dizer(comVariaveis(data.text))
        const proximo = saidas[no.id + '|next']
        if (!proximo) {
          try { await T.conversas.atualizar(db, conv.id, { menu_node: null, updated_at: agora }) } catch { /* segue */ }
          return
        }
        idNo = proximo
        continue
      }
      if (tipo === 'condition') {
        const check = String((no.data && no.data.check) || 'businessHours')
        const resp = check === 'hasTicket' ? !!(conv.ticket_id || conv.ticketId) : exp.estaAberto()
        idNo = saidas[no.id + '|' + (resp ? 'true' : 'false')]
        if (!idNo) return
        continue
      }
      if (tipo === 'question') {
        await dizer(comVariaveis(data.text))
        try {
          await T.conversas.atualizar(db, conv.id, Object.assign({ menu_node: no.id, phase: 'triagem', pergunta_tentativas: 0, updated_at: agora }, carimbarEspera(no)))
        } catch { /* segue */ }
        return
      }
      if (tipo === 'tag') {
        await mexerEtiquetas(no.data)
        idNo = saidas[no.id + '|next']
        if (!idNo) return
        continue
      }
      if (tipo === 'delay') {
        const pedido = Number((no.data && no.data.seconds) || 0)
        const cabe = Math.max(0, Math.min(pedido, TETO_ESPERA_CARD, TETO_ESPERA_TOTAL - esperado))
        if (cabe > 0) {
          esperado += cabe
          await dormir(cabe * 1000)
        }
        idNo = saidas[no.id + '|next']
        if (!idNo) return
        continue
      }
      // handoff — e assistant/random/integration, ainda não executados.
      await entregarAoHumano(comVariaveis(data.text || textoHandoffPadrao()))
      return
    }
  }

  // ── Saída "sem resposta", pedida pelo agendador (antes da IA) ─────────────
  if (portaForcada) {
    if (jaTemAtendente || !menuLigado) return { seguiu: false, motivo: 'conversa não está mais com o robô' }
    const gf = await carregarGrafo(ctx)
    if (!gf) return { seguiu: false, motivo: 'sem fluxo publicado' }
    const paradoEm = conv.menu_node ? gf.porId[conv.menu_node] : null
    if (!paradoEm) return { seguiu: false, motivo: 'o card onde a conversa parou não está no fluxo publicado' }
    let prazoMin = Math.round(Number((paradoEm.data && paradoEm.data.semRespostaMin) || 0))
    if (!(prazoMin > 0) || !isFinite(prazoMin)) {
      return { seguiu: false, motivo: 'o card não espera resposta (prazo 0 ou removido na republicação)' }
    }
    if (prazoMin > 1440) prazoMin = 1440
    const desdeMs = new Date(String(conv.fluxo_esperando_desde || '')).getTime()
    const agoraRef = Number(opcoes.agoraMs) || agoraMs()
    if (isNaN(desdeMs)) return { seguiu: false, motivo: 'carimbo de espera ilegível' }
    if (agoraRef < desdeMs + prazoMin * 60000) {
      return { seguiu: false, motivo: 'dentro do prazo', faltam_min: Math.ceil((desdeMs + prazoMin * 60000 - agoraRef) / 60000) }
    }
    const destino = gf.saidas[conv.menu_node + '|' + portaForcada]
    if (!destino || !gf.porId[destino]) return { seguiu: false, motivo: 'a saída "sem resposta" não está ligada' }
    grafo = gf.grafo
    porId = gf.porId
    saidas = gf.saidas
    // A espera é limpa ANTES de caminhar: "uma vez por parada" vale mesmo com erro.
    try {
      await T.conversas.atualizar(db, conv.id, { fluxo_esperando_desde: null, menu_node: null, updated_at: agora })
    } catch { /* segue */ }
    conv.fluxo_esperando_desde = null
    conv.menu_node = null
    await caminhar(destino)
    return { seguiu: true, de: paradoEm.id, para: destino }
  }

  // ── O cliente escreveu: o prazo de "sem resposta" recomeça ──────────────
  if (conv.fluxo_esperando_desde) {
    try { await T.conversas.atualizar(db, conv.id, { fluxo_esperando_desde: agora, updated_at: agora }) } catch { /* segue */ }
    conv.fluxo_esperando_desde = agora
  }

  // ── IA ───────────────────────────────────────────────────────────────────
  if (iaLigada) {
    let iaCfg: Obj | null = null
    try {
      let linhaCfg: any = cfg && cfg.wa_ia
      if (typeof linhaCfg === 'string') {
        try { linhaCfg = JSON.parse(linhaCfg) } catch { linhaCfg = null }
      }
      iaCfg = linhaCfg
    } catch { /* sem configuração */ }
    const iaModelo = (iaCfg && iaCfg.modelo) || 'claude-opus-4-8'
    const iaNivel = (iaCfg && iaCfg.nivel) || 'conservadora'
    const iaVersao = (iaCfg && iaCfg.versao) || 0
    const iaPrompt = (iaCfg && iaCfg.promptMontado) || null

    // O teto conta as respostas da IA nesta conversa, pelas duas grafias do campo.
    let respostasIa = 0
    let leituraIaFalhou = false
    try {
      const eventos: Obj[] = []
      const vistos: Record<string, true> = {}
      for (const campo of ['conversation_id', 'conversationId']) {
        let lidos: Obj[] = []
        try {
          lidos = await T.eventos.buscar(db, { [campo]: conv.id })
        } catch {
          lidos = []
          leituraIaFalhou = true
        }
        for (const l of lidos) {
          const chave = l.id != null ? String(l.id) : ''
          if (chave && vistos[chave]) continue
          if (chave) vistos[chave] = true
          eventos.push(l)
        }
      }
      for (const ev of eventos) {
        if (String(ev.conversation_id || ev.conversationId || '') === String(conv.id) && ev.kind === 'ia_resposta') respostasIa++
      }
    } catch {
      leituraIaFalhou = true
    }
    // Sem como contar, a IA não responde esta mensagem (nem entrega).
    if (leituraIaFalhou) return undefined

    let chaveIa: string | null = null
    try { chaveIa = await ctx.plat.secrets.get('ia_api_key') } catch { /* sem chave */ }

    if (respostasIa >= 3) {
      await entregarAoHumano(textoHandoffPadrao())
      return undefined
    }
    if (!chaveIa || !iaPrompt) {
      try {
        await T.eventos.criar(db, {
          // Sem parte aleatória, como lá.
          id: 'iae_' + ctx.relogio.agora().toString(36),
          conversation_id: conv.id,
          kind: 'ia_indisponivel',
          payload: JSON.stringify({ motivo: !chaveIa ? 'sem ia_api_key no cofre' : 'sem prompt configurado no painel' }),
          created_at: agora,
        })
      } catch { /* registro é extra */ }
    } else {
      try {
        const resp = await ctx.rede.fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + chaveIa, 'X-Title': 'Portal Suporte Arara Tech' },
          body: JSON.stringify({
            model: iaModelo,
            max_tokens: 700,
            messages: [
              { role: 'system', content: iaPrompt },
              { role: 'user', content: String(textoCliente || '') },
            ],
          }),
        })
        let corpo: any = resp && resp.body
        if (typeof corpo === 'string') {
          try { corpo = JSON.parse(corpo) } catch { /* texto */ }
        }
        const fala = corpo && corpo.choices && corpo.choices[0] && corpo.choices[0].message && corpo.choices[0].message.content
        if (resp && resp.status < 300 && fala) {
          await dizer(fala)
          try {
            await T.eventos.criar(db, {
              id: idCom(ctx, 'iar', 4),
              conversation_id: conv.id,
              kind: 'ia_resposta',
              payload: JSON.stringify({ modelo: iaModelo, nivel: iaNivel, versaoPrompt: iaVersao }),
              created_at: agora,
            })
          } catch { /* registro é extra */ }
          try { await T.conversas.atualizar(db, conv.id, { updated_at: agora }) } catch { /* segue */ }
          return undefined
        }
      } catch {
        /* host fora do ar: segue para o menu */
      }
    }
  }

  if (!menuLigado) {
    if (rodizioLigado && !conv.menu_node) {
      const esc = await rodizio()
      if (esc) {
        try {
          await T.conversas.atualizar(db, conv.id, { assigned_to_id: esc.id, assigned_at: agora, phase: 'em_atendimento', updated_at: agora })
          await notificarAtribuida(esc)
        } catch { /* segue */ }
      }
    }
    return undefined
  }

  // ── Fluxo publicado ──────────────────────────────────────────────────────
  const gf = await carregarGrafo(ctx)
  if (!gf) return undefined
  grafo = gf.grafo
  porId = gf.porId
  saidas = gf.saidas

  const atual = conv.menu_node ? porId[conv.menu_node] : null
  if (!atual) {
    // Quem já está na fila e o robô já falou não reentra no fluxo.
    const semDono = !(conv.assigned_to_id || conv.assignedToId)
    const fase = String(conv.phase || 'novo')
    const emFila = fase === 'novo' || fase === 'triagem'
    const jaFalamos = !!(conv.aguardando_desde || conv.last_outbound_at || conv.lastOutboundAt)
    if (semDono && emFila && jaFalamos) {
      if (!conv.aguardando_desde) {
        try { await T.conversas.atualizar(db, conv.id, { aguardando_desde: agora, updated_at: agora }) } catch { /* segue */ }
      }
      try { await varrerFila(conv) } catch { /* aviso é extra */ }
      return undefined
    }
    await caminhar(grafo.root || (grafo.nodes[0] && grafo.nodes[0].id))
    return undefined
  }
  // ── Resposta de uma pergunta ─────────────────────────────────────────────
  if (atual.type === 'question') {
    const valor = validarResposta(atual, textoCliente)
    const data = (atual.data || {}) as Obj
    if (valor === null) {
      const tentou = Number(conv.pergunta_tentativas || 0) + 1
      let limite = Number(data.tentativas || 2)
      if (limite < 1) limite = 1
      if (tentou >= limite) {
        try { await T.conversas.atualizar(db, conv.id, { menu_node: null, pergunta_tentativas: 0, updated_at: agora }) } catch { /* segue */ }
        const saidaFalha = saidas[atual.id + '|fail']
        if (saidaFalha) { await caminhar(saidaFalha); return undefined }
        await entregarAoHumano(textoHandoffPadrao())
        return undefined
      }
      try { await T.conversas.atualizar(db, conv.id, { pergunta_tentativas: tentou, updated_at: agora }) } catch { /* segue */ }
      const erro = String(data.erro || '').trim() || 'Não consegui entender. Pode escrever de novo?'
      await dizer(comVariaveis(erro))
      return undefined
    }
    const patchResp: Obj = { menu_node: null, pergunta_tentativas: 0, updated_at: agora }
    const campo = String(data.guardarEm || '').trim()
    if (campo && CAMPOS_RESPOSTA[campo]) patchResp[campo] = valor
    try { await T.conversas.atualizar(db, conv.id, patchResp) } catch { /* segue */ }
    const proximo = saidas[atual.id + '|next']
    if (!proximo) { await entregarAoHumano(textoHandoffPadrao()); return undefined }
    await caminhar(proximo)
    return undefined
  }

  const escolha = escolher(atual, textoCliente)
  if (!escolha) {
    let repetiu = false
    try {
      if (ligado(cfg, 'waListaClicavel')) repetiu = await dizerLista('Não entendi. ' + ((atual.data && atual.data.text) || ''), (atual.data && atual.data.options) || [])
    } catch { /* numerado */ }
    if (!repetiu) await dizer('Não entendi. ' + textoDoMenu(atual))
    return undefined
  }
  const destino = saidas[atual.id + '|opt:' + escolha.id]
  if (!destino) { await entregarAoHumano(textoHandoffPadrao()); return undefined }
  await caminhar(destino)
  return undefined
}
