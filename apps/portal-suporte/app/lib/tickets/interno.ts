// Chamado interno (PRD v3, item 6, 02/12/2026).
//
// Chamado aberto pela própria equipe, sem cliente do outro lado. Fica na
// empresa "Arara Tech" do cadastro (decisão do André: sem exceção nos
// indicadores por empresa), não exige WhatsApp e começa sem enviar protocolo.
// O chamado grava `interno: true`; sem o campo, é um chamado comum.

import { chaveEmpresa } from '../empresas';

export const NOME_EMPRESA_INTERNA = 'Arara Tech';

type EmpresaParaAchar = {
  id: string;
  name: string;
  tradeName?: string | null;
  name_aliases?: string[] | null;
};

/**
 * A empresa "Arara Tech" do cadastro, ou `null` se ela ainda não foi cadastrada.
 * Recebe só as cadastradas (as que podem ser escolhidas). Casa pelo nome, pelo
 * nome fantasia ou pelo apelido, sem acento, espaço ou pontuação.
 */
export function acharEmpresaInterna<T extends EmpresaParaAchar>(empresas: T[]): T | null {
  const alvo = chaveEmpresa(NOME_EMPRESA_INTERNA);
  for (const e of empresas) {
    const nomes = [e.name, e.tradeName ?? '', ...(e.name_aliases ?? [])];
    if (nomes.some((n) => chaveEmpresa(String(n)) === alvo)) return e;
  }
  return null;
}

/** Só `true` gravado vale: chamado sem o campo nasceu antes dele e é comum. */
export function ehInterno(t: { interno?: unknown } | null | undefined): boolean {
  return !!t && t.interno === true;
}

export type FiltroInterno = 'todos' | 'so' | 'sem';

export const OPCOES_FILTRO_INTERNO: { value: FiltroInterno; label: string }[] = [
  { value: 'todos', label: 'Internos e de cliente' },
  { value: 'so', label: 'Só internos' },
  { value: 'sem', label: 'Sem internos' },
];

/** Valor da URL → filtro; o que não for conhecido vale como "todos". */
export function lerFiltroInterno(v: string | null | undefined): FiltroInterno {
  return v === 'so' || v === 'sem' ? v : 'todos';
}

export function passaNoFiltroInterno(t: { interno?: unknown }, filtro: FiltroInterno): boolean {
  if (filtro === 'so') return ehInterno(t);
  if (filtro === 'sem') return !ehInterno(t);
  return true;
}

/** O WhatsApp do cliente só é obrigatório no chamado comum. */
export function exigeWhatsapp(interno: boolean): boolean {
  return !interno;
}

/**
 * O `protocolo_canal` que vai ao servidor. No comum, só a escolha de NÃO enviar
 * vai (sem o campo, envia como sempre). No interno, o servidor só envia com
 * "whatsapp" explícito (item 7, 03/12/2026), então a escolha vai sempre.
 */
export function protocoloNoEnvio(interno: boolean, canal: string): 'nenhum' | 'whatsapp' | undefined {
  if (canal === 'nenhum') return 'nenhum';
  if (interno && canal === 'whatsapp') return 'whatsapp';
  return undefined;
}
