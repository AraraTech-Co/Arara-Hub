import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import { createReadStream } from 'node:fs'
import { promises as fs } from 'node:fs'
import {
  abreNoNavegador,
  assinaturaConfere,
  caminhoDaChave,
  chaveValida,
  tipoDaChave,
} from '../../lib/arquivos-em-disco.js'

type Faixa = { inicio: number; fim: number }

function faixaPedida(cabecalho: string | undefined, tamanho: number): Faixa | 'invalida' | null {
  if (!cabecalho) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(cabecalho.trim())
  if (!m) return 'invalida'
  const [, ini, fim] = m
  let inicio: number
  let final: number
  if (ini === '' && fim === '') return 'invalida'
  if (ini === '') {
    const sufixo = Number(fim)
    inicio = Math.max(0, tamanho - sufixo)
    final = tamanho - 1
  } else {
    inicio = Number(ini)
    final = fim === '' ? tamanho - 1 : Math.min(Number(fim), tamanho - 1)
  }
  if (!Number.isFinite(inicio) || !Number.isFinite(final) || inicio > final || inicio >= tamanho) return 'invalida'
  return { inicio, fim: final }
}

function nomeParaDownload(bruto: unknown, chave: string): string {
  const texto = typeof bruto === 'string' ? bruto : ''
  const limpo = texto.replace(/[\x00-\x1f\x7f"\\/]/g, '').trim().slice(0, 150)
  return limpo || chave
}

function recusar(reply: FastifyReply, status: number) {
  return reply.status(status).send({ error: status === 404 ? 'Arquivo não encontrado' : 'Link inválido ou expirado' })
}

export const arquivosRoutes: FastifyPluginAsync = async (app) => {
  app.get('/:chave', async (request, reply) => {
    const { chave } = request.params as { chave: string }
    const consulta = request.query as { exp?: string; sig?: string; dl?: string; n?: string }
    if (!chaveValida(chave) || !assinaturaConfere(chave, Number(consulta.exp), String(consulta.sig ?? ''))) {
      return recusar(reply, 403)
    }

    const caminho = caminhoDaChave(chave)
    let tamanho: number
    try {
      tamanho = (await fs.stat(caminho)).size
    } catch {
      return recusar(reply, 404)
    }

    const mime = tipoDaChave(chave)
    const forcaDownload = consulta.dl === '1' || !abreNoNavegador(mime)
    const disposicao = forcaDownload ? 'attachment' : 'inline'
    const nome = encodeURIComponent(nomeParaDownload(consulta.n, chave))

    reply
      .header('Content-Type', mime)
      .header('Content-Disposition', `${disposicao}; filename*=UTF-8''${nome}`)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cache-Control', 'private, max-age=3600')
      .header('Accept-Ranges', 'bytes')

    const faixa = faixaPedida(request.headers.range, tamanho)
    if (faixa === 'invalida') {
      return reply.status(416).header('Content-Range', `bytes */${tamanho}`).send()
    }
    if (faixa) {
      return reply
        .status(206)
        .header('Content-Range', `bytes ${faixa.inicio}-${faixa.fim}/${tamanho}`)
        .header('Content-Length', faixa.fim - faixa.inicio + 1)
        .send(createReadStream(caminho, { start: faixa.inicio, end: faixa.fim }))
    }
    return reply.header('Content-Length', tamanho).send(createReadStream(caminho))
  })
}
