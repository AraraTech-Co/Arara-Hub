// Onda 2 · M2: regras do formulário do cartão para próximo passo e evidência.
// Mesma regra do PATCH /cartoes/:id; o servidor confere de novo.

export type CamposPasso = { passo_texto: string; passo_resp: string; passo_data: string }
export const CAMPOS_PASSO = ['passo_texto', 'passo_resp', 'passo_data'] as const

/** O próximo passo vai à API como um objeto só; sem texto, é limpo (null). */
export function passoDoForm(f: CamposPasso) {
  if (!f.passo_texto.trim()) return null
  return { texto: f.passo_texto, responsavel_id: f.passo_resp || null, data: f.passo_data || null }
}

/** Corpo da API: tira os campos soltos do passo e, se o passo mudou, põe o objeto. */
export function semPasso(dados: Record<string, unknown>, f: CamposPasso, mudouPasso: boolean) {
  for (const k of CAMPOS_PASSO) delete dados[k]
  if (mudouPasso) dados.proximo_passo = passoDoForm(f)
  return dados
}

/**
 * Falta evidência para salvar? Ao concluir (cartão novo ou que não estava concluído) e ao
 * apagar a evidência de um concluído. Concluído antigo sem evidência pode ser editado sem ela.
 */
export function faltaEvidencia(
  form: { status: string; evidencia: string },
  base: { status: string; evidencia: string | null } | null,
): boolean {
  if (form.status !== 'concluido' || form.evidencia.trim()) return false
  return !base || base.status !== 'concluido' || !!base.evidencia
}

/** Mover no quadro para Concluído sem evidência abre o cartão pedindo a evidência, em vez de gravar. */
export function moverPedeEvidencia(c: { evidencia: string | null }, status: string): boolean {
  return status === 'concluido' && !c.evidencia
}
