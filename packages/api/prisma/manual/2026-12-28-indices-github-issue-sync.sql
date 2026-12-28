-- Índices ÚNICOS para a sync GitHub → Kanban Dev (28/12/2026).
--
-- APLICAR À MÃO (não é migração do Prisma): `CREATE UNIQUE INDEX CONCURRENTLY` não
-- roda dentro de transação, e uma migração comum travaria as ESCRITAS da tabela
-- durante a construção. Fora do horário de pico. Um comando de cada vez, no
-- `psql`, sem `BEGIN`.
--
-- PRÉ-REQUISITO OBRIGATÓRIO: rodar ANTES o saneamento e o backfill
--   DATABASE_URL=... node packages/api/scripts/portal-suporte/github-kanban-duplicatas.mjs --relatorio
--   DATABASE_URL=... node packages/api/scripts/portal-suporte/github-kanban-duplicatas.mjs --aplicar
-- Um índice único falha se já existirem duplicatas ou cards sem a chave canônica.
--
-- POR QUÊ
--   A camada de modelos (`src/lib/models.ts`) guarda campos de modelos dinâmicos
--   dentro de `data` (jsonb). `create` SEMPRE gera um cuid novo para a coluna
--   `model_records.id`, então passar `id` em `data` NÃO cria uma chave única no
--   banco (os comentários "atomic claim via unique ModelRecord id" dos handlers
--   não são garantidos pela tabela). Estes índices de expressão são a trava real:
--   a segunda escrita com a mesma chave falha com P2002 e o handler trata como
--   "já existe", em vez de criar outro card.
--   Além de garantir unicidade, o índice 1 atende o filtro
--   `Ticket.findMany({ github_issue_key: "SGC#123" })` sem esbarrar no teto de
--   500 linhas de `findMany` (Prisma compara
--   `(data #> ARRAY['github_issue_key']::text[])::jsonb`, mesmo formato dos
--   índices de `conversation_id` em 2026-10-20).
--
-- ANTES: confirme espaço em disco (a construção lê a tabela inteira, inclusive
-- o TOAST). Acompanhe com: SELECT * FROM pg_stat_progress_create_index;
-- DEPOIS: ANALYZE model_records; e confira em pg_index que ambos são `indisvalid = t`.

-- 1) Um card por Issue do GitHub. `github_issue_key` é a chave canônica
--    "<REPO>#<NUMERO>" (ex.: "SGC#123"), gravada na escalação, na sync e no
--    backfill. Cards sem a chave ficam fora do índice (WHERE ... IS NOT NULL).
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS uq_model_records_ticket_github_issue_key
  ON model_records (app_id, model_name, ((data #> ARRAY['github_issue_key']::text[])::jsonb))
  WHERE model_name = 'portal-suporte-Ticket'
    AND (data #> ARRAY['github_issue_key']::text[]) IS NOT NULL;

-- 2) Trava atômica da sync: uma execução por vez. A linha de bloqueio vive em
--    `portal-suporte-TicketSequence` com `key = 'lock:github_sync'` e `expira_em`;
--    uma segunda chamada concorrente falha na criação com P2002 e recebe 409.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS uq_model_records_seq_github_sync_lock
  ON model_records (app_id, model_name, ((data #> ARRAY['key']::text[])::jsonb))
  WHERE model_name = 'portal-suporte-TicketSequence'
    AND (data->>'key') = 'lock:github_sync';

-- Se algum índice ficar INVALID (construção interrompida): DROP CONCURRENTLY e recriar.
-- ROLLBACK (sem efeito sobre os dados):
--   DROP INDEX CONCURRENTLY IF EXISTS uq_model_records_ticket_github_issue_key;
--   DROP INDEX CONCURRENTLY IF EXISTS uq_model_records_seq_github_sync_lock;
