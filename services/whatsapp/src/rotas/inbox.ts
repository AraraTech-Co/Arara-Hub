/**
 * As rotas de LEITURA da caixa de entrada do WhatsApp. Tradução de:
 *
 *   432 GET /whatsapp               lista de conversas (`?arquivadas=1`, `?conta=`)
 *   433 GET /whatsapp/:id           painel lateral da conversa
 *   434 GET /whatsapp/:id/messages  mensagens da conversa (zera o não lido)
 *   435 GET /whatsapp/:id/notes     notas internas
 *   437 GET /whatsapp/:id/tags      etiquetas da conversa
 *   436 GET /whatsapp/:id/stream    stub de polling (trava de conta + resposta fixa)
 *   457 GET /whatsapp/stream        stub de polling (resposta fixa)
 *   452 GET /whatsapp/groups        tabela de grupos
 *   490d GET /whatsapp/midia/:id    conteúdo do anexo de UMA mensagem
 *   490h GET /whatsapp/dispositivos dispositivos que responderam pelo número
 *
 * 436 e 457 NÃO são SSE: hoje respondem 200 com `{ data: [], stream: false,
 * hint }` e a tela faz polling REST (432/434). Mudança nº 4: continuam iguais.
 *
 * Efeitos que o handler antigo disparava SEM esperar (o nome do grupo em 432,
 * a marcação de lida na Avisa em 434) passam por `SegundoPlano`: a resposta
 * continua saindo antes deles, e o teste consegue esperar que terminem.
 */
import type { Pool, PoolClient } from 'pg'
import { ClienteAvisa } from '../avisa/cliente.js'
import { contaDoToken, barrarPorContaPorId } from '../conversas/conta.js'
import { CacheDeEstaveis, carregarDeps, carregarDepsDaConversa } from '../conversas/deps.js'
import { buscarNomeEmSegundoPlano, podeTentarNome } from '../conversas/grupo.js'
import { resolverClientePorTelefone } from '../conversas/identificar.js'
import { carregarNomes, comNomes, nomesDasMencoes, temMencao, type NomesPorJid } from '../conversas/mensagens.js'
import { serializarConversa, serializarMensagem } from '../conversas/serializar.js'
import { indexarPorId } from '../conversas/util.js'
import { T } from '../db/esquema.js'
import type { Linha } from '../db/tabela.js'
import { agoraIso, falha, ok, resposta, type Contexto } from '../nucleo/contexto.js'
import { RANK, barrarPorConta, canonico, contaDaConversa, perfilDeQuemChamou, podeVerConta, quemChamou } from '../nucleo/guarda.js'
import type { Rota } from '../nucleo/rota.js'
import { PADRAO, SO_DESATIVADO } from './_comum.js'

type Obj = Record<string, any>
type Executor = Pool | PoolClient

// ── Segundo plano ───────────────────────────────────────────────────────────

/**
 * Efeitos que a rota dispara e NÃO espera (como os handlers antigos faziam
 * com `promessa.catch(function () {})`). A função começa na hora (até o seu
 * primeiro `await`, igual à chamada sem `await` de lá) e erro nunca escapa.
 * `esperar()` só existe para o teste (e para um desligamento limpo).
 */
export class SegundoPlano {
  private pendentes = new Set<Promise<void>>()

  disparar(fn: () => Promise<unknown>): void {
    let p: Promise<void>
    try {
      p = Promise.resolve(fn()).then(() => undefined, () => undefined)
    } catch {
      return
    }
    this.pendentes.add(p)
    void p.finally(() => this.pendentes.delete(p))
  }

  async esperar(): Promise<void> {
    while (this.pendentes.size) await Promise.allSettled([...this.pendentes])
  }
}

// ── Leitura de mensagens sem o conteúdo do anexo ───────────────────────────

/*
 * O mesmo SELECT de `conversas/mensagens.ts` (lá não é exportado): `media_data`
 * vira "1" quando há anexo e fica falso como está, o `mascararCampos:
 * ["media_data"]` que 434 pedia à plataforma. Nenhum leitor destas rotas usa o
 * conteúdo, só a existência (`media_ref: m.media_data ? m.id : null`).
 */
function colunasSemAnexo(): string {
  const cols = Object.keys(T.mensagens.colunas).map((c) =>
    c === 'media_data'
      ? `CASE WHEN media_data IS NULL THEN NULL WHEN octet_length(media_data) = 0 THEN '' ELSE '1' END AS media_data`
      : `"${c}"`,
  )
  return [...cols, 'extras', 'seq'].join(', ')
}

function falsoEmJs(v: unknown): boolean {
  return v === null || v === false || v === 0 || v === ''
}

async function mensagensSemAnexo(db: Executor, onde: string, params: unknown[]): Promise<Linha[]> {
  const r = await db.query(`SELECT ${colunasSemAnexo()} FROM mensagens WHERE ${onde} ORDER BY seq DESC`, params)
  return r.rows.map((row) => {
    const o = T.mensagens.paraObjeto(row)
    if ('media_data' in o && !falsoEmJs(o.media_data)) o.media_data = '1'
    return o
  })
}

// ── 433: rótulos de identificação ──────────────────────────────────────────

/** `applyIdentificationLabels` (433). */
function aplicarRotulosDeIdentificacao(data: Obj, idResult: Obj, conv: Obj): Obj {
  data.client_user_id = (conv && (conv.client_user_id || conv.clientUserId)) || (idResult && idResult.client_user_id) || null
  data.clientUserId = data.client_user_id
  data.unit_id = (conv && (conv.unit_id || conv.unitId)) || (idResult && idResult.unit_id) || null
  data.unitId = data.unit_id
  data.clientUser = (idResult && idResult.clientUser) || null
  data.unit = (idResult && idResult.unit) || null
  if (!data.company && idResult && idResult.company) data.company = idResult.company
  const identified = !!(data.client_user_id || data.company_id || (idResult && idResult.identified))
  data.identification = {
    identified,
    status: identified ? 'identified' : 'unidentified',
    labelUser: identified
      ? (data.clientUser && data.clientUser.name) || (data.contact && data.contact.name) || data.contact_name || 'Identificado'
      : 'Não identificado',
    labelUnit: identified ? (data.unit && data.unit.name) || '—' : 'Não identificada',
    labelCompany: identified ? (data.company && data.company.name) || '—' : 'Não identificado',
  }
  return data
}

// ── 434: marcar como lida no WhatsApp ──────────────────────────────────────

/**
 * `_marcarLidaNoWhatsApp` (434): as 30 recebidas mais recentes (por instante;
 * empate: a que veio depois na leitura vai antes), agrupadas por remetente,
 * até 5 remetentes, uma chamada `markreadMessage` por remetente, em sequência.
 * Qualquer falha é engolida: ler no portal nunca falha porque o WhatsApp recusou.
 */
async function marcarLidaNoWhatsApp(ctx: Contexto, conv: Obj, todas: Obj[], convId: string): Promise<void> {
  try {
    const avisa = await ClienteAvisa.daConta(ctx, contaDoToken(conv))
    if (!avisa) return
    let chat = String(conv.remote_jid || conv.remoteJid || '')
    if (!chat) return
    if (chat.indexOf('@') < 0) chat = chat + '@s.whatsapp.net'
    const instante = (mm: Obj): number => {
      const v = mm.timestamp || mm.created_at || mm.createdAt
      if (v == null || v === '') return -Infinity
      const n = typeof v === 'number' ? v : /^\s*\d+(\.\d+)?\s*$/.test(String(v)) ? Number(v) : Date.parse(String(v))
      if (!isFinite(n)) return -Infinity
      return n < 1e11 ? n * 1000 : n
    }
    const porCarimbo = todas
      .map((mm, pos) => ({ mm, t: instante(mm), pos }))
      .sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : b.pos - a.pos))
      .map((e) => e.mm)
    const recebidas: Obj[] = []
    for (let i = porCarimbo.length - 1; i >= 0 && recebidas.length < 30; i--) {
      const x = porCarimbo[i]
      if (String(x.conversation_id || x.conversationId) !== String(convId)) continue
      if ((x.from_me != null ? x.from_me : x.fromMe) === true) continue
      const mid = String(x.message_id || x.messageId || '')
      if (!mid || mid.indexOf('local_') === 0 || mid.indexOf('in_') === 0) continue
      recebidas.push(x)
    }
    if (!recebidas.length) return
    const porRemetente: Record<string, string[]> = {}
    for (const r of recebidas) {
      const quem = String(r.sender_jid || r.senderJid || '').replace(/\D/g, '') || String(chat).split('@')[0]
      ;(porRemetente[quem] = porRemetente[quem] || []).push(String(r.message_id || r.messageId))
    }
    const remetentes = Object.keys(porRemetente).slice(0, 5)
    for (const k of remetentes) await avisa.marcarLida(k + '@s.whatsapp.net', chat, porRemetente[k])
  } catch {
    /* ler no portal nunca pode falhar porque o WhatsApp recusou */
  }
}

// ── As rotas ────────────────────────────────────────────────────────────────

const RESPOSTA_DO_STUB = {
  success: true,
  data: [],
  stream: false,
  hint: 'SSE não suportado no runtime Arara; use polling REST.',
}

/** No máximo quantos grupos sem nome a lista manda buscar por consulta (432 `_TETO_NOMES_POR_LISTA`). */
const TETO_NOMES_POR_LISTA = 3

export type OpcoesInbox = {
  /** Onde correm os efeitos não esperados (nome de grupo, lida na Avisa). */
  segundoPlano: SegundoPlano
  /** O cache de 60 s de equipe e empresas da lista (432). Sem ele, lê a cada chamada. */
  cache?: CacheDeEstaveis
}

export function criarRotasDaInbox(op: OpcoesInbox): Rota[] {
  const segundoPlano = op.segundoPlano
  return [
    // ── 432 GET /whatsapp ────────────────────────────────────────────────
    {
      metodo: 'GET', caminho: '/whatsapp', marca: '432 whatsapp GET /whatsapp (',
      guardas: PADRAO,
      async executar(ctx) {
        const agora = agoraIso(ctx)
        const vistos = new Set<string>()
        let rows: Obj[] = []
        const juntar = (lista: Obj[] | null | undefined) => {
          for (const c of lista || []) {
            if (!c || !c.id || vistos.has(c.id)) continue
            vistos.add(c.id)
            rows.push(c)
          }
        }
        // As abertas e as resolvidas; com `?arquivadas=1`, as abertas e TODAS
        // as encerradas. Mudança nº 3: lá eram leituras de até 500 (as
        // encerradas em até 10 páginas de 500); aqui cada leitura é inteira,
        // na mesma ordem (mais nova gravação primeiro), que é o que as páginas
        // somadas davam.
        const comArquivadas = String((ctx.query && ctx.query.arquivadas) || '') === '1'
        try { juntar(await T.conversas.buscar(ctx.db, { status: 'open' })) } catch { /* lista sem as abertas */ }
        if (comArquivadas) {
          try { juntar(await T.conversas.buscar(ctx.db, { status: 'closed' })) } catch { /* sem as encerradas */ }
        } else {
          try { juntar(await T.conversas.buscar(ctx.db, { phase: 'resolvido' })) } catch { /* sem as resolvidas */ }
        }

        // Grupo aberto sem nome: carimbo `nome_tentado_em` ANTES de responder
        // (com o `updated_at` de antes, que ordena a lista), no máximo 3 por
        // consulta, e a busca na Avisa em segundo plano para quem teve o
        // carimbo gravado.
        const agoraMs = ctx.relogio.agora()
        const paraBuscar: Array<{ i: number; jid: string }> = []
        for (let g = 0; g < rows.length && paraBuscar.length < TETO_NOMES_POR_LISTA; g++) {
          const cg = rows[g]
          const jidG = String(cg.remote_jid || cg.remoteJid || '')
          const ehG = cg.is_group === true || /@g\.us$/i.test(jidG)
          if (!ehG || String(cg.status || 'open') === 'closed') continue
          if (cg.contact_name || cg.contactName) continue
          if (cg.nome_manual === true) continue
          if (!podeTentarNome(cg, agoraMs)) continue
          paraBuscar.push({ i: g, jid: jidG })
        }
        const carimbos = await Promise.all(paraBuscar.map(async (b) => {
          const c = rows[b.i]
          const p = { nome_tentado_em: agora, updated_at: c.updated_at || c.updatedAt || agora }
          try {
            // A camada antiga lançava com a conversa sumida: aqui o `null` é o mesmo "não gravou".
            if (!(await T.conversas.atualizar(ctx.db, c.id, p))) return false
            rows[b.i] = Object.assign({}, c, p)
            return true
          } catch {
            return false
          }
        }))
        for (let n = 0; n < paraBuscar.length; n++) {
          if (!carimbos[n]) continue
          const cn = rows[paraBuscar[n].i]
          const jid = paraBuscar[n].jid
          segundoPlano.disparar(() => buscarNomeEmSegundoPlano(ctx, cn.id, jid, contaDoToken(cn)))
        }

        rows.sort((a, b) => String(b.updated_at || b.updatedAt || '').localeCompare(String(a.updated_at || a.updatedAt || '')))

        // Mudança nº 3: sem a borda da janela. `previa_indisponivel` dizia "há
        // mensagens que a leitura de 500 não alcançou"; com a leitura inteira
        // isso não acontece, e o campo sai `false` (Deps sem `bordaJanela`).
        // Pelo mesmo motivo não há o laço `_faltam` (prévia buscada conversa a
        // conversa, até 40) nem o cache `_previaGuardada`: a conversa aberta
        // sem prévia aqui é a que não tem mensagem nenhuma, e lá essa busca
        // voltava vazia.
        const deps = await carregarDeps(ctx, rows, { cache: op.cache })

        // Nomes das menções: lá vinham de TODAS as mensagens da janela; aqui,
        // das mensagens dos remetentes que as prévias citam (mesmo mapa para
        // as chaves consultadas — ver `nomesDasMencoes`).
        const nomes: NomesPorJid = await nomesDasMencoes(ctx, Object.values(deps.lastByConv).map((m) => String((m && m.body) || '')))

        // Filtro por conta, em memória, como lá.
        let precisaDeConta = false
        for (const r of rows) {
          if (contaDaConversa(r) !== 'default') { precisaDeConta = true; break }
        }
        const contaPedida = String((ctx.query && ctx.query.conta) || '').trim()
        if (precisaDeConta || contaPedida) {
          const perfil = await perfilDeQuemChamou(ctx)
          rows = rows.filter((r) => {
            const conta = contaDaConversa(r)
            if (!podeVerConta(perfil, conta)) return false
            if (contaPedida && conta !== contaPedida) return false
            return true
          })
        }

        const data = rows.map((r) => serializarConversa(r, deps, {
          formato: 'lista',
          mensagem: { formato: 'lista', comNomes: (t) => comNomes(t, nomes), agora },
        }))
        return ok(data)
      },
    },

    // ── 433 GET /whatsapp/:id ────────────────────────────────────────────
    {
      metodo: 'GET', caminho: '/whatsapp/:id', marca: '433 whatsapp GET /whatsapp/:id (',
      guardas: PADRAO,
      async executar(ctx) {
        const id = ctx.params.id
        // Sem try, como lá: falha de leitura vira 500.
        const conv = (await T.conversas.porId(ctx.db, id)) as Obj | null
        const barrado = await barrarPorConta(ctx, conv)
        if (barrado) return barrado
        if (!conv) return falha(404, 'Conversa não encontrada')
        const agora = agoraIso(ctx)
        const deps = await carregarDepsDaConversa(ctx, conv, { ultima: 'nenhuma' })
        const data = serializarConversa(conv, deps, { formato: 'basico', mensagem: { formato: 'basico', agora } })
        data.remoteJid = data.remote_jid
        data.contactName = data.contact_name
        data.unreadCount = data.unread_count
        data.assignedToId = data.assigned_to_id
        data.assignedTo = data.assigned_to
          ? { id: data.assigned_to.id, fullName: data.assigned_to.name || null }
          : data.assigned_to_id ? { id: data.assigned_to_id, fullName: null } : null
        data.departmentId = data.department_id
        data.companyId = data.company_id
        data.ticketId = data.ticket_id
        data.closeReasonId = data.close_reason_id
        const phone = data.remote_jid || data.remoteJid || ''
        const idResult = await resolverClientePorTelefone(ctx, phone, { comLid: false })
        const M = ctx.plat.models
        if ((conv.client_user_id || conv.clientUserId) && !idResult.clientUser && M.ClientUser) {
          try {
            const cu = (await M.ClientUser.findById(String(conv.client_user_id || conv.clientUserId))) as Obj | null
            if (cu) {
              idResult.clientUser = { id: cu.id, name: cu.name, whatsapp: cu.whatsapp, email: cu.email || null, roleTitle: cu.role_title || cu.roleTitle || null }
              idResult.client_user_id = cu.id
              idResult.identified = true
              idResult.unit_id = cu.unit_id || cu.unitId || idResult.unit_id
              idResult.company_id = cu.company_id || cu.companyId || idResult.company_id
            }
          } catch { /* sem cliente */ }
        }
        if ((conv.unit_id || conv.unitId) && !idResult.unit && M.Unit) {
          try {
            const un = (await M.Unit.findById(String(conv.unit_id || conv.unitId))) as Obj | null
            if (un) idResult.unit = { id: un.id, name: un.name, whatsapp: un.whatsapp || null }
          } catch { /* sem unidade */ }
        }
        aplicarRotulosDeIdentificacao(data, idResult, conv)
        data.company = data.company || (idResult.company ? { id: idResult.company.id, name: idResult.company.name, cnpj: null, phone: null } : null)
        if (idResult.clientUser) {
          data.contact = data.contact || {
            id: idResult.clientUser.id,
            name: idResult.clientUser.name,
            email: idResult.clientUser.email,
            phone: idResult.clientUser.whatsapp,
            whatsapp: idResult.clientUser.whatsapp,
            roleTitle: idResult.clientUser.roleTitle,
          }
        }
        return ok(data)
      },
    },

    // ── 434 GET /whatsapp/:id/messages ───────────────────────────────────
    {
      metodo: 'GET', caminho: '/whatsapp/:id/messages', marca: '434 whatsapp GET /whatsapp/:id/messages (',
      guardas: PADRAO,
      async executar(ctx) {
        const id = ctx.params.id
        const agora = agoraIso(ctx)
        // A trava é a primeira coisa depois do id; leitura que falha vira
        // `null`, e `null` é 404.
        let convDaRota: Obj | null = null
        if (id) {
          convDaRota = (await T.conversas.porId(ctx.db, String(id)).catch(() => null)) as Obj | null
          const barrado = await barrarPorConta(ctx, convDaRota)
          if (barrado) return barrado
        }

        // As mensagens da conversa pelo `conversation_id`. Mudança nº 3: lá
        // eram páginas de 500 até 2 (`_TETO_PAGINAS`); aqui a leitura é
        // inteira. Sem nenhuma pelo campo, a "varredura" de lá (a tabela
        // inteira, até 500, filtrada aqui por `conversation_id ||
        // conversationId || whatsapp_conversation_id`): aqui só as candidatas
        // por esses três campos, e o filtro exato de lá decide.
        let all: Obj[] = []
        let via = 'filtro'
        try { all = await mensagensSemAnexo(ctx.db, 'conversation_id = $1', [id]) } catch { all = [] }
        let lidas = all.length
        let varredura = false
        if (!all.length) {
          via = 'varredura'
          varredura = true
          try {
            all = await mensagensSemAnexo(
              ctx.db,
              `conversation_id = $1 OR extras->>'conversation_id' = $1 OR extras->>'conversationId' = $1 OR extras->>'whatsapp_conversation_id' = $1`,
              [String(id)],
            )
          } catch { all = [] }
          // `lidas` da varredura era o tamanho da tabela lida; com a janela
          // cobrindo tudo, a tabela inteira.
          try {
            const r = await ctx.db.query('SELECT count(*)::int AS n FROM mensagens')
            lidas = r.rows[0].n as number
          } catch { lidas = all.length }
        }
        const filtradas = all.filter((x) => String(x.conversation_id || x.conversationId || x.whatsapp_conversation_id || '') === String(id))
        // Nomes das menções: lá, de `all` (as da conversa; na varredura, a
        // tabela inteira). Na varredura, `nomesDasMencoes` dá o mesmo mapa
        // para as chaves que as mensagens devolvidas citam.
        let nomes: NomesPorJid = {}
        if (varredura) nomes = await nomesDasMencoes(ctx, filtradas.map((x) => String(x.body || '')))
        else if (temMencao(all)) nomes = await carregarNomes(ctx, all)
        const rows = filtradas
          .sort((a, b) => String(a.timestamp || a.created_at || '').localeCompare(String(b.timestamp || b.created_at || '')))
          .map((m) => serializarMensagem(m, { formato: 'completo', comNomes: (t) => comNomes(t, nomes), agora }) as Obj)

        // Mudança nº 3: `via` é o caminho que a leitura tomou ('filtro' ou
        // 'varredura'; 'filtro+paginas' só existia com o teto) e `truncado` é
        // sempre falso — nada é cortado.
        const hist: Obj = { total: rows.length, desde: null, conversa_desde: null, lacuna: false, via, lidas, truncado: false }
        try {
          if (rows.length) hist.desde = String(rows[0].timestamp || rows[0].created_at || '') || null
          const convH = convDaRota
          if (convH) hist.conversa_desde = String(convH.created_at || convH.createdAt || '') || null
          if (hist.conversa_desde) {
            const ini = Date.parse(hist.conversa_desde)
            const pri = hist.desde ? Date.parse(hist.desde) : ctx.relogio.agora()
            if (isFinite(ini) && isFinite(pri) && pri - ini > 3600000) hist.lacuna = true
          }
        } catch { /* sem histórico */ }

        // Abrir a conversa é LER: zera o não lido — só para PESSOA (chave de
        // serviço lê sem estar lendo). A marcação na Avisa vai em segundo plano.
        const quemLe = await quemChamou(ctx)
        let naoLidasAoAbrir = 0
        if (quemLe) {
          try {
            const conv = convDaRota
            naoLidasAoAbrir = Number((conv && (conv.unread_count || conv.unreadCount)) || 0) || 0
            if (conv && naoLidasAoAbrir > 0) {
              if (!(await T.conversas.atualizar(ctx.db, String(id), { unread_count: 0, updated_at: agora }))) {
                throw new Error(`portal-suporte-WhatsAppConversation not found: ${id}`)
              }
              segundoPlano.disparar(() => marcarLidaNoWhatsApp(ctx, conv, all, String(id)))
            }
          } catch { /* ler nunca falha por causa do contador */ }
        }
        return resposta(200, { success: true, data: rows, nao_lidas: naoLidasAoAbrir, historico: hist })
      },
    },

    // ── 435 GET /whatsapp/:id/notes ──────────────────────────────────────
    {
      metodo: 'GET', caminho: '/whatsapp/:id/notes', marca: '435 whatsapp GET /whatsapp/:id/notes (',
      guardas: PADRAO,
      async executar(ctx) {
        const id = ctx.params.id
        const barrado = await barrarPorContaPorId(ctx, id)
        if (barrado) return barrado
        // Pelo `conversation_id`; sem nenhuma, a varredura de lá (todas as
        // notas, até 500, filtradas por `conversation_id || conversationId`).
        // Mudança nº 3: aqui só as candidatas por `conversationId`, sem teto,
        // e o mesmo filtro exato decide.
        let notas: Obj[] = []
        try { notas = await T.notas.buscar(ctx.db, { conversation_id: id }) } catch { notas = [] }
        if (!notas.length) {
          try { notas = await T.notas.buscar(ctx.db, { conversationId: id }) } catch { notas = [] }
        }
        const rows = notas
          .filter((n) => (n.conversation_id || n.conversationId) === id)
          .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))
        const Profile = ctx.plat.models.Profile
        const profiles = Profile ? indexarPorId((await Profile.findMany({})) as Obj[]) : {}
        return ok(rows.map((n) => {
          const author = (profiles[n.author_id || n.authorId] || {}) as Obj
          return {
            id: n.id,
            body: n.body,
            created_at: n.created_at || n.createdAt,
            author: {
              id: author.id || n.author_id || n.authorId,
              name: author.full_name || author.fullName || author.name || author.email || 'Agente',
            },
          }
        }))
      },
    },

    // ── 437 GET /whatsapp/:id/tags ───────────────────────────────────────
    {
      metodo: 'GET', caminho: '/whatsapp/:id/tags', marca: '437 whatsapp GET /whatsapp/:id/tags (',
      guardas: PADRAO,
      async executar(ctx) {
        const id = ctx.params.id
        const barrado = await barrarPorContaPorId(ctx, id)
        if (barrado) return barrado
        const tags = indexarPorId(await T.tags.buscar(ctx.db))
        // Mesmo desenho de 435 (mudança nº 3 na varredura).
        let ligacoes: Obj[] = []
        try { ligacoes = await T.conversaTags.buscar(ctx.db, { conversation_id: id }) } catch { ligacoes = [] }
        if (!ligacoes.length) {
          try { ligacoes = await T.conversaTags.buscar(ctx.db, { conversationId: id }) } catch { ligacoes = [] }
        }
        return ok(ligacoes
          .filter((t) => (t.conversation_id || t.conversationId) === id)
          .map((link) => {
            const tag = tags[link.tag_id || link.tagId]
            return tag ? { id: tag.id, name: tag.name, color: tag.color || null } : null
          })
          .filter(Boolean))
      },
    },

    // ── 436 GET /whatsapp/:id/stream (stub, mudança nº 4) ────────────────
    {
      metodo: 'GET', caminho: '/whatsapp/:id/stream', marca: '436 whatsapp GET /whatsapp/:id/stream (',
      guardas: PADRAO,
      async executar(ctx) {
        const barrado = await barrarPorContaPorId(ctx, String((ctx.params && ctx.params.id) || ''))
        if (barrado) return barrado
        return resposta(200, { ...RESPOSTA_DO_STUB, data: [] })
      },
    },

    // ── 457 GET /whatsapp/stream (stub, mudança nº 4) ────────────────────
    {
      metodo: 'GET', caminho: '/whatsapp/stream', marca: '457 whatsapp GET /whatsapp/stream (',
      guardas: PADRAO,
      async executar() {
        return resposta(200, { ...RESPOSTA_DO_STUB, data: [] })
      },
    },

    // ── 452 GET /whatsapp/groups ─────────────────────────────────────────
    {
      metodo: 'GET', caminho: '/whatsapp/groups', marca: '452 whatsapp GET /whatsapp/groups (',
      guardas: PADRAO,
      async executar(ctx) {
        // Mudança nº 3: a tabela inteira (lá, até 500).
        return ok(await T.grupos.buscar(ctx.db))
      },
    },

    // ── 490d GET /whatsapp/midia/:id ─────────────────────────────────────
    {
      metodo: 'GET', caminho: '/whatsapp/midia/:id', marca: '490d whatsapp GET /whatsapp/midia/:id (',
      guardas: SO_DESATIVADO,
      async executar(ctx) {
        // `exigirNivel(ctx, "support")`: leitura do perfil sem try (erro vira 500).
        const quem = await quemChamou(ctx)
        if (!quem) return falha(401, 'Requer sessão do portal')
        const Profile = ctx.plat.models.Profile
        const perfil = (Profile ? await Profile.findById(quem) : null) as Obj | null
        if ((RANK[canonico(perfil ? perfil.role : '')] || 0) < RANK.support) return falha(403, 'Sem permissão para ver mídia')
        // A mensagem inteira: `media_data` passa pelo conversor de arquivos
        // (`db/arquivos.ts`) e sai como a camada antiga o entregava — a URL
        // assinada do arquivo em disco, ou o data-URI gravado em linha.
        const m = (await T.mensagens.porId(ctx.db, String(ctx.params.id || ''))) as Obj | null
        if (m) {
          const barrado = await barrarPorContaPorId(ctx, String(m.conversation_id || m.conversationId || ''))
          if (barrado) return barrado
        }
        if (!m) return falha(404, 'Mensagem não encontrada')
        const dados = m.media_data || m.mediaData || null
        if (!dados) return falha(404, 'Esta mensagem não tem mídia guardada')
        return ok({ id: m.id, media_type: m.media_type || m.mediaType || null, data_uri: String(dados) })
      },
    },

    // ── 490h GET /whatsapp/dispositivos ──────────────────────────────────
    {
      metodo: 'GET', caminho: '/whatsapp/dispositivos', marca: '490h whatsapp GET /whatsapp/dispositivos (',
      guardas: SO_DESATIVADO,
      async executar(ctx) {
        const quem = await quemChamou(ctx)
        if (!quem) return falha(401, 'Requer sessão')
        const Profile = ctx.plat.models.Profile
        const perfil = (Profile ? await Profile.findById(quem) : null) as Obj | null
        if ((RANK[canonico(perfil ? perfil.role : '')] || 0) < RANK.admin) return falha(403, 'Só admin/master')
        // Mudança nº 3: lá, as 500 mensagens mais novas; aqui todas as que
        // podem ser nossas e ter dispositivo (o filtro exato de lá decide),
        // na mesma ordem (mais nova gravação primeiro).
        const msgs = await mensagensSemAnexo(
          ctx.db,
          `(from_me IS TRUE OR extras ? 'from_me' OR extras ? 'fromMe')
           AND (sender_device IS NOT NULL OR extras ? 'sender_device' OR extras ? 'senderDevice')`,
          [],
        )
        const vistos: Record<string, any> = {}
        for (const m of msgs) {
          const fromMe = m.from_me != null ? m.from_me : m.fromMe
          let d: any = m.sender_device != null ? m.sender_device : m.senderDevice
          if (!fromMe || d == null) continue
          d = String(d)
          const t = String(m.timestamp || m.created_at || m.createdAt || '')
          if (!vistos[d]) vistos[d] = { dispositivo: d, mensagens: 0, ultimo_uso: '', ultima_mensagem: '' }
          vistos[d].mensagens++
          if (t >= vistos[d].ultimo_uso) { vistos[d].ultimo_uso = t; vistos[d].ultima_mensagem = String(m.body || '').slice(0, 60) }
        }
        let mapa: any = {}
        try {
          const cfg = ((await ctx.plat.models.SystemSettings.findMany({})) || []) as Obj[]
          mapa = (cfg[0] && cfg[0].waDispositivos) || {}
          if (typeof mapa === 'string') { try { mapa = JSON.parse(mapa) } catch { mapa = {} } }
        } catch { mapa = {} }
        const lista: Obj[] = Object.keys(vistos).sort((a, b) => Number(a) - Number(b)).map((k) =>
          Object.assign({}, vistos[k], { profile_id: mapa[k] ? String(mapa[k]) : null }))
        Object.keys(mapa || {}).forEach((k) => {
          if (!vistos[k]) lista.push({ dispositivo: k, mensagens: 0, ultimo_uso: null, ultima_mensagem: '', profile_id: String(mapa[k]) })
        })
        return ok(lista)
      },
    },
  ]
}

/** Os efeitos em segundo plano das rotas registradas (o teste e o desligamento esperam por aqui). */
export const segundoPlanoDaInbox = new SegundoPlano()

/** As rotas que o registro liga: com o cache de 60 s da lista, como 432 tinha. */
export const rotasDaInbox: Rota[] = criarRotasDaInbox({ segundoPlano: segundoPlanoDaInbox, cache: new CacheDeEstaveis() })
