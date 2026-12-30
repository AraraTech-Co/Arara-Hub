-- WhatsApp Service — tabelas iniciais do banco `whatsapp`.
--
-- Os ids são os mesmos de hoje (wac_…, wam_…, …): a cópia do histórico grava
-- o id antigo, e as rotas continuam respondendo os mesmos ids para a tela.
--
-- As colunas têm o MESMO NOME dos campos de hoje (conversation_id, media_data,
-- remote_jid…), e os campos herdados não têm valor padrão: o que a cópia grava
-- volta igual, ausente continua ausente (NULL). Todo campo antigo sem coluna
-- vai para `extras`, para a cópia nunca perder dado.
--
-- Só acrescenta. Migration aplicada nunca é editada; a correção é uma nova.

CREATE TABLE IF NOT EXISTS contas (
  -- Ordem de gravação: a cópia insere na ordem de criação da plataforma, então
  -- `seq DESC` repete a ordem que o findMany de hoje devolvia (mais nova primeiro).
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  id          text PRIMARY KEY,
  nome        text,
  setor       text,
  numero      text,
  ativa       boolean,
  extras      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz,
  updated_at  timestamptz
);

CREATE TABLE IF NOT EXISTS conversas (
  -- Ordem de gravação: a cópia insere na ordem de criação da plataforma, então
  -- `seq DESC` repete a ordem que o findMany de hoje devolvia (mais nova primeiro).
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  id                     text PRIMARY KEY,
  conta_id               text,
  remote_jid             text,
  remote_lid             text,
  is_group               boolean,
  contact_name           text,
  nome_manual            boolean,
  status                 text,
  phase                  text,
  priority               text,
  unread_count           integer,
  instance               text,
  assigned_to_id         text,
  department_id          text,
  company_id             text,
  company_contact_id     text,
  client_user_id         text,
  unit_id                text,
  ticket_id              text,
  close_reason_id        text,
  assigned_at            timestamptz,
  first_response_at      timestamptz,
  last_inbound_at        timestamptz,
  last_outbound_at       timestamptz,
  resolved_at            timestamptz,
  arquivada_em           timestamptz,
  fase_antes_de_arquivar text,
  menu_node              text,
  pergunta_tentativas    integer,
  fluxo_esperando_desde  timestamptz,
  aguardando_desde       timestamptz,
  robo_pausado_ate       timestamptz,
  aviso_plantao_em       timestamptz,
  aviso_plantao_n        integer,
  aviso_plantao_janela   text,
  aviso_backup_em        timestamptz,
  extras                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at             timestamptz,
  updated_at             timestamptz
);

-- A entrada procura a conversa aberta do contato; a lista ordena por atualização.
CREATE INDEX IF NOT EXISTS conversas_jid_aberta_idx
  ON conversas (conta_id, remote_jid) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS conversas_jid_idx ON conversas (conta_id, remote_jid);
CREATE INDEX IF NOT EXISTS conversas_lid_idx ON conversas (remote_lid) WHERE remote_lid IS NOT NULL;
CREATE INDEX IF NOT EXISTS conversas_fase_idx ON conversas (phase, updated_at DESC);
CREATE INDEX IF NOT EXISTS conversas_responsavel_aberta_idx
  ON conversas (assigned_to_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS conversas_fluxo_esperando_idx
  ON conversas (fluxo_esperando_desde) WHERE fluxo_esperando_desde IS NOT NULL;
CREATE INDEX IF NOT EXISTS conversas_updated_idx ON conversas (updated_at DESC);

CREATE TABLE IF NOT EXISTS mensagens (
  -- Ordem de gravação: a cópia insere na ordem de criação da plataforma, então
  -- `seq DESC` repete a ordem que o findMany de hoje devolvia (mais nova primeiro).
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  id              text PRIMARY KEY,
  -- Sem FK: o histórico tem mensagem cuja conversa não existe mais, e a cópia
  -- precisa trazê-la igual.
  conversation_id text NOT NULL,
  -- Id da Avisa, ou local_<ts>/bot_<ts>/in_<ts> para as que nascem aqui.
  message_id      text,
  from_me         boolean,
  sender_name     text,
  sender_id       text,
  sender_device   text,
  sender_jid      text,
  body            text,
  status          text,
  "timestamp"     timestamptz,
  -- `arquivo:<chave>` no disco (mesmo esquema da API), nunca o conteúdo.
  media_data      text,
  media_type      text,
  media_name      text,
  media_url       text,
  citacao         jsonb,
  reacoes         jsonb,
  editada         boolean,
  edicoes         jsonb,
  apagada         boolean,
  apagada_em      timestamptz,
  apagada_por     text,
  extras          jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz
);

CREATE INDEX IF NOT EXISTS mensagens_conversa_ts_idx ON mensagens (conversation_id, "timestamp" DESC);
-- Mensagem repetida da Avisa é descartada pelo id dela. As ids geradas aqui
-- (local_<ts>, bot_<ts>, in_<ts>) ficam de fora: duas mensagens do robô no
-- mesmo milissegundo teriam a mesma id, e a segunda seria perdida.
CREATE UNIQUE INDEX IF NOT EXISTS mensagens_message_id_uniq
  ON mensagens (conversation_id, message_id)
  WHERE message_id IS NOT NULL AND message_id <> ''
    AND message_id NOT LIKE 'local\_%' AND message_id NOT LIKE 'bot\_%' AND message_id NOT LIKE 'in\_%';

CREATE TABLE IF NOT EXISTS eventos (
  -- Ordem de gravação: a cópia insere na ordem de criação da plataforma, então
  -- `seq DESC` repete a ordem que o findMany de hoje devolvia (mais nova primeiro).
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  id           text PRIMARY KEY,
  conversation_id  text,
  type         text,
  kind         text,
  from_value   text,
  to_value     text,
  actor_id     text,
  note         text,
  payload      jsonb,
  extras       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz
);
-- Sem FK: há eventos com conversation_id que não é conversa (ex.: diagnóstico).
CREATE INDEX IF NOT EXISTS eventos_conversation_idx ON eventos (conversation_id, created_at);
CREATE INDEX IF NOT EXISTS eventos_kind_idx ON eventos (kind, created_at DESC);

CREATE TABLE IF NOT EXISTS fluxos (
  -- Ordem de gravação: a cópia insere na ordem de criação da plataforma, então
  -- `seq DESC` repete a ordem que o findMany de hoje devolvia (mais nova primeiro).
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  id          text PRIMARY KEY,
  name        text,
  enabled     boolean,
  priority    integer,
  entry       jsonb,
  draft       jsonb,
  published   jsonb,
  version     integer,
  extras      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz,
  updated_at  timestamptz
);
CREATE INDEX IF NOT EXISTS fluxos_prioridade_idx ON fluxos (enabled, priority, created_at);

CREATE TABLE IF NOT EXISTS tags (
  -- Ordem de gravação: a cópia insere na ordem de criação da plataforma, então
  -- `seq DESC` repete a ordem que o findMany de hoje devolvia (mais nova primeiro).
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  id          text PRIMARY KEY,
  name        text,
  color       text,
  active      boolean,
  extras      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz,
  updated_at  timestamptz
);

CREATE TABLE IF NOT EXISTS conversa_tags (
  -- Ordem de gravação: a cópia insere na ordem de criação da plataforma, então
  -- `seq DESC` repete a ordem que o findMany de hoje devolvia (mais nova primeiro).
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  id           text PRIMARY KEY,
  conversation_id  text,
  tag_id       text,
  extras       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS conversa_tags_uniq ON conversa_tags (conversation_id, tag_id);

CREATE TABLE IF NOT EXISTS notas (
  -- Ordem de gravação: a cópia insere na ordem de criação da plataforma, então
  -- `seq DESC` repete a ordem que o findMany de hoje devolvia (mais nova primeiro).
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  id           text PRIMARY KEY,
  conversation_id  text,
  author_id    text,
  body         text,
  extras       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz
);
CREATE INDEX IF NOT EXISTS notas_conversation_idx ON notas (conversation_id, created_at);

CREATE TABLE IF NOT EXISTS agentes (
  -- Ordem de gravação: a cópia insere na ordem de criação da plataforma, então
  -- `seq DESC` repete a ordem que o findMany de hoje devolvia (mais nova primeiro).
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  id              text PRIMARY KEY,
  profile_id      text,
  online          boolean,
  som_ligado      boolean,
  max_concurrent  integer,
  signature       text,
  last_seen_at    timestamptz,
  extras          jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz,
  updated_at      timestamptz
);

-- Não é único: o histórico pode ter mais de uma linha por pessoa.
CREATE INDEX IF NOT EXISTS agentes_profile_idx ON agentes (profile_id);

CREATE TABLE IF NOT EXISTS departamentos (
  -- Ordem de gravação: a cópia insere na ordem de criação da plataforma, então
  -- `seq DESC` repete a ordem que o findMany de hoje devolvia (mais nova primeiro).
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  id          text PRIMARY KEY,
  name        text,
  slug        text,
  menu_key    text,
  color       text,
  active      boolean,
  extras      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz,
  updated_at  timestamptz
);

CREATE TABLE IF NOT EXISTS motivos_encerramento (
  -- Ordem de gravação: a cópia insere na ordem de criação da plataforma, então
  -- `seq DESC` repete a ordem que o findMany de hoje devolvia (mais nova primeiro).
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  id          text PRIMARY KEY,
  name        text,
  active      boolean,
  position    integer,
  extras      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz,
  updated_at  timestamptz
);

CREATE TABLE IF NOT EXISTS respostas_rapidas (
  -- Ordem de gravação: a cópia insere na ordem de criação da plataforma, então
  -- `seq DESC` repete a ordem que o findMany de hoje devolvia (mais nova primeiro).
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  id          text PRIMARY KEY,
  extras      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz,
  updated_at  timestamptz
);

CREATE TABLE IF NOT EXISTS automacoes (
  -- Ordem de gravação: a cópia insere na ordem de criação da plataforma, então
  -- `seq DESC` repete a ordem que o findMany de hoje devolvia (mais nova primeiro).
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  id             text PRIMARY KEY,
  name           text,
  trigger        text,
  action         text,
  conditions     jsonb,
  action_params  jsonb,
  active         boolean,
  extras         jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at     timestamptz,
  updated_at     timestamptz
);

CREATE TABLE IF NOT EXISTS grupos (
  -- Ordem de gravação: a cópia insere na ordem de criação da plataforma, então
  -- `seq DESC` repete a ordem que o findMany de hoje devolvia (mais nova primeiro).
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  id          text PRIMARY KEY,
  extras      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz,
  updated_at  timestamptz
);
