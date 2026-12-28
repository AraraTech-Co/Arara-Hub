# Espelho Portal ↔ GitHub (Issue)

## O que faz

Tracking mínimo Portal ↔ GitHub (sem espelhar colunas dos dois Kanbans):

| Direção | Momento | Efeito |
|---------|---------|--------|
| Portal → GitHub | Escala para Dev (`POST /tickets/:id/escalar-dev`) | **Cria** a Issue no repo (`SGC` \| `PDV` \| `SGI`) |
| Portal → GitHub | Card → **Aplicado no Cliente** | **Fecha** (`state_reason: completed`) + comentário |
| Portal → GitHub | Card → **Descartado** | **Fecha** (`state_reason: not_planned`) + comentário com o motivo |
| GitHub → Portal | Botão **Sincronização** (`POST /dev/github/sincronizar`) | Issues **abertas** → demandas internas no Kanban Dev |
| GitHub → Portal | Botão **Vincular PRs** (`POST /dev/github/vincular-prs`) | PRs abertos/merged → `pull_request_url` nos cards **sem** link |

Grava no card Dev: `github_repo`, `github_issue_*` (inclui `github_issue_key`, a chave canônica `<REPO>#<NUMERO>`), `github_sync_status`, e `product` (= repo). Vincular PRs grava só `pull_request_url`.

**Não** há Project do GitHub nem sync de colunas/status intermediários. **Não** há webhook — a sync inversa é sob demanda. Vincular PRs **não** move o card de coluna.

Se o GitHub falhar na escalação/fechamento, a ação no Portal **não** é revertida (card criado ou movido mesmo assim; `github_sync_status: "error"`).

## Regra

- **Kanban Dev / status (escalação, Nova demanda, sync):** só no Portal.
- **Issue (escalação):** aberta na escalação; fechada em Aplicado no Cliente **ou** Descartado.
- **Sync GitHub → Portal (Issues):** só Issues abertas; PRs ignorados na sync de Issues; cards existentes não são atualizados.
- **Vincular PRs:** só grava `pull_request_url`; não sobrescreve link manual; não altera status.

## Sync GitHub → Kanban Dev

`POST /dev/github/sincronizar` (developer+):

1. Toma a trava atômica `lock:github_sync` em `TicketSequence` (TTL 5 min, liberada no fim). Outra sync simultânea recebe `409`.
2. Lista Issues `state=open` em `AraraTech-Co/{SGC,PDV,SGI}` (paginado; ignora PRs).
3. Indexa cards Dev por `github_issue_key` (`<REPO>#<NUMERO>`), consultando também por filtro indexado e fazendo leitura completa sem o teto de 500 de `findMany` (particiona por status; se a leitura ficar incompleta, aborta com `500` em vez de arriscar duplicata).
4. Para cada Issue sem match: cria demanda interna (`source: "github_sync"`, `status: no_status`, tipo default `desenvolvimento`, `github_sync_status: "ok"`, `github_issue_key`). **Não** cria Issue de volta.
5. Resposta: `{ created, skipped, scanned, by_repo, errors? }`.

Idempotente: clicar de novo só cria o que faltava. Cards da escalação (já com vínculo) são `skipped`. A unicidade é reforçada no banco pelo índice único de `github_issue_key` (`packages/api/prisma/manual/2026-12-28-indices-github-issue-sync.sql`); um conflito de índice conta como `skipped`, nunca como novo card.

UI: botão **Sincronização** no header do Kanban Dev (`kanbanDevApi.sincronizarGithub()`).

## Vincular PRs → cards Dev

`POST /dev/github/vincular-prs` (developer+):

1. Lista PRs `state=open` (+ closed/merged recentes) em `AraraTech-Co/{SGC,PDV,SGI}`.
2. Candidatos: cards `quadro=dev` **sem** `pull_request_url`.
3. Match (nessa ordem de descoberta; um PR pode casar com um card):
   - Body/título com `Fixes` / `Closes` / `Resolves #N` → card com a mesma Issue (`github_repo` + `github_issue_number`).
   - Senão `DEV-#####` no título/corpo/branch → card com o mesmo número (`dev_ticket_number` / `ticket_number`); se o card já tem repo GitHub, só aceita PR desse repo.
4. Vários PRs no mesmo card: prefere open (não-draft) > draft > merged; empate pelo mais recente.
5. Grava só `pull_request_url` + ActivityLog `pull_request_linked`.
6. Resposta: `{ linked, skipped, scanned, by_repo, errors? }`.

UI: botão **Vincular PRs** no header (`kanbanDevApi.vincularPrs()`).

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

### Saneamento e índice único (aplicar antes de usar a sync corrigida)

O teto de 500 de `findMany` fez a sync antiga duplicar cards de Issues já vinculadas a cards antigos. Antes de criar o índice único no banco:

1. Relatório (só leitura): `DATABASE_URL=... node packages/api/scripts/portal-suporte/github-kanban-duplicatas.mjs --relatorio` — lista grupos duplicados, o card canônico sugerido e duplicatas com histórico que exigem `--confirmar=<ids>`.
2. Limpeza + backfill: `... --aplicar` (apaga só duplicatas seguras e grava `github_issue_key` nos cards canônicos) e, se houver pendentes, `... --aplicar --confirmar=<ids>`.
3. Confirmação: `... --verificar` deve mostrar `duplicatas por Issue=0, sem github_issue_key=0, chave divergente=0`.
4. Aplicar à mão, fora do pico e sem `BEGIN`, `packages/api/prisma/manual/2026-12-28-indices-github-issue-sync.sql` (`CREATE UNIQUE INDEX CONCURRENTLY` para a chave da Issue e para a trava de sync).
5. Garantir o campo no model `Ticket`: `python3 apps/portal-suporte/scripts/kanban-dev-modelo.py --aplicar` (passos 3 e 4 podem ser feitos em qualquer ordem, mas antes da sync).

Regressão: `node apps/portal-suporte/scripts/testes-handlers/sync-github-sem-duplicar.test.js`.

### Permissões do `github_pat`

Token fine-grained (ou classic `repo`) na org `AraraTech-Co`, repos **SGC / PDV / SGI**:

| Recurso | Mínimo | Usado por |
|---------|--------|-----------|
| Issues | Read & Write | Escalação, fechar Issue, Sincronização |
| **Pull requests** | **Read** | **Vincular PRs** (`GET …/pulls`) |
| Metadata | Read | (implícito no fine-grained) |

Sem **Pull requests: Read**, o GitHub responde `403 Resource not accessible by personal access token` em `/pulls` (Issues continua 200). Aí o botão **Vincular PRs** devolve `scanned: 0` e um erro por repo.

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
