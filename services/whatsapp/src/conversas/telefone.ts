/**
 * Dígitos de telefone e de JID, como os handlers extraíam.
 *
 * Há três jeitos de "tirar os dígitos" e eles NÃO são iguais. Com
 * `5511999990000:12@s.whatsapp.net`:
 *   - `'nenhum'`      → "551199999000012"  (`phoneDigits` de 433/466/485; `digitos` de 490c);
 *   - `'arroba'`      → "551199999000012"  (`digitos` de 490f; `numeroCanonico` de 464/476);
 *   - `'dispositivo'` → "5511999990000"    (`_dig` de 432/434; `digitos` de 490i).
 * E com `123@lid2`: `'nenhum'` dá "1232"; os outros, "123". Por isso o corte é
 * parâmetro, e cada rota passa o seu.
 */

export type Corte = 'nenhum' | 'arroba' | 'dispositivo'

export function digitos(v: unknown, corte: Corte): string {
  let s = String(v || '')
  if (corte !== 'nenhum') s = s.replace(/@.*$/, '')
  if (corte === 'dispositivo') s = s.split(':')[0]
  return s.replace(/\D/g, '')
}

/** `phoneTail` (433, 466, 485): os 11 últimos dígitos, ou "" com menos de 10. */
export function finalDoTelefone(s: unknown): string {
  const d = digitos(s, 'nenhum')
  if (d.length < 10) return ''
  return d.slice(-11)
}

/** `ehLidSalvo` (485): `<dígitos>@lid`, ou dígitos soltos com mais de 13 (gravação antiga). */
export function ehLidSalvo(v: unknown): boolean {
  const s = String(v || '')
  return /@lid$/i.test(s) || digitos(s, 'nenhum').length > 13
}

/** `numeroCanonico` (464, 476): DDI+DDD+número em dígitos; número local (10-11) ganha o 55. */
export function numeroCanonico(cru: unknown): string {
  const d = digitos(cru, 'arroba')
  if (d.length === 10 || d.length === 11) return '55' + d
  return d
}

/** `_telefoneDe` (490l, 490m): telefone do perfil com DDI, ou `null` com menos de 10 dígitos. */
export function telefoneDoPerfil(perfil: unknown): string | null {
  const p = perfil as { phone?: unknown; telefone?: unknown } | null | undefined
  const cru = String((p && (p.phone || p.telefone)) || '').replace(/[^0-9]/g, '')
  if (cru.length < 10) return null
  return cru.length === 10 || cru.length === 11 ? '55' + cru : cru
}
