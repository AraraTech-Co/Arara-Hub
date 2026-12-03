# Espelho Portal ↔ GitHub (Issue)

## O que faz

Tracking mínimo Portal → GitHub (sem espelhar os dois Kanbans):

| Momento no Portal | No GitHub |
|-------------------|-----------|
| Escala para Dev (`POST /tickets/:id/escalar-dev`) | **Cria** a Issue no repo (`SGC` \| `PDV` \| `SGI`) |
| Card vai para **Aplicado no Cliente** (`POST /dev/tickets/:id/mover`) | **Fecha** a Issue (`state: closed`, `state_reason: completed`) + comentário curto |

Grava no card Dev: `github_repo`, `github_issue_*`, `github_sync_status`.

**Não** há Project do GitHub nem sync de colunas/status intermediários.

Se o GitHub falhar, a ação no Portal **não** é revertida (card criado ou movido mesmo assim; `github_sync_status: "error"`).

## Regra

- **Kanban / status:** só no Portal.
- **Issue:** aberta na escalação, resolvida quando o card é aplicado no cliente.
- Descarte **não** fecha a Issue (só Aplicado no Cliente).
- Sync GitHub → Portal (webhook) é fase futura e opcional.

## Ops

| Onde | Nome | Uso |
|------|------|-----|
| GitHub Actions secret | `KEY_GITHUB` | CI |
| AppSecret `portal-suporte` | `github_pat` | Runtime (`ctx.secrets.get`) — mesmo valor da PAT da org |

Scopes: `repo` (Issues nos 3 repos). **Project não é necessário.**

Allowlist: `portal-suporte:api.github.com` em `SANDBOX_FETCH_ALLOWLIST_BY_APP`.

```bash
export KEY_GITHUB='…'
python3 apps/portal-suporte/scripts/github-kanban-ops.py
```

## Autoração

- Modelo: `scripts/kanban-dev-modelo.py`
- Handler: `scripts/kanban-dev-regras.py` → `--sync-routes`
- Campos no quadro: `scripts/kanban-performance.py` (`CAMPOS`)
