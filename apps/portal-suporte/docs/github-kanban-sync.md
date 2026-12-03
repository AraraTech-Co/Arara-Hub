# Espelho Portal ↔ GitHub (Issue)

## O que faz

Quando o suporte escala um chamado (`POST /tickets/:id/escalar-dev`):

1. Cria o card no **Kanban Dev do Portal** (quadro interno).
2. Cria uma **Issue** no repositório escolhido (`SGC` | `PDV` | `SGI` na org `AraraTech-Co`).
3. Grava no card Dev: `github_repo`, `github_issue_*`, `github_sync_status`.

**Não** espelhamos os dois Kanbans: não há Project do GitHub, nem sync de colunas.

Se o GitHub falhar, a escalação **não** é revertida: o card Dev fica com `github_sync_status: "error"`.

## Regra

- **Kanban / status:** só no Portal.
- **Issue no GitHub:** vínculo e consulta (código, PR, discussão no repo).
- Sync GitHub → Portal (webhook) é fase futura e opcional — não mexe no quadro.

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
