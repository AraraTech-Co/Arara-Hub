# Espelho Portal ↔ GitHub (Issue)

## O que faz

Tracking mínimo Portal → GitHub (sem espelhar os dois Kanbans):

| Momento no Portal | No GitHub |
|-------------------|-----------|
| Escala para Dev (`POST /tickets/:id/escalar-dev`) | **Cria** a Issue no repo (`SGC` \| `PDV` \| `SGI`) |
| Card → **Aplicado no Cliente** | **Fecha** (`state_reason: completed`) + comentário |
| Card → **Descartado** | **Fecha** (`state_reason: not_planned`) + comentário com o motivo |

Grava no card Dev: `github_repo`, `github_issue_*`, `github_sync_status`.

**Não** há Project do GitHub nem sync de colunas/status intermediários.

Se o GitHub falhar, a ação no Portal **não** é revertida (card criado ou movido mesmo assim; `github_sync_status: "error"`).

## Regra

- **Kanban Dev / status (escalação e Nova demanda):** só no Portal.
- **Issue (escalação):** aberta na escalação; fechada em Aplicado no Cliente **ou** Descartado.

## Demandas internas / Projects (ex. 8PA)

**Decisão de processo (03/12/2026):** planejamento interno em GitHub Projects (ex.: Project **8PA**) fica **só no GitHub** por enquanto — Issues, colunas e arraste no GitHub. O Portal **não** espelha esses Projects.

| Onde | O quê |
|------|--------|
| GitHub Project (ex. 8PA) | Planejamento de features / Issues internas |
| Kanban Dev | Escalação do Suporte + “Nova demanda” no Portal |
| Módulo **Projetos** do Portal (`/admin/projetos`) | Cronograma/Gantt e `ProjetoAtividade` — **não** é o mesmo que um GitHub Project |

**Projetos Portal ≠ Project GitHub.** O módulo Projetos tem atividades próprias (`ProjetoAtividade`) e pode vincular cards Dev ao Gantt; isso é independente do Project 8PA no GitHub.

Limpeza de cards 8PA que ainda existam no Kanban Dev é operacional (sem migração automática neste momento).

### Direção futura (não implementada)

Se houver sync GitHub → Portal: Issues do Project → **`ProjetoAtividade` somente leitura** sob um Projeto Portal (ex. “8PA”), **não** cards no Kanban Dev. Status/arraste continuam só no GitHub.

## Ops

| Onde | Nome | Uso |
|------|------|-----|
| GitHub Actions secret | `KEY_GITHUB` | CI |
| AppSecret `portal-suporte` | `github_pat` | Runtime (`ctx.secrets.get`) — mesmo valor da PAT da org |

Scopes: `repo` (Issues nos 3 repos). **Project não é necessário** nesta fase.

Allowlist: `portal-suporte:api.github.com` em `SANDBOX_FETCH_ALLOWLIST_BY_APP`.

```bash
export KEY_GITHUB='…'
python3 apps/portal-suporte/scripts/github-kanban-ops.py
```

## Autoração

- Modelo: `scripts/kanban-dev-modelo.py`
- Handler: `scripts/kanban-dev-regras.py` → `--sync-routes`
- Campos no quadro: `scripts/kanban-performance.py` (`CAMPOS`)
