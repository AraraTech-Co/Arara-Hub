// =============================================================================
// Tags do chamado: uma regra só para o wizard, a ficha, o card e o filtro.
//
// Normalizar = minúsculas, sem espaço nas pontas, sem repetidas. Vale para o
// que se GRAVA; na leitura, a mesma função faz chamado antigo (gravado com
// maiúscula) casar com o filtro sem regravar nada.
// =============================================================================

/** Lista de tags a partir do que o chamado trouxer. Formato inesperado vira lista vazia. */
export function tagsDoChamado(valor: unknown): string[] {
  const partes = Array.isArray(valor) ? valor : typeof valor === 'string' ? valor.split(',') : []
  const vistas = new Set<string>()
  for (const p of partes) {
    if (typeof p !== 'string') continue
    const t = p.trim().toLowerCase()
    if (t) vistas.add(t)
  }
  return Array.from(vistas)
}

/** Tags já escolhidas mais o texto que ainda está no campo, separado por vírgula. */
export function juntarTags(atuais: readonly string[], digitado: string): string[] {
  return tagsDoChamado([...atuais, ...String(digitado ?? '').split(',')])
}

/** Texto do campo de edição da ficha. */
export function textoDasTags(valor: unknown): string {
  return tagsDoChamado(valor).join(', ')
}

/**
 * Tags a gravar na edição, ou `undefined` quando o campo não mudou: salvar o
 * título não deve regravar as tags do chamado.
 */
export function tagsParaGravar(original: unknown, digitado: string): string[] | undefined {
  if (digitado === textoDasTags(original)) return undefined
  return juntarTags([], digitado)
}

/** Opções do filtro: as tags em uso, mais a escolhida (mesmo sem chamado visível). */
export function opcoesDeTag(chamados: ReadonlyArray<{ tags?: unknown }>, escolhida = ''): string[] {
  const todas = new Set<string>(escolhida ? [escolhida] : [])
  for (const c of chamados) for (const t of tagsDoChamado(c.tags)) todas.add(t)
  return Array.from(todas).sort((a, b) => a.localeCompare(b, 'pt-BR'))
}

/** Sem tag escolhida, todo chamado passa. */
export function passaNoFiltroDeTag(valor: unknown, escolhida: string): boolean {
  return !escolhida || tagsDoChamado(valor).includes(escolhida)
}
