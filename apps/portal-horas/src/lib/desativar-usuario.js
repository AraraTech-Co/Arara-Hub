// =============================================================================
// Desativar e reativar alguém no Gestão de Horas, junto com a ENTRADA no app.
//
// A entrada é a membership na plataforma (/v1/apps/portal-horas/members), que só
// quem administra o app NA PLATAFORMA (dono ou membership admin) pode mexer. O
// handler do Horas não alcança a membership; por isso é a tela que faz os dois.
//
// As duas ordens falham FECHADAS:
//   Desativar: 1) tira a membership  2) grava active:false
//   Reativar:  1) grava active:true   2) devolve a membership user
// Assim, uma falha no meio deixa a pessoa de fora, nunca dentro sem querer.
//
// Desenho: docs/portal-suporte/2026-12-09-desenho-horas-tirar-cadastro-tira-entrada.md
// =============================================================================

export const PAPEL_DE_ENTRADA = 'user';

export const MSG_PLATAFORMA_403 =
  'Só quem administra o Gestão de Horas na plataforma (dono ou admin do app) pode desativar ou reativar. Peça ao Leonardo.';

export const AVISO_DONO =
  'Esta pessoa é dona do app na plataforma: desativar só barra a tela do Horas.';

function erro(mensagem, code) {
  const e = new Error(mensagem);
  e.code = code;
  return e;
}

/**
 * Papel da pessoa na membership do app: string, null (não é membro), ou lança.
 * `api.membros()` devolve `{ status, membros }`.
 */
async function papelNoApp(api, userId, quando) {
  let r;
  try {
    r = await api.membros();
  } catch {
    r = null;
  }
  if (r && r.status === 403) throw erro(`${quando}${MSG_PLATAFORMA_403}`, 'plataforma_403');
  if (!r || r.status !== 200 || !Array.isArray(r.membros)) {
    throw erro(`${quando}Não deu para conferir a entrada no app. Tente de novo.`, 'membros_indisponivel');
  }
  const m = r.membros.find((x) => x && String(x.userId) === String(userId));
  return m ? String(m.role) : null;
}

/**
 * Desativa `alvo` ({ id }) em nome de `eu` ({ id }).
 * `api`: { membros(), tirar(userId) → status, dar(userId, role) → status,
 *          gravarAtivo(userId, ativo) (lança se falhar), donoDoApp() → id|null }.
 * Devolve { precisaConfirmar, papel } quando o alvo tem papel diferente de user
 * na membership e `confirmado` não veio; senão { feito: true, aviso }.
 */
export async function desativarUsuario(api, alvo, eu, { confirmado = false } = {}) {
  if (String(alvo.id) === String(eu.id)) {
    throw erro('Você não pode desativar a si mesmo.', 'a_si_mesmo');
  }
  const antes = 'Não desativado: ';
  const papel = await papelNoApp(api, alvo.id, antes);
  if (papel !== null && papel !== PAPEL_DE_ENTRADA && !confirmado) {
    return { precisaConfirmar: true, papel };
  }

  // 1) tira a entrada. Quem já não é membro (404) conta como retirado.
  if (papel !== null) {
    let st;
    try {
      st = await api.tirar(alvo.id);
    } catch {
      st = 0;
    }
    if (st === 403) throw erro(`${antes}${MSG_PLATAFORMA_403}`, 'plataforma_403');
    if (st !== 404 && !(st >= 200 && st < 300)) {
      throw erro(`${antes}a entrada no app não pôde ser retirada. Nada mudou; tente de novo.`, 'tirar_falhou');
    }
  }

  // 2) marca o cadastro como desativado.
  try {
    await api.gravarAtivo(alvo.id, false);
  } catch {
    throw erro(
      'Entrada no app retirada, mas o cadastro não foi marcado como desativado. Tente de novo.',
      'gravar_falhou',
    );
  }

  let dono = null;
  try {
    dono = await api.donoDoApp();
  } catch {
    dono = null;
  }
  return { feito: true, aviso: dono && String(dono) === String(alvo.id) ? AVISO_DONO : null };
}

/** Reativa `alvo`: grava active:true e depois devolve a membership user (sem regravar quem já é membro). */
export async function reativarUsuario(api, alvo) {
  try {
    await api.gravarAtivo(alvo.id, true);
  } catch {
    throw erro('Não reativado: o cadastro não pôde ser gravado. Nada mudou; tente de novo.', 'gravar_falhou');
  }
  const depois = 'Reativado, mas a entrada no app não foi devolvida: ';
  // Relê logo antes do POST: o POST é upsert e rebaixaria um admin do app.
  const papel = await papelNoApp(api, alvo.id, depois);
  if (papel !== null) return { feito: true, jaEraMembro: true };
  let st;
  try {
    st = await api.dar(alvo.id, PAPEL_DE_ENTRADA);
  } catch {
    st = 0;
  }
  if (st === 403) throw erro(`${depois}${MSG_PLATAFORMA_403}`, 'plataforma_403');
  if (!(st >= 200 && st < 300)) throw erro(`${depois}tente de novo.`, 'dar_falhou');
  return { feito: true, jaEraMembro: false };
}

/** API real: plataforma com o JWT de quem está na tela; o cadastro pelo cliente do Horas. */
export function apiDaPlataforma({ araraUrl, slugPublico, slugArmazenado, token, patchUsuario }) {
  const base = String(araraUrl || '').replace(/\/$/, '');
  const auth = () => ({ Authorization: `Bearer ${token()}` });
  return {
    async membros() {
      const r = await fetch(`${base}/v1/apps/${slugPublico}/members`, { headers: auth() });
      if (!r.ok) return { status: r.status, membros: null };
      const b = await r.json().catch(() => ({}));
      return { status: 200, membros: Array.isArray(b.members) ? b.members : null };
    },
    async tirar(userId) {
      const r = await fetch(`${base}/v1/apps/${slugPublico}/members/${encodeURIComponent(userId)}`, {
        method: 'DELETE',
        headers: auth(),
      });
      return r.status;
    },
    async dar(userId, role) {
      const r = await fetch(`${base}/v1/apps/${slugPublico}/members`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, role }),
      });
      return r.status;
    },
    gravarAtivo: (userId, ativo) => patchUsuario(userId, { active: ativo }),
    async donoDoApp() {
      // GET /v1/apps/:slug não resolve o apelido: usa o slug do banco.
      const r = await fetch(`${base}/v1/apps/${slugArmazenado}`, { headers: auth() });
      if (!r.ok) return null;
      const b = await r.json().catch(() => ({}));
      return b && b.app && b.app.ownerId ? String(b.app.ownerId) : null;
    },
  };
}
