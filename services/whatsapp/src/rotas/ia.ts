/**
 * Painel da IA humanizada: ler a configuração (453), gravá-la (488) e
 * simular uma resposta sem enviar a ninguém (484).
 */
import { avSoAdmin } from '../conversas/avisos.js'
import { IA_BASE, IA_HUMANO, IA_MODELOS, IA_NIVEIS, IA_NUNCA, iaConfig, iaEstado, iaMontarPrompt } from '../motor/ia.js'
import { agoraIso, falha, resposta, type Contexto } from '../nucleo/contexto.js'
import type { Rota } from '../nucleo/rota.js'
import { SO_SESSAO } from './_comum.js'

type Obj = Record<string, any>

function corpo(ctx: Contexto): Obj {
  return (ctx.body || {}) as Obj
}

export const rotasDaIa: Rota[] = [
  {
    metodo: 'GET', caminho: '/whatsapp/ia', marca: '453 whatsapp GET /whatsapp/ia (',
    guardas: SO_SESSAO,
    async executar(ctx) {
      const r = await iaConfig(ctx)
      return resposta(200, {
        success: true,
        data: {
          config: r.cfg,
          prompt: iaMontarPrompt(r.cfg),
          estado: await iaEstado(ctx),
          modelos: IA_MODELOS,
          niveis: IA_NIVEIS,
          opcoesNuncaFazer: IA_NUNCA,
          opcoesChamarHumano: IA_HUMANO,
        },
      })
    },
  },
  {
    metodo: 'PUT', caminho: '/whatsapp/ia', marca: '488 whatsapp PUT /whatsapp/ia (',
    guardas: SO_SESSAO,
    async executar(ctx) {
      // Muda o que a IA diz ao cliente: só admin, e no nome de alguém.
      const adm = await avSoAdmin(ctx)
      if ('resposta' in adm) return adm.resposta
      const body = corpo(ctx)
      const atual = await iaConfig(ctx)
      const nova: Obj = {}
      for (const k in atual.cfg) nova[k] = atual.cfg[k]
      const textos = ['identidade', 'tom', 'contexto', 'nuncaFazerExtra', 'assinatura']
      for (const t of textos) if (typeof body[t] === 'string') nova[t] = body[t].slice(0, 2000)
      if (Array.isArray(body.nuncaFazer)) nova.nuncaFazer = body.nuncaFazer.filter((x: any) => !!IA_NUNCA[x])
      if (Array.isArray(body.chamarHumano)) nova.chamarHumano = body.chamarHumano.filter((x: any) => !!IA_HUMANO[x])
      if (body.modelo && IA_MODELOS[body.modelo]) nova.modelo = body.modelo
      if (body.nivel && IA_NIVEIS[body.nivel]) nova.nivel = body.nivel
      const tam = Number(body.tamanhoMax)
      if (tam >= 200 && tam <= 1500) nova.tamanhoMax = Math.round(tam)
      // A versão sobe a cada gravação e vai carimbada em cada resposta da IA.
      nova.versao = Number(atual.cfg.versao || 0) + 1
      // O prompt montado é gravado junto: o motor lê daqui.
      nova.promptMontado = iaMontarPrompt(nova)
      const agora = agoraIso(ctx)
      if (atual.linha) await ctx.plat.models.SystemSettings.update(String(atual.linha.id), { wa_ia: nova, updated_at: agora })
      else await ctx.plat.models.SystemSettings.create({ wa_ia: nova, created_at: agora, updated_at: agora })
      return resposta(200, { success: true, data: { config: nova, prompt: iaMontarPrompt(nova) } })
    },
  },
  {
    metodo: 'POST', caminho: '/whatsapp/ia/simular', marca: '484 whatsapp POST /whatsapp/ia/simular (',
    guardas: SO_SESSAO,
    async executar(ctx) {
      const adm = await avSoAdmin(ctx)
      if ('resposta' in adm) return adm.resposta
      const mensagem = String(corpo(ctx).mensagem || '').trim()
      if (!mensagem) return falha(400, 'Escreva a mensagem do cliente')
      const r = await iaConfig(ctx)
      const prompt = r.cfg.promptMontado || iaMontarPrompt(r.cfg)
      let chave: string | null = null
      try { chave = await ctx.plat.secrets.get('ia_api_key') } catch { /* sem chave */ }
      if (!chave) return falha(503, 'Falta a chave da IA no cofre. Cole a chave do OpenRouter no painel (campo Chave da API).')
      try {
        const resp = await ctx.rede.fetch(IA_BASE + '/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + chave, 'X-Title': 'Portal Suporte Arara Tech' },
          body: JSON.stringify({
            model: r.cfg.modelo,
            max_tokens: 700,
            messages: [{ role: 'system', content: prompt }, { role: 'user', content: mensagem }],
          }),
        })
        let c: any = resp && resp.body
        if (typeof c === 'string') {
          try { c = JSON.parse(c) } catch { /* fica o texto */ }
        }
        if (!resp || resp.status >= 300) {
          return falha(502, 'O provedor recusou (HTTP ' + (resp ? resp.status : '?') + ').', {
            detalhe: String((c && c.error && c.error.message) || '').slice(0, 200),
          })
        }
        const fala = c && c.choices && c.choices[0] && c.choices[0].message && c.choices[0].message.content
        return resposta(200, { success: true, data: { resposta: fala || '(resposta vazia)', modelo: r.cfg.modelo, nivel: r.cfg.nivel, versaoPrompt: r.cfg.versao } })
      } catch (e) {
        const msg = String((e && (e as Error).message) || '')
        return falha(503, /tempo|timeout|abort/i.test(msg)
          ? 'O modelo demorou mais que os 8 s que o sandbox permite. Troque para o Nemotron Lightning no campo Modelo.'
          : 'O host openrouter.ai ainda não está liberado na plataforma (SANDBOX_FETCH_ALLOWLIST_BY_APP).', {
          detalhe: String((e && (e as Error).message) || e).slice(0, 200),
        })
      }
    },
  },
]
