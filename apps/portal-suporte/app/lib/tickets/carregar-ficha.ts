// Abertura da ficha: tudo é pedido ao mesmo tempo, e cada parte aparece quando
// chega. O chamado é o único obrigatório; o resto é contexto e não derruba a tela.

export interface Entrega<P extends string> {
  ticket: (t: Record<string, unknown>) => void
  parte: (nome: P, valor: unknown) => void
  /** Falso quando já houve leitura mais nova: resposta atrasada não escreve. */
  vigente: () => boolean
}

export async function carregarFicha<P extends string>(
  pedirTicket: () => Promise<Record<string, unknown>>,
  partes: Record<P, () => Promise<unknown>>,
  entrega: Entrega<P>,
): Promise<void> {
  const emAndamento = (Object.keys(partes) as P[]).map((nome) =>
    partes[nome]()
      .catch(() => [])
      .then((valor) => { if (entrega.vigente()) entrega.parte(nome, valor) }),
  )
  // Pode falhar: quem chamou mostra o erro.
  const t = await pedirTicket()
  if (entrega.vigente()) entrega.ticket(t)
  await Promise.all(emAndamento)
}
