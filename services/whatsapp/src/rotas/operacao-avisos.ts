/**
 * Configuração dos avisos do plantão e do backup: GET/PUT /whatsapp/avisos e
 * POST /whatsapp/avisos/previa (as três entradas 490n de avisos). A
 * configuração mora na plataforma (`SystemSettings.wa_avisos`) e continua lá.
 *
 * Guarda: as três têm só a guarda de sessão (support+) por fora; o "só admin"
 * é o `_avSoAdmin` de dentro (`avSoAdmin`).
 */
import { agoraIso, falha, ok } from '../nucleo/contexto.js'
import type { Rota } from '../nucleo/rota.js'
import { AV_MAX_PRAZO, AV_PADRAO, avErroDoTexto, avLerConfig, avPreviaDe, avResposta, avSoAdmin, type ChaveAviso } from '../conversas/avisos.js'
import { SO_SESSAO } from './_comum.js'

type Obj = Record<string, any>
const CHAVES: ChaveAviso[] = ['texto_uma', 'texto_varias', 'texto_backup']

async function primeiraLinha(ctx: Parameters<Rota['executar']>[0]): Promise<Obj | null> {
  try {
    return (((await ctx.plat.models.SystemSettings.findMany({})) || []) as Obj[])[0] || null
  } catch {
    return null
  }
}

/** `linha.wa_avisos` (só o nome com sublinhado, como o handler), objeto ou JSON. */
function guardadaDe(linha: Obj | null): Obj | null {
  let g: any = linha && linha.wa_avisos
  if (typeof g === 'string') {
    try { g = JSON.parse(g) } catch { g = null }
  }
  return g
}

export const rotasDeAvisos: Rota[] = [
  {
    metodo: 'GET', caminho: '/whatsapp/avisos', marca: '490n whatsapp GET /whatsapp/avisos (',
    guardas: SO_SESSAO,
    async executar(ctx) {
      const adm = await avSoAdmin(ctx)
      if ('resposta' in adm) return adm.resposta
      const linha = await primeiraLinha(ctx)
      const cfg = avLerConfig(linha)
      const g = guardadaDe(linha)
      return ok(avResposta(cfg, { versao: Number((g && g.versao) || 0) }))
    },
  },
  {
    metodo: 'PUT', caminho: '/whatsapp/avisos', marca: '490n whatsapp PUT /whatsapp/avisos (',
    guardas: SO_SESSAO,
    async executar(ctx) {
      const adm = await avSoAdmin(ctx)
      if ('resposta' in adm) return adm.resposta
      const body = (ctx.body || {}) as Obj
      const linha = await primeiraLinha(ctx)
      const atual = avLerConfig(linha)
      const guardada = guardadaDe(linha)
      const nova: Obj = { prazo_min: atual.prazo_min }
      // `in` como lá: corpo que não é objeto lança TypeError (500), igual.
      if ('prazo_min' in body) {
        const cru = body.prazo_min
        if (cru === null || cru === '') nova.prazo_min = null
        else {
          const n = Number(cru)
          if (!(typeof cru === 'number' || typeof cru === 'string') || !isFinite(n) || n < 0 || n > AV_MAX_PRAZO || Math.round(n) !== n) {
            return falha(400, 'O prazo deve ser um número inteiro de 0 a ' + AV_MAX_PRAZO + ' minutos, ou ficar vazio.')
          }
          nova.prazo_min = n
        }
      }
      for (const c of CHAVES) {
        const texto = c in body ? body[c] : atual[c]
        if (c in body) {
          const erro = avErroDoTexto(c, texto)
          if (erro) return falha(400, erro, { campo: c })
        }
        // Texto igual ao padrão não é gravado: o padrão do código segue valendo se um dia mudar.
        nova[c] = String(texto).trim() === '' || texto === AV_PADRAO[c] ? '' : texto
      }
      nova.versao = Number((guardada && guardada.versao) || 0) + 1
      nova.atualizado_por = adm.quem
      nova.atualizado_em = agoraIso(ctx)
      if (linha) {
        await ctx.plat.models.SystemSettings.update(linha.id, { wa_avisos: nova, updated_at: nova.atualizado_em })
      } else {
        await ctx.plat.models.SystemSettings.create({ wa_avisos: nova, created_at: nova.atualizado_em, updated_at: nova.atualizado_em })
      }
      return ok(avResposta(avLerConfig({ wa_avisos: nova }), { versao: nova.versao }))
    },
  },
  {
    metodo: 'POST', caminho: '/whatsapp/avisos/previa', marca: '490n whatsapp POST /whatsapp/avisos/previa (',
    guardas: SO_SESSAO,
    async executar(ctx) {
      const adm = await avSoAdmin(ctx)
      if ('resposta' in adm) return adm.resposta
      const body = (ctx.body || {}) as Obj
      const saida: Obj = {}
      for (const c of CHAVES) {
        if (!(c in body)) continue
        const erro = avErroDoTexto(c, body[c])
        saida[c] = erro ? { erro } : avPreviaDe(c, body[c])
      }
      return ok({ previa: saida })
    },
  },
]
