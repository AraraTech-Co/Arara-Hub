/**
 * Os dados que continuam na plataforma (perfis, sessões, escala, chamados,
 * contatos, avisos de push…), lidos e gravados pela MESMA biblioteca que a API
 * usa: `buildModelsApi` com o cache de 30 s, `decryptSecret`,
 * `createNotification` e os anexos em disco. Uma regra num lugar só.
 *
 * Só a subida do serviço importa este arquivo: os testes injetam a camada em
 * memória da bancada no lugar dele.
 */
import { PrismaClient } from '@prisma/client'
import { decryptSecret } from '../../../../packages/api/src/lib/app-secrets.js'
import { dadosParaGravar, dadosParaLer } from '../../../../packages/api/src/lib/arquivos-em-disco.js'
import { modelsDoApp } from '../../../../packages/api/src/lib/models-cache.js'
import type { ModelApi as ModelApiDaApi } from '../../../../packages/api/src/lib/models.js'
import { createNotification, serializeNotification } from '../../../../packages/api/src/lib/notifications.js'
import { sandboxFetch, type SandboxFetchInit } from '../../../../packages/api/src/lib/sandbox-fetch.js'
import { instalarConversorDeArquivos } from '../db/arquivos.js'
import type { ModelApi, Notificacao, Plataforma, Rede } from '../nucleo/contexto.js'

export type App = { id: string; slug: string; name: string }

export class PlataformaReal {
  private constructor(
    private readonly prisma: PrismaClient,
    readonly app: App,
  ) {}

  static async abrir(databaseUrl: string, slug: string): Promise<PlataformaReal> {
    const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } })
    const app = await prisma.app.findUnique({ where: { slug } })
    if (!app) throw new Error(`App "${slug}" não existe na plataforma`)
    // O campo de arquivo das mensagens passa pela mesma conversão da API.
    instalarConversorDeArquivos({
      paraLer: (v) => (dadosParaLer({ v }, ['v']) as { v: unknown }).v,
      paraGravar: async (v) => (await dadosParaGravar({ v }, ['v'])).v,
    })
    return new PlataformaReal(prisma, { id: app.id, slug: app.slug, name: app.name })
  }

  /** O que uma requisição recebe. `ator`: id de quem age, para o `createdBy` da notificação. */
  async paraRequisicao(ator: string | null): Promise<Plataforma> {
    const apis = (await modelsDoApp(this.prisma, this.app.id, this.app.slug)) as Record<string, ModelApiDaApi>
    return {
      models: comMemoDePerfil(apis as unknown as Record<string, ModelApi>),
      secrets: {
        get: async (nome: string) => {
          if (typeof nome !== 'string' || !nome.trim()) throw new Error('secrets.get: name required')
          const row = await this.prisma.appSecret.findUnique({ where: { appId_name: { appId: this.app.id, name: nome.trim() } } })
          if (!row) return null
          try {
            return decryptSecret({ ciphertext: row.ciphertext, iv: row.iv, authTag: row.authTag })
          } catch {
            throw new Error('secrets.get: decrypt failed')
          }
        },
      },
      notify: async (n: Notificacao) => {
        const row = await createNotification(this.prisma, {
          userId: String(n?.userId || ''),
          title: String(n?.title || ''),
          body: String(n?.body || ''),
          severity: n?.severity,
          href: n?.href,
          sourceApp: n?.sourceApp ?? this.app.slug,
          createdBy: ator || null,
        })
        return serializeNotification(row)
      },
    }
  }

  /** O fetch dos handlers: mesma allowlist por app, só porta padrão, mesmos tetos. */
  rede(): Rede {
    return { fetch: (url, init) => sandboxFetch(url, (init ?? {}) as SandboxFetchInit, { appSlug: this.app.slug }) }
  }

  async fechar(): Promise<void> {
    await this.prisma.$disconnect()
  }
}

/**
 * O `Profile.findById` lembrado DENTRO de uma requisição, como a API faz
 * (`comMemoDeIdentidade`): a guarda, a trava de conta e a rota leem o mesmo
 * perfil uma vez só. Qualquer gravação em Profile esquece o que foi lembrado.
 */
export function comMemoDePerfil(models: Record<string, ModelApi>): Record<string, ModelApi> {
  const Profile = models.Profile
  if (!Profile) return models
  const memo = new Map<string, unknown>()
  const envolvido: ModelApi = {
    ...Profile,
    findById: async (id) => {
      const k = String(id)
      if (memo.has(k)) return memo.get(k)
      const v = await Profile.findById(k)
      memo.set(k, v)
      return v
    },
    create: async (d) => { memo.clear(); try { return await Profile.create(d) } finally { memo.clear() } },
    update: async (i, d) => { memo.clear(); try { return await Profile.update(i, d) } finally { memo.clear() } },
    delete: async (i) => { memo.clear(); try { return await Profile.delete(i) } finally { memo.clear() } },
  }
  const saida: Record<string, ModelApi> = { ...models }
  for (const nome of Object.keys(models)) if (models[nome] === Profile) saida[nome] = envolvido
  return saida
}
