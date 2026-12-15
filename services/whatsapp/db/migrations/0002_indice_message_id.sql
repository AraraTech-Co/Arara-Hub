-- A entrada confere "esta mensagem da Avisa já foi gravada?" e acha o alvo de
-- uma reação só pelo message_id, sem a conversa.
CREATE INDEX IF NOT EXISTS mensagens_message_id_idx ON mensagens (message_id);
