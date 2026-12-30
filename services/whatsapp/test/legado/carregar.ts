/**
 * Carrega um handler ANTIGO de dentro do routes.generated.ts, para a bancada
 * de paridade rodar o código de hoje lado a lado com o novo.
 *
 * Mesmo mecanismo de apps/portal-suporte/scripts/testes-handlers/_carregar.js,
 * com duas diferenças de propósito:
 *   - marca ausente LANÇA (o carregador de lá sai com código 0 e "PENDENTE",
 *     o que aqui faria um teste de paridade passar sem rodar nada);
 *   - os globais podem ser trocados, para os dois lados verem o mesmo relógio.
 */
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

const ARQ = path.resolve(import.meta.dirname, '../../../../packages/api/src/apps/portal-suporte/routes.generated.ts')

let fonte: string | null = null

export function codigoDoHandler(marca: string): string {
  fonte ??= fs.readFileSync(ARQ, 'utf8')
  const at = fonte.indexOf(marca)
  if (at < 0) throw new Error(`Marca não encontrada no routes.generated.ts: ${marca}`)
  if (fonte.indexOf(marca, at + 1) >= 0) throw new Error(`Marca aparece mais de uma vez: ${marca}`)
  const re = /compileController\(\s*"((?:[^"\\]|\\.)*)"\s*\)/g
  re.lastIndex = at
  const m = re.exec(fonte)
  if (!m) throw new Error(`compileController não encontrado depois de: ${marca}`)
  return JSON.parse('"' + m[1] + '"') as string
}

export type HandlerAntigo = (ctx: Record<string, unknown>) => Promise<unknown>

export function carregarAntigo(marca: string, globais: Record<string, unknown> = {}): { handler: HandlerAntigo; contexto: Record<string, unknown> } {
  const codigo = codigoDoHandler(marca)
  const c: Record<string, unknown> = {
    console, Date, JSON, String, Number, Object, Array, Math, Promise, parseInt,
    parseFloat, isNaN, isFinite, RegExp, Buffer, Error, TypeError,
    encodeURIComponent, decodeURIComponent, Intl, URL, URLSearchParams,
    setTimeout, clearTimeout, setInterval, clearInterval,
    // Produção compila com `new Function` nos globais do Node: estes existem lá.
    TextEncoder, TextDecoder, crypto: globalThis.crypto, require: undefined,
    module: { exports: {} },
    ...globais,
  }
  c.exports = (c.module as { exports: unknown }).exports
  c.globalThis = c
  vm.createContext(c)
  vm.runInContext(codigo, c, { filename: marca })
  const handler = (c.module as { exports: { handler?: HandlerAntigo } }).exports.handler
  if (typeof handler !== 'function') throw new Error(`Handler não exportado: ${marca}`)
  return { handler, contexto: c }
}

/** Um `Date` cujo "agora" é fixo, para os dois lados da bancada. */
export function dataFixa(agoraMs: number): DateConstructor {
  const Base = Date
  class DataFixa extends Base {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(agoraMs)
      else super(...(a as [string]))
    }
    static now() { return agoraMs }
  }
  return DataFixa as unknown as DateConstructor
}
