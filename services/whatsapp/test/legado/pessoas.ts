/**
 * Quem chama, para as guardas: perfis em todos os níveis (inclusive apelidos
 * e nível que não existe), desativado, e as três formas de chegar — JWT,
 * sessão do portal (válida, vencida, revogada, verificador errado) e chave
 * sem pessoa.
 */
import type { Linha } from './bancada.js'

const FUTURO = '2027-01-01T00:00:00.000Z'
const PASSADO = '2026-12-01T00:00:00.000Z'

export const PERFIS: Linha[] = [
  { id: 'u_adm', role: 'admin', active: true, name: 'Ana Admin' },
  { id: 'u_sup', role: 'support', active: true, name: 'Sérgio Suporte' },
  { id: 'u_dev', role: 'developer', active: true, name: 'Davi Dev' },
  { id: 'u_usr', role: 'user', active: true, name: 'Ulisses Usuário' },
  { id: 'u_ger', role: 'Gerente', active: true, name: 'Gina Gerente' },
  { id: 'u_mem', role: 'member', active: true, name: 'Mel Member' },
  { id: 'u_xyz', role: 'xyz', active: true, name: 'Sem Nível' },
  { id: 'u_off', role: 'admin', active: false, name: 'Otto Desligado' },
  { id: 'u_semcampo', role: 'support', name: 'Sem Campo Active' },
  { id: 'u_conta', role: 'support', active: true, feature_grants: ['wa_conta_c2'], name: 'Carla Conta' },
]

export const SESSOES: Linha[] = [
  { id: 'ses_ok', user_id: 'u_sup', verificador: 'v1', expira_em: FUTURO },
  { id: 'ses_adm', user_id: 'u_adm', verificador: 'v2', expira_em: FUTURO },
  { id: 'ses_venc', user_id: 'u_adm', verificador: 'v3', expira_em: PASSADO },
  { id: 'ses_rev', user_id: 'u_adm', verificador: 'v4', expira_em: FUTURO, revogada: true },
  { id: 'ses_off', user_id: 'u_off', verificador: 'v5', expira_em: FUTURO },
]

export type Chamador = { nome: string; user?: unknown; headers?: Record<string, string> }

export const CHAMADORES: Chamador[] = [
  { nome: 'ninguém' },
  { nome: 'chave sem pessoa', user: { type: 'apiKey', keyId: 'k1' } },
  { nome: 'admin por JWT', user: { id: 'u_adm' } },
  { nome: 'support por JWT', user: { id: 'u_sup' } },
  { nome: 'developer por JWT', user: { id: 'u_dev' } },
  { nome: 'user por JWT', user: { id: 'u_usr' } },
  { nome: 'gerente (apelido)', user: { id: 'u_ger' } },
  { nome: 'member (apelido)', user: { id: 'u_mem' } },
  { nome: 'nível desconhecido', user: { id: 'u_xyz' } },
  { nome: 'desativado', user: { id: 'u_off' } },
  { nome: 'sem campo active', user: { userId: 'u_semcampo' } },
  { nome: 'JWT de quem não tem perfil', user: { id: 'u_fantasma' } },
  { nome: 'sessão válida (support)', headers: { 'x-portal-sessao': 'ok.v1' } },
  { nome: 'sessão válida (admin)', headers: { 'x-portal-sessao': 'adm.v2' } },
  { nome: 'sessão vencida', headers: { 'x-portal-sessao': 'venc.v3' } },
  { nome: 'sessão revogada', headers: { 'x-portal-sessao': 'rev.v4' } },
  { nome: 'sessão com verificador errado', headers: { 'x-portal-sessao': 'ok.errado' } },
  { nome: 'sessão de desativado', headers: { 'x-portal-sessao': 'off.v5' } },
  { nome: 'cabeçalho malformado', headers: { 'x-portal-sessao': 'semponto' } },
]

export const SEMENTE_PESSOAS = { Profile: PERFIS, Sessao: SESSOES }
