# Espelho Portal ↔ GitHub (Issue)

## O que faz

Tracking mínimo Portal ↔ GitHub (sem espelhar colunas dos dois Kanbans):

| Direção | Momento | Efeito |
|---------|---------|--------|
| Portal → GitHub | Escala para Dev (`POST /tickets/:id/escalar-dev`) | **Cria** a Issue no repo (`SGC` \| `PDV` \| `SGI`) |
| Portal → GitHub | Card → **Aplicado no Cliente** | **Fecha** (`state_reason: completed`) + comentário |
| Portal → GitHub | Card → **Descartado** | **Fecha** (`state_reason: not_planned`) + comentário com o motivo |
| GitHub → Portal | Botão **Sincronização** (`POST /dev/github/sincronizar`) | Issues **abertas** → demandas internas no Kanban Dev |

Grava no card Dev: `github_repo`, `github_issue_*`, `github_sync_status`, e `product` (= repo).

**Não** há Project do GitHub nem sync de colunas/status intermediários. **Não** há webhook — a sync inversa é sob demanda.

Se o GitHub falhar na escalação/fechamento, a ação no Portal **não** é revertida (card criado ou movido mesmo assim; `github_sync_status: "error"`).

## Regra

- **Kanban Dev / status (escalação, Nova demanda, sync):** só no Portal.
- **Issue (escalação):** aberta na escalação; fechada em Aplicado no Cliente **ou** Descartado.
- **Sync GitHub → Portal:** só Issues abertas; PRs ignorados; cards existentes não são atualizados.

## Sync GitHub → Kanban Dev

`POST /dev/github/sincronizar` (developer+):

1. Lista Issues `state=open` em `AraraTech-Co/{SGC,PDV,SGI}` (paginado; ignora PRs).
2. Indexa cards Dev por `github_repo` + `github_issue_number`.
3. Para cada Issue sem match: cria demanda interna (`source: "github_sync"`, `status: no_status`, tipo default `desenvolvimento`, `github_sync_status: "ok"`). **Não** cria Issue de volta.
4. Resposta: `{ created, skipped, scanned, by_repo, errors? }`.

Idempotente: clicar de novo só cria o que faltava. Cards da escalação (já com vínculo) são `skipped`.

UI: botão **Sincronização** no header do Kanban Dev (`kanbanDevApi.sincronizarGithub()`).

## Demandas internas / Projects (ex. 8PA)

**Decisão de processo (03/12/2026):** planejamento interno em GitHub Projects (ex.: Project **8PA**) fica **só no GitHub** por enquanto — Issues, colunas e arraste no GitHub. O Portal **não** espelha esses Projects.

| Onde | O quê |
|------|--------|
| GitHub Project (ex. 8PA) | Planejamento de features / Issues internas |
| Kanban Dev | Escalação do Suporte + “Nova demanda” + sync de Issues abertas |
| Módulo **Projetos** do Portal (`/admin/projetos`) | Cronograma/Gantt e `ProjetoAtividade` — **não** é o mesmo que um GitHub Project |

**Projetos Portal ≠ Project GitHub.** O módulo Projetos tem atividades próprias (`ProjetoAtividade`) e pode vincular cards Dev ao Gantt; isso é independente do Project 8PA no GitHub.

### Direção futura (opcional)

Espelho de Issues de um Project → **`ProjetoAtividade` somente leitura** sob um Projeto Portal (ex. “8PA”), separado desta sync para o Kanban Dev. Status/arraste do Project continuariam só no GitHub.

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
