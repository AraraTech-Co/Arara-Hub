# Espelho Portal ↔ GitHub (Kanban Dev)

## Fase 1 (só criação)

Quando o suporte escala um chamado (`POST /tickets/:id/escalar-dev`):

1. Cria o card no **Kanban Dev** do Portal (como já fazia).
2. Cria uma **Issue** no repositório escolhido (`SGC` | `PDV` | `SGI` na org `AraraTech-Co`).
3. Adiciona a Issue ao Project org **Kanban Dev**.
4. Grava no card Dev: `github_repo`, `github_issue_*`, `github_project_item_id`, `github_sync_status`.

Se o GitHub falhar, a escalação **não** é revertida: o card Dev fica com `github_sync_status: "error"` e o motivo em `github_sync_error`.

## Regra para fases seguintes (sync de boards)

**O card do Portal Suporte é a fonte de verdade.** Sync futuro: **Portal → GitHub**.  
GitHub não manda status de volta para o Portal. Nesta fase ainda **não** há sync de colunas, assignees nem comentários.

## Ops — token e Project

| Onde | Nome | Uso |
|------|------|-----|
| GitHub Actions secret | `KEY_GITHUB` | Token da **organização** (não o PAT pessoal do `gh` local) |
| AppSecret `portal-suporte` | `github_pat` | **Mesmo valor** de `KEY_GITHUB` — a API lê via `ctx.secrets.get("github_pat")` |
| AppSecret (opcional) | `github_project_id` | Node id `PVT_…` do Project; se ausente, o handler resolve pelo título `Kanban Dev` |

Scopes necessários no token org: `repo` + `project`.

Allowlist de fetch (API): `portal-suporte:api.github.com` em `SANDBOX_FETCH_ALLOWLIST_BY_APP`.

Lookup manual do Project (com o token org, não o `gh` pessoal):

```bash
export KEY_GITHUB='…'   # valor do secret da org
python3 apps/portal-suporte/scripts/github-kanban-ops.py
```

## Autoração no monorepo

- Modelo: `scripts/kanban-dev-modelo.py`
- Handler: `scripts/kanban-dev-regras.py` → `--sync-routes`
- Campos no quadro: `scripts/kanban-performance.py` (lista `CAMPOS`)
