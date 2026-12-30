/**
 * O que as rotas do WhatsApp repetiam em cada handler: as correntes de guarda
 * e o jeito de a camada antiga falhar quando o registro não existia.
 */
import { controle, desativado, sessao, type Guarda } from '../nucleo/guarda.js'
import type { Linha, Tabela } from '../db/tabela.js'
import type { Pool, PoolClient } from 'pg'

/** sessão de support+ e nível support+: a maioria das rotas. */
export const PADRAO: Guarda[] = [sessao('support'), controle('support')]
/** sessão de support+ e nível admin+: cadastros e editor de fluxo. */
export const ADMIN: Guarda[] = [sessao('support'), controle('admin')]
/** só a sessão de support+ (o nível é conferido dentro da rota, quando é). */
export const SO_SESSAO: Guarda[] = [sessao('support')]
/** sessão de user+ e nível support+: o diagnóstico da Avisa (443, 449). */
export const DIAGNOSTICO: Guarda[] = [sessao('user'), controle('support')]
/** só barra quem está desativado; o resto a rota confere. */
export const SO_DESATIVADO: Guarda[] = [desativado()]
/** webhook e tarefas do agendador: a autenticação é a da própria rota. */
export const NENHUMA: Guarda[] = []

/** Nome completo do model antigo, para as mensagens de erro saírem iguais. */
export function nomeAntigo(model: string): string {
  return `portal-suporte-${model}`
}

/** `update` da camada antiga: registro inexistente LANÇA (e a rota responde 500). */
export async function atualizarOuLancar(db: Pool | PoolClient, t: Tabela, model: string, id: string, patch: Record<string, unknown>): Promise<Linha> {
  const r = await t.atualizar(db, id, patch)
  if (!r) throw new Error(`${nomeAntigo(model)} not found: ${id}`)
  return r
}

/** `delete` da camada antiga: registro inexistente LANÇA. */
export async function apagarOuLancar(db: Pool | PoolClient, t: Tabela, model: string, id: string): Promise<void> {
  if (!(await t.apagar(db, id))) throw new Error(`${nomeAntigo(model)} not found: ${id}`)
}
