import { BlockList, isIP } from 'node:net'
import type { FastifyReply, FastifyRequest } from 'fastify'

/**
 * Limite de chamadas em memória, por chave, numa janela deslizante.
 *
 * A API roda num processo só, então o contador em memória vale para todas as chamadas.
 * Reiniciar zera os contadores: o limite é contra rajada, não contabilidade.
 *
 * A chamada conta ao ENTRAR (`reservar`), antes de qualquer banco ou bcrypt, para que
 * uma rajada simultânea não passe inteira. Quem só quer contar falhas devolve a
 * reserva no acerto (`devolver`).
 *
 * Com a tabela cheia, sai a chave usada há mais tempo e a nova entra: o pior caso é o
 * limite esquecer alguém, nunca recusar todo mundo novo.
 */
export type Limite = { maximo: number; janelaMs: number }

export type Reserva = { ok: true; devolver: () => void } | { ok: false; esperarS: number }

export class LimiteDeChamadas {
  private readonly chamadas = new Map<string, number[]>()

  constructor(
    readonly limite: Limite,
    private readonly tetoDeChaves = 20_000,
  ) {}

  reservar(chave: string, agora: number = Date.now()): Reserva {
    const desde = agora - this.limite.janelaMs
    const vivas = (this.chamadas.get(chave) ?? []).filter((t) => t > desde)
    // delete + set: a chave vai para o fim da ordem (a mais recente).
    this.chamadas.delete(chave)
    if (vivas.length >= this.limite.maximo) {
      this.chamadas.set(chave, vivas)
      const esperarS = Math.max(1, Math.ceil((vivas[0] + this.limite.janelaMs - agora) / 1000))
      return { ok: false, esperarS }
    }
    vivas.push(agora)
    this.chamadas.set(chave, vivas)
    while (this.chamadas.size > this.tetoDeChaves) {
      const maisAntiga = this.chamadas.keys().next().value as string
      this.chamadas.delete(maisAntiga)
    }
    let devolvida = false
    return {
      ok: true,
      devolver: () => {
        if (devolvida) return
        devolvida = true
        const lista = this.chamadas.get(chave)
        if (!lista) return
        const i = lista.indexOf(agora)
        if (i >= 0) lista.splice(i, 1)
      },
    }
  }

  zerar(chave: string): void {
    this.chamadas.delete(chave)
  }

  /** Só para os testes. */
  limpar(): void {
    this.chamadas.clear()
  }

  /** Só para os testes. */
  get chavesGuardadas(): string[] {
    return [...this.chamadas.keys()]
  }
}

const MINUTO = 60_000

// ── Limites do núcleo (/v1/auth) ─────────────────────────────────────────────
/** Login: falhas por endereço (o acerto devolve a reserva). */
export const LOGIN_POR_ENDERECO = new LimiteDeChamadas({ maximo: 20, janelaMs: 5 * MINUTO })
/** Login: falhas por e-mail (o acerto zera). */
export const LOGIN_POR_EMAIL = new LimiteDeChamadas({ maximo: 5, janelaMs: 15 * MINUTO })
/** Cadastro sem credencial, por endereço. */
export const REGISTRO_POR_ENDERECO = new LimiteDeChamadas({ maximo: 5, janelaMs: 60 * MINUTO })
/** Renovação do login, por endereço. */
export const REFRESH_POR_ENDERECO = new LimiteDeChamadas({ maximo: 60, janelaMs: 5 * MINUTO })

// ── Rotas `webhook_secret` dos apps (/v1/r) ──────────────────────────────────
// Toda rota webhook_secret tem de estar aqui: com limite ou, com motivo, fora.
// O teste limite-de-chamadas.test.mjs reprova se aparecer uma que não está.
export const ROTAS_PUBLICAS_LIMITADAS: Record<string, LimiteDeChamadas> = {
  'portal-suporte POST /auth/senha/solicitar': new LimiteDeChamadas({ maximo: 10, janelaMs: MINUTO }),
  'portal-suporte POST /auth/senha/redefinir': new LimiteDeChamadas({ maximo: 10, janelaMs: MINUTO }),
  // A tela pública consulta a cada 60 s: 1/min por aba aberta.
  'portal-suporte POST /tickets/acompanhar': new LimiteDeChamadas({ maximo: 30, janelaMs: MINUTO }),
  'portal-suporte POST /tickets/public/reply': new LimiteDeChamadas({ maximo: 10, janelaMs: MINUTO }),
  // Chamada também pelo SERVIDOR do Faturamento (todas as entradas dele saem de um
  // endereço só): constante própria e mais folgada.
  'arara-hub POST /sso/trocar': new LimiteDeChamadas({ maximo: 60, janelaMs: MINUTO }),
}
export const ROTAS_PUBLICAS_FORA_DO_LIMITE: Record<string, string> = {
  'portal-suporte POST /whatsapp/inbound': 'remetente único (a Avisa); o token do webhook protege',
  'portal-crm POST /webhook/site-contato': 'webhook de saída da Netlify Forms (servidor); token secreto e envio idempotente pelo id',
  'portal-crm POST /site/formulario': 'limite próprio por endereço e teto geral em apps/portal-crm/site-formulario.ts',
}

export function limiteDaRotaPublica(slug: string, metodo: string, caminho: string): LimiteDeChamadas | null {
  return ROTAS_PUBLICAS_LIMITADAS[`${slug} ${metodo.toUpperCase()} ${caminho}`] ?? null
}

// ── Endereço de quem chama ────────────────────────────────────────────────────
const REDE_INTERNA = new BlockList()
for (const [rede, prefixo] of [['10.0.0.0', 8], ['127.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const) {
  REDE_INTERNA.addSubnet(rede, prefixo, 'ipv4')
}
for (const [rede, prefixo] of [['::1', 128], ['fc00::', 7], ['fe80::', 10]] as const) {
  REDE_INTERNA.addSubnet(rede, prefixo, 'ipv6')
}

function semMapeamento(ip: string): string {
  const v = ip.trim().toLowerCase().replace(/%.*$/, '')
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v)
  return m ? m[1] : v
}

function daRedeInterna(ip: string): boolean {
  const familia = isIP(ip)
  if (familia === 0) return false
  return REDE_INTERNA.check(ip, familia === 4 ? 'ipv4' : 'ipv6')
}

/** IPv6 vira o prefixo /64 (quem tem IPv6 tem 2^64 endereços); IPv4 fica como está. */
export function chaveDoEndereco(ip: string): string {
  const v = semMapeamento(ip)
  if (isIP(v) !== 6) return v
  const [esq, dir] = v.includes('::') ? v.split('::') : [v, null]
  const a = esq ? esq.split(':') : []
  const b = dir ? dir.split(':') : []
  // IPv4 no fim (::ffff:1.2.3.4 já saiu acima; outros casos ocupam 2 grupos).
  const grupos = [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b]
  return grupos.slice(0, 4).map((g) => (parseInt(g || '0', 16) || 0).toString(16)).join(':') + '::/64'
}

/**
 * O endereço de quem chama. O da conexão vale por padrão. `X-Real-IP` (ou o último item
 * do `X-Forwarded-For`, o que o proxy acrescentou) só vale quando a conexão vem da rede
 * interna, ou seja, do nginx do servidor.
 * Só é seguro com a porta da API fechada para fora do servidor.
 */
export function enderecoDaChamada(request: FastifyRequest): string {
  const daConexao = semMapeamento(request.raw.socket?.remoteAddress ?? '')
  if (daRedeInterna(daConexao)) {
    const real = String(request.headers['x-real-ip'] ?? '').trim()
    if (real && isIP(semMapeamento(real))) return chaveDoEndereco(real)
    const cadeia = String(request.headers['x-forwarded-for'] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    const ultimo = cadeia.at(-1)
    if (ultimo && isIP(semMapeamento(ultimo))) return chaveDoEndereco(ultimo)
  }
  return chaveDoEndereco(daConexao || 'desconhecido')
}

export function muitasTentativas(reply: FastifyReply, esperarS: number) {
  return reply
    .status(429)
    .header('Retry-After', String(esperarS))
    .send({ error: `Muitas tentativas. Tente de novo em ${esperarS} s.` })
}
