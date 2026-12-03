// Configurações pessoais (tela Configurações). O servidor devolve, em
// GET /user-settings, só o(s) registro(s) da própria pessoa; a tela usa o
// primeiro e salva por PATCH /user-settings/:id, ou cria por POST quando a
// pessoa ainda não tem registro. O dono é gravado pelo servidor.

export const CONFIG_PADRAO = Object.freeze({
  timezone: 'America/Sao_Paulo',
  weekStartsOn: 1,
  defaultView: 'list',
  emailDigest: false,
});

const CAMPOS = Object.keys(CONFIG_PADRAO);

/** Resposta do GET (lista, objeto ou vazio) → { id, ...campos } com padrões. */
export function configuracaoDaResposta(data) {
  const lista = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : data ? [data] : [];
  const r = lista.find((x) => x && typeof x === 'object') || null;
  const out = { id: r && r.id != null ? String(r.id) : null };
  for (const c of CAMPOS) out[c] = r && r[c] !== undefined && r[c] !== null ? r[c] : CONFIG_PADRAO[c];
  return out;
}

/** Salva: altera o registro existente ou cria um. Devolve a configuração gravada. */
export async function salvarConfiguracao(api, atual) {
  const corpo = {};
  for (const c of CAMPOS) corpo[c] = atual[c];
  const { data } = atual.id
    ? await api.patch(`/api/user-settings/${atual.id}`, corpo)
    : await api.post('/api/user-settings', corpo);
  return configuracaoDaResposta(data);
}
