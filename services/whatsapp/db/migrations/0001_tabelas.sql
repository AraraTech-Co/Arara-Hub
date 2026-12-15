-- WhatsApp Service — tabelas iniciais do banco `whatsapp`.
--
-- Os ids são os mesmos de hoje (wac_…, wam_…, …): a cópia do histórico grava
-- o id antigo, e as rotas continuam respondendo os mesmos ids para a tela.
-- Todo campo que existia no JSON antigo e não ganhou coluna vai para `extras`,
-- para a cópia nunca perder dado.
--
-- Só acrescenta. Migration aplicada nunca é editada; a correção é uma nova.

CREATE TABLE IF NOT EXISTS contas (
  id          text PRIMARY KEY,
  nome        text,
  setor       text,
  numero      text,
  ativa       boolean NOT NULL DEFAULT true,
  extras      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS conversas (
  id                     text PRIMARY KEY,
  conta_id               text NOT NULL DEFAULT 'default',
  remote_jid             text NOT NULL DEFAULT '',
  remote_lid             text,
  is_group               boolean NOT NULL DEFAULT false,
  contact_name           text,
  nome_manual            boolean NOT NULL DEFAULT false,
  status                 text NOT NULL DEFAULT 'open',
  phase                  text NOT NULL DEFAULT 'novo',
  priority               text NOT NULL DEFAULT 'medium',
  unread_count           integer NOT NULL DEFAULT 0,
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
  pergunta_tentativas    integer NOT NULL DEFAULT 0,
  fluxo_esperando_desde  timestamptz,
  aguardando_desde       timestamptz,
  robo_pausado_ate       timestamptz,
  aviso_plantao_em       timestamptz,
  aviso_plantao_n        integer,
  aviso_plantao_janela   text,
  aviso_backup_em        timestamptz,
  -- Respostas guardadas pelo fluxo (resposta_1..3, documento, e-mail, telefone).
  respostas              jsonb NOT NULL DEFAULT '{}'::jsonb,
  extras                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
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
  id              text PRIMARY KEY,
  conversa_id     text NOT NULL REFERENCES conversas (id) ON DELETE CASCADE,
  -- Id da Avisa, ou local_<ts>/bot_<ts>/in_<ts> para as que nascem aqui.
  message_id      text,
  from_me         boolean NOT NULL DEFAULT false,
  sender_name     text,
  sender_id       text,
  sender_device   text,
  sender_jid      text,
  body            text NOT NULL DEFAULT '',
  status          text,
  "timestamp"     timestamptz NOT NULL DEFAULT now(),
  -- Referência `arquivo:<chave>` do disco (mesmo esquema da API).
  media_ref       text,
  media_type      text,
  media_name      text,
  media_url       text,
  citacao         jsonb,
  reacoes         jsonb,
  editada         boolean NOT NULL DEFAULT false,
  edicoes         jsonb,
  apagada         boolean NOT NULL DEFAULT false,
  apagada_em      timestamptz,
  apagada_por     text,
  extras          jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mensagens_conversa_ts_idx ON mensagens (conversa_id, "timestamp" DESC);
-- Mensagem repetida da Avisa é descartada pelo id dela. As ids geradas aqui
-- (local_<ts>, bot_<ts>, in_<ts>) ficam de fora: duas mensagens do robô no
-- mesmo milissegundo teriam a mesma id, e a segunda seria perdida.
CREATE UNIQUE INDEX IF NOT EXISTS mensagens_message_id_uniq
  ON mensagens (conversa_id, message_id)
  WHERE message_id IS NOT NULL AND message_id <> ''
    AND message_id NOT LIKE 'local\_%' AND message_id NOT LIKE 'bot\_%' AND message_id NOT LIKE 'in\_%';

CREATE TABLE IF NOT EXISTS eventos (
  id           text PRIMARY KEY,
  conversa_id  text NOT NULL,
  type         text,
  kind         text,
  from_value   text,
  to_value     text,
  actor_id     text,
  note         text,
  payload      jsonb,
  extras       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);
-- Sem FK: há eventos com conversation_id que não é conversa (ex.: diagnóstico).
CREATE INDEX IF NOT EXISTS eventos_conversa_idx ON eventos (conversa_id, created_at);
CREATE INDEX IF NOT EXISTS eventos_kind_idx ON eventos (kind, created_at DESC);

CREATE TABLE IF NOT EXISTS fluxos (
  id          text PRIMARY KEY,
  name        text NOT NULL DEFAULT '',
  enabled     boolean NOT NULL DEFAULT false,
  priority    integer NOT NULL DEFAULT 0,
  entry       jsonb,
  draft       jsonb,
  published   jsonb,
  version     integer NOT NULL DEFAULT 0,
  extras      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fluxos_prioridade_idx ON fluxos (enabled, priority, created_at);

CREATE TABLE IF NOT EXISTS tags (
  id          text PRIMARY KEY,
  name        text NOT NULL DEFAULT '',
  color       text,
  active      boolean NOT NULL DEFAULT true,
  extras      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS conversa_tags (
  id           text PRIMARY KEY,
  conversa_id  text NOT NULL,
  tag_id       text NOT NULL,
  extras       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS conversa_tags_uniq ON conversa_tags (conversa_id, tag_id);

CREATE TABLE IF NOT EXISTS notas (
  id           text PRIMARY KEY,
  conversa_id  text NOT NULL,
  author_id    text,
  body         text NOT NULL DEFAULT '',
  extras       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notas_conversa_idx ON notas (conversa_id, created_at);

CREATE TABLE IF NOT EXISTS agentes (
  id              text NOT NULL,
  profile_id      text PRIMARY KEY,
  online          boolean NOT NULL DEFAULT false,
  som_ligado      boolean NOT NULL DEFAULT true,
  max_concurrent  integer NOT NULL DEFAULT 5,
  signature       text,
  last_seen_at    timestamptz,
  extras          jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS departamentos (
  id          text PRIMARY KEY,
  name        text NOT NULL DEFAULT '',
  slug        text,
  menu_key    text,
  color       text,
  active      boolean NOT NULL DEFAULT true,
  extras      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS motivos_encerramento (
  id          text PRIMARY KEY,
  name        text NOT NULL DEFAULT '',
  active      boolean NOT NULL DEFAULT true,
  position    integer NOT NULL DEFAULT 0,
  extras      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS respostas_rapidas (
  id          text PRIMARY KEY,
  extras      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS automacoes (
  id             text PRIMARY KEY,
  name           text NOT NULL DEFAULT '',
  trigger        text,
  action         text,
  conditions     jsonb,
  action_params  jsonb,
  active         boolean NOT NULL DEFAULT true,
  extras         jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS grupos (
  id          text PRIMARY KEY,
  extras      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
