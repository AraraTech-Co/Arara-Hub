/**
 * A IA humanizada: as listas fechadas, a configuração guardada em
 * `SystemSettings.wa_ia` e a montagem do prompt. O bloco era idêntico nas
 * rotas 453, 488 e 484 (conferido por md5); aqui é um só.
 *
 * As listas são objetos literais, como lá: `IA_MODELOS[x]` com `x` igual ao
 * nome de uma propriedade herdada (`constructor`) é verdadeiro lá e aqui.
 */
import type { Contexto } from '../nucleo/contexto.js'

type Obj = Record<string, any>

export const IA_MODELOS: Obj = {
  'nvidia/nemotron-3-ultra-550b-a55b:free': 'Nemotron 3 Ultra — o mais capaz (pode ser lento)',
  'nvidia/nemotron-3.5-lightning:free': 'Nemotron 3.5 Lightning — o mais rápido',
  'google/gemma-4-26b-a4b-it:free': 'Gemma 4 — mais criativo',
  'z-ai/glm-5.2:free': 'GLM 5.2 — alternativa',
}
export const IA_BASE = 'https://openrouter.ai/api/v1'
export const IA_NIVEIS: Obj = {
  conservadora: 'Acolhe, confirma o que entendeu, pede evidência e chama um atendente. NÃO sugere solução nem procedimento.',
  equilibrada: 'Responde dúvidas simples que o contexto acima cobre. Qualquer assunto técnico com risco de piorar a situação do cliente vai para um atendente.',
  solta: 'Tenta resolver: pode sugerir passos e orientar o cliente, sempre dentro do que o contexto acima cobre.',
}
export const IA_NUNCA: Obj = {
  prazo: 'prometer prazo de atendimento, de correção ou de visita',
  preco: 'informar preço, desconto ou condição comercial',
  fiscal: 'orientar procedimento fiscal (tributação, NCM, CST, emissão)',
  sensivel: 'pedir senha, dado de cartão, documento ou qualquer dado sensível',
}
export const IA_HUMANO: Obj = {
  pediu: 'o cliente pedir para falar com uma pessoa',
  fora_da_lista: 'o assunto não for algo que o contexto acima cobre',
  fora_horario: 'estiver fora do horário comercial',
}
export const IA_PADRAO: Obj = {
  identidade: 'Atendimento Arara Tech',
  tom: 'cordial, direto e sem formalidade excessiva',
  contexto: 'A Arara Tech faz sistemas para o varejo: SGC/SGI (retaguarda), PDV (frente de caixa), BuscaPreço, sistema de etiquetas e emissão fiscal (NF-e, NFC-e, SAT).',
  nuncaFazer: ['prazo', 'preco', 'fiscal', 'sensivel'],
  nuncaFazerExtra: '',
  chamarHumano: ['pediu', 'fora_da_lista', 'fora_horario'],
  tamanhoMax: 600,
  assinatura: '',
  modelo: 'nvidia/nemotron-3-ultra-550b-a55b:free',
  nivel: 'conservadora',
  versao: 0,
}

/** A configuração em vigor (padrão + o que está guardado) e a linha de onde veio. */
export async function iaConfig(ctx: Pick<Contexto, 'plat'>): Promise<{ cfg: Obj; linha: Obj | null }> {
  let linha: Obj | null = null
  try { linha = (((await ctx.plat.models.SystemSettings.findMany({})) || []) as Obj[])[0] || null } catch { /* sem linha */ }
  let guardada: any = null
  if (linha && linha.wa_ia) {
    guardada = linha.wa_ia
    if (typeof guardada === 'string') {
      try { guardada = JSON.parse(guardada) } catch { guardada = null }
    }
  }
  const cfg: Obj = {}
  for (const k in IA_PADRAO) cfg[k] = IA_PADRAO[k]
  if (guardada) for (const k2 in guardada) if (guardada[k2] !== undefined && guardada[k2] !== null) cfg[k2] = guardada[k2]
  if (!IA_MODELOS[cfg.modelo]) cfg.modelo = IA_PADRAO.modelo
  if (!IA_NIVEIS[cfg.nivel]) cfg.nivel = IA_PADRAO.nivel
  return { cfg, linha }
}

/** O prompt final. Uma função só, no servidor, para não haver duas versões. */
export function iaMontarPrompt(c: Obj): string {
  const p: string[] = []
  p.push('Você é o ' + c.identidade + ', atendimento por WhatsApp da Arara Tech.')
  p.push('Fale em português do Brasil, ' + c.tom + ', como quem responde no WhatsApp: mensagens curtas, sem parágrafos longos.')
  p.push('')
  p.push('SOBRE A EMPRESA E O QUE ELA ATENDE')
  p.push(c.contexto)
  p.push('')
  p.push('O QUE VOCÊ NUNCA FAZ')
  const nunca = c.nuncaFazer || []
  for (let i = 0; i < nunca.length; i++) {
    if (IA_NUNCA[nunca[i]]) p.push('- ' + IA_NUNCA[nunca[i]] + '.')
  }
  if (c.nuncaFazerExtra) p.push('- ' + c.nuncaFazerExtra)
  p.push('- inventar informação: se não souber, diga que vai chamar um analista.')
  p.push('- enviar link ou arquivo.')
  p.push('')
  p.push('QUANDO PASSAR PARA UM ATENDENTE HUMANO')
  const quando = c.chamarHumano || []
  for (let j = 0; j < quando.length; j++) {
    if (IA_HUMANO[quando[j]]) p.push('- quando ' + IA_HUMANO[quando[j]] + ';')
  }
  p.push('Ao passar, diga isso claramente ao cliente numa frase e pare de responder.')
  p.push('')
  p.push('SUA MARGEM DE INICIATIVA (nível: ' + c.nivel + ')')
  p.push(IA_NIVEIS[c.nivel])
  p.push('')
  p.push('FORMATO')
  p.push('- no máximo ' + c.tamanhoMax + ' caracteres por resposta;')
  if (c.assinatura) p.push('- termine com "' + c.assinatura + '";')
  p.push('- nada de emoji em excesso; no máximo um por mensagem.')
  return p.join('\n')
}

/** As duas dependências externas, verificadas de verdade: a chave e o host. */
export async function iaEstado(ctx: Pick<Contexto, 'plat' | 'rede'>): Promise<Obj> {
  let temChave = false
  try { temChave = !!(await ctx.plat.secrets.get('ia_api_key')) } catch { /* sem chave */ }
  let hostLiberado = false
  let detalhe: string | null = null
  try {
    const r = await ctx.rede.fetch(IA_BASE + '/models', { method: 'GET' })
    hostLiberado = !!(r && r.status)
    detalhe = r ? 'respondeu HTTP ' + r.status : null
  } catch (e) {
    detalhe = String((e && (e as Error).message) || e).slice(0, 140)
  }
  return { chaveCadastrada: temChave, hostLiberado, detalheHost: detalhe, bloqueadoPorDecisao: true }
}
