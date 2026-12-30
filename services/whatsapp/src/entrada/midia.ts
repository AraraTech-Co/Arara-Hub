/**
 * Baixar e decifrar a mídia do WhatsApp (485, 15/09/2026). O webhook traz só a
 * referência: o blob cifrado no CDN (`mmg.whatsapp.net` + `directPath`, ou a
 * `URL`) e a `mediaKey`. Deriva as chaves (HKDF-SHA256 com a `info` do tipo,
 * 112 bytes), decifra (AES-256-CBC; os 10 bytes finais são o MAC) e devolve o
 * data-URI. Qualquer falha devolve `null`: a mensagem fica com o rótulo.
 *
 * Roda no worker, não na rota: são até 12 MB e uma ida ao CDN.
 */
import type { Contexto } from '../nucleo/contexto.js'
import type { MidiaRef } from './traduzir.js'

type Obj = Record<string, any>

export const MAX_MIDIA = 12 * 1024 * 1024

function campo(o: Obj, nomes: string[]): unknown {
  for (const n of nomes) {
    const v = o[n]
    if (v !== undefined && v !== null && v !== '') return v
  }
  return null
}

export async function baixarEDecifrar(ctx: Pick<Contexto, 'rede'>, mid: MidiaRef): Promise<string | null> {
  try {
    const c = mid.corpo
    const mediaKey = campo(c, ['mediaKey', 'MediaKey', 'media_key'])
    const direct = campo(c, ['directPath', 'DirectPath', 'direct_path'])
    const url = campo(c, ['URL', 'url', 'Url'])
    const mime = String(campo(c, ['mimetype', 'Mimetype', 'mimeType']) || 'application/octet-stream').split(';')[0].trim()
    const tam = Number(campo(c, ['fileLength', 'FileLength', 'file_length']) || 0)
    const sub = globalThis.crypto && globalThis.crypto.subtle
    if (!(mediaKey && (direct || url) && tam <= MAX_MIDIA && sub)) return null
    const alvo = direct ? 'https://mmg.whatsapp.net' + String(direct) : String(url)
    const r = await ctx.rede.fetch(alvo, { method: 'GET', responseType: 'base64' })
    if (!(r && r.status >= 200 && r.status < 300 && r.body && !r.truncated)) return null
    const cifrado = Buffer.from(String(r.body), 'base64')
    const chave = typeof mediaKey === 'string' ? Buffer.from(mediaKey, 'base64') : Buffer.from(mediaKey as ArrayLike<number>)
    const kdf = await sub.importKey('raw', chave, 'HKDF', false, ['deriveBits'])
    const exp = Buffer.from(await sub.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: Buffer.from(mid.chaves) }, kdf, 112 * 8))
    const iv = exp.subarray(0, 16)
    const cipherKey = exp.subarray(16, 48)
    const corpoCif = cifrado.subarray(0, cifrado.length - 10)
    const aes = await sub.importKey('raw', cipherKey, { name: 'AES-CBC' }, false, ['decrypt'])
    const plano = Buffer.from(await sub.decrypt({ name: 'AES-CBC', iv }, aes, corpoCif))
    return plano.length ? 'data:' + mime + ';base64,' + plano.toString('base64') : null
  } catch {
    return null
  }
}
