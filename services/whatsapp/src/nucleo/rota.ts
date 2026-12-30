/**
 * Rotas do serviço.
 *
 * A API já escolheu a rota (o mesmo `matchStaticRoute` de sempre) quando
 * repassa; ela manda a CHAVE da rota (`MÉTODO /caminho/:param`) e os params
 * já extraídos. Aqui não há segundo casamento de caminho que possa discordar
 * do primeiro: a chave tem de existir exatamente, senão 404.
 */
import { falha, type Contexto, type Resposta } from './contexto.js'
import type { Guarda } from './guarda.js'

export type Rota = {
  metodo: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  caminho: string
  /** Marca do handler antigo no routes.generated.ts (ex.: "441 whatsapp GET /whatsapp/close-reasons"). */
  marca: string
  /** De fora para dentro, como o `module.exports` antigo montava. */
  guardas: Guarda[]
  executar: (ctx: Contexto) => Promise<Resposta>
}

export function chaveDa(metodo: string, caminho: string): string {
  return `${metodo.toUpperCase()} ${caminho}`
}

export class Registro {
  private rotas = new Map<string, Rota>()

  adicionar(...rotas: Rota[]): this {
    for (const r of rotas) {
      const k = chaveDa(r.metodo, r.caminho)
      if (this.rotas.has(k)) throw new Error(`Rota repetida: ${k}`)
      this.rotas.set(k, r)
    }
    return this
  }

  achar(chave: string): Rota | undefined {
    return this.rotas.get(chave)
  }

  todas(): Rota[] {
    return [...this.rotas.values()]
  }
}

/**
 * Roda a rota atrás das guardas. Exceção vira o mesmo 500 que a API devolvia
 * quando um handler lançava (`Controller runtime error: <mensagem>`).
 */
export async function executarRota(rota: Rota, ctx: Contexto): Promise<Resposta> {
  const passo = (i: number): Promise<Resposta> =>
    i < rota.guardas.length ? rota.guardas[i](ctx, () => passo(i + 1)) : rota.executar(ctx)
  try {
    return await passo(0)
  } catch (err) {
    const message = (err as Error)?.message || String(err)
    return { status: 500, body: { error: `Controller runtime error: ${message}` } }
  }
}

export function naoEncontrada(chave: string): Resposta {
  return falha(404, `Rota do WhatsApp não encontrada no serviço: ${chave}`)
}
