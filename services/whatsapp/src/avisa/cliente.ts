/**
 * O cliente único da Avisa.
 *
 * Produz EXATAMENTE as chamadas que os handlers de hoje faziam por `ctx.fetch`:
 * a mesma URL, o mesmo método, os mesmos cabeçalhos (inclusive a ordem das
 * chaves) e o mesmo corpo (o `JSON.stringify` com as chaves na mesma ordem).
 * Onde os handlers montavam o mesmo endpoint de formas diferentes, a diferença
 * virou parâmetro — nada foi "normalizado":
 *
 *   - Os GETs de diagnóstico (`/instance/status` em 443, `/webhook` em 449)
 *     mandam SÓ `Authorization`; o GET de `/group/list` (432, 485) manda também
 *     `Content-Type`. Por isso `chamar` recebe `semContentType`.
 *   - O texto com citação (464) acrescenta `contextInfo` DEPOIS de `number` e
 *     `message`; sem citação, o corpo é só `{ number, message }`.
 *
 * O cliente NÃO decide sucesso nem repete tentativa: cada rota conferia o
 * status do seu jeito (`status < 300` em 471/485/490l/490m/490n; `>= 200 &&
 * < 300` em 464/490i) e trata a resposta do seu jeito. Isso continua na rota.
 * `formasDoNumero` é a lista do nono dígito que 464, 471, 485, 490l e 490m
 * repetiam igual.
 *
 * A resposta é a do `ctx.rede.fetch` (o mesmo formato do `ctx.fetch` antigo:
 * `{ status, headers, body }` com o corpo em texto). Erro de rede LANÇA, como
 * lançava; quem capturava continua capturando.
 */
import type { Contexto, FetchResposta } from '../nucleo/contexto.js'
import { tokenDaConta } from '../conversas/conta.js'

export const AVISA_BASE = 'https://www.avisaapi.com.br/api'

export type OpcoesDeChamada = {
  metodo: 'GET' | 'POST'
  /** Objeto que vira `JSON.stringify(corpo)`. Ausente: a chamada vai sem `body`. */
  corpo?: unknown
  /** Só `Authorization` no cabeçalho (os GETs de diagnóstico 443 e 449). */
  semContentType?: boolean
}

export type Citacao = { stanzaId?: unknown; participant?: unknown }

export class ClienteAvisa {
  constructor(
    private readonly ctx: Pick<Contexto, 'rede'>,
    readonly token: string,
  ) {}

  /**
   * Cliente com o token da conta (`whatsapp_token_<conta>`, e sem ele o
   * `whatsapp_token`), como `_tokenDaConta`. Sem token, `null`.
   */
  static async daConta(ctx: Pick<Contexto, 'rede' | 'plat'>, contaId: unknown): Promise<ClienteAvisa | null> {
    const token = await tokenDaConta(ctx, contaId)
    return token ? new ClienteAvisa(ctx, token) : null
  }

  /**
   * Cliente com o `whatsapp_token` direto (conta default), como as rotas de
   * diagnóstico liam: SEM capturar erro do cofre — em 449, 476 e 481 a leitura
   * não tinha try, e a exceção virava 500; 443 tinha, e a rota dela captura
   * em volta desta chamada. Sem token, `null`.
   */
  static async padrao(ctx: Pick<Contexto, 'rede' | 'plat'>): Promise<ClienteAvisa | null> {
    const token = await ctx.plat.secrets.get('whatsapp_token')
    return token ? new ClienteAvisa(ctx, token) : null
  }

  /** A chamada crua: `AVISA_BASE + caminho`, com o Bearer do token. */
  chamar(caminho: string, op: OpcoesDeChamada): Promise<FetchResposta> {
    const headers: Record<string, string> = op.semContentType
      ? { Authorization: 'Bearer ' + this.token }
      : { 'Content-Type': 'application/json', Authorization: 'Bearer ' + this.token }
    const init: { method: string; headers: Record<string, string>; body?: string } = { method: op.metodo, headers }
    if (op.corpo !== undefined) init.body = JSON.stringify(op.corpo)
    return this.ctx.rede.fetch(AVISA_BASE + caminho, init)
  }

  // ── Envio ────────────────────────────────────────────────────────────────

  /**
   * `/actions/sendMessage` `{ number, message }` — 464, 471, 476, 485, 490l,
   * 490m, 490n. Com `citar.stanzaId` (só 464): acrescenta
   * `contextInfo: { StanzaId, Participant }` (em reply a Avisa NÃO quer `id`).
   */
  enviarTexto(number: string, message: string, citar?: Citacao | null): Promise<FetchResposta> {
    const corpo: Record<string, unknown> = { number, message }
    if (citar && citar.stanzaId) corpo.contextInfo = { StanzaId: citar.stanzaId, Participant: citar.participant }
    return this.chamar('/actions/sendMessage', { metodo: 'POST', corpo })
  }

  /** `/actions/sendMessageGroup` `{ groupId, message }` — 464 (grupo: `<id>@g.us` inteiro). */
  enviarTextoGrupo(groupId: string, message: string): Promise<FetchResposta> {
    return this.chamar('/actions/sendMessageGroup', { metodo: 'POST', corpo: { groupId, message } })
  }

  /** `/actions/sendImage` `{ number, image }` com data-URI — 464. */
  enviarImagem(number: string, image: string): Promise<FetchResposta> {
    return this.chamar('/actions/sendImage', { metodo: 'POST', corpo: { number, image } })
  }

  /** `/actions/sendAudio` `{ number, audio }` com o base64 PURO (sem `data:`) — 464, só OGG. */
  enviarAudio(number: string, audio: string): Promise<FetchResposta> {
    return this.chamar('/actions/sendAudio', { metodo: 'POST', corpo: { number, audio } })
  }

  /** `/actions/sendDocument` `{ number, document, fileName }` com data-URI — 464. */
  enviarDocumento(number: string, document: string, fileName: string): Promise<FetchResposta> {
    return this.chamar('/actions/sendDocument', { metodo: 'POST', corpo: { number, document, fileName } })
  }

  /**
   * `/actions/sendList` — 485 (`_dizerLista`). O corpo é montado pela rota
   * (`desc` cortado em 1024, `buttontext`, `list`) e vai na ordem
   * `number, desc, buttontext, list`.
   */
  enviarLista(number: string, desc: string, buttontext: string, list: unknown): Promise<FetchResposta> {
    return this.chamar('/actions/sendList', { metodo: 'POST', corpo: { number, desc, buttontext, list } })
  }

  // ── Ações sobre mensagem ──────────────────────────────────────────────────

  /** `/actions/markreadMessage` `{ sender, chat, id }` — 434 (`_marcarLidaNoWhatsApp`); `id` é a lista de ids. */
  marcarLida(sender: string, chat: string, id: string[]): Promise<FetchResposta> {
    return this.chamar('/actions/markreadMessage', { metodo: 'POST', corpo: { sender, chat, id } })
  }

  /** `/actions/reactMessage` `{ number, react, id, isFromMe, participant }` — 490i. */
  reagir(corpo: { number: string; react: string; id: string; isFromMe: boolean; participant: string }): Promise<FetchResposta> {
    // Reconstruído na ordem de 490i, qualquer que seja a do objeto recebido.
    const { number, react, id, isFromMe, participant } = corpo
    return this.chamar('/actions/reactMessage', { metodo: 'POST', corpo: { number, react, id, isFromMe, participant } })
  }

  /** `/actions/editMessage` `{ number, id, message }` — 490i. */
  editar(number: string, id: string, message: string): Promise<FetchResposta> {
    return this.chamar('/actions/editMessage', { metodo: 'POST', corpo: { number, id, message } })
  }

  /** `/actions/deleteMessage` `{ number, id }` — 490i. */
  apagar(number: string, id: string): Promise<FetchResposta> {
    return this.chamar('/actions/deleteMessage', { metodo: 'POST', corpo: { number, id } })
  }

  // ── Grupo, instância e webhook ────────────────────────────────────────────

  /** `POST /group/info` `{ groupId: String(jid) }` — 432 e 485 (`_nomeDoGrupoAvisa`). */
  grupoInfo(jid: unknown): Promise<FetchResposta> {
    return this.chamar('/group/info', { metodo: 'POST', corpo: { groupId: String(jid) } })
  }

  /** `GET /group/list`, COM `Content-Type` (o `H` de `_nomeDoGrupoAvisa`) — 432 e 485. */
  grupoLista(): Promise<FetchResposta> {
    return this.chamar('/group/list', { metodo: 'GET' })
  }

  /** `GET /instance/status`, só com `Authorization` — 443. */
  statusDaInstancia(): Promise<FetchResposta> {
    return this.chamar('/instance/status', { metodo: 'GET', semContentType: true })
  }

  /** `GET /webhook`, só com `Authorization` — 449. */
  lerWebhook(): Promise<FetchResposta> {
    return this.chamar('/webhook', { metodo: 'GET', semContentType: true })
  }

  /** `POST /webhook` `{ webhook: url }` — 481. */
  gravarWebhook(webhook: string): Promise<FetchResposta> {
    return this.chamar('/webhook', { metodo: 'POST', corpo: { webhook } })
  }
}

/**
 * As formas de um número para o nono dígito, na ordem em que eram tentadas
 * (464 `entregarNoWhatsApp`, 471, 485 `_mandarPara`, 490l, 490m): o número
 * como veio e, com 13 dígitos, sem o 9; com 12, com o 9. Grupo (`@g.us`)
 * vai como está (464; nas outras o número é só dígitos, então dá no mesmo).
 */
export function formasDoNumero(numero: string): string[] {
  const formas = [numero]
  if (/@g\.us$/i.test(numero)) return formas
  if (numero.length === 13) formas.push(numero.slice(0, 4) + numero.slice(5))
  else if (numero.length === 12) formas.push(numero.slice(0, 4) + '9' + numero.slice(4))
  return formas
}

/**
 * O corpo da resposta como objeto, quando é JSON. Texto que não é JSON:
 *   - `'nulo'`: vira `null` — o `_corpo` de `_nomeDoGrupoAvisa` (432, 485);
 *   - `'texto'`: fica o texto cru — o parse de 443, 449, 476 e 481
 *     (`try { corpo = JSON.parse(corpo) } catch (e) {}`).
 */
export function corpoDaResposta(r: FetchResposta | null | undefined, invalido: 'nulo' | 'texto'): unknown {
  const d = r && r.body
  if (typeof d === 'string') {
    try {
      return JSON.parse(d)
    } catch {
      return invalido === 'nulo' ? null : d
    }
  }
  return d
}
