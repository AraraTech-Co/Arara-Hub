-- Cria o database `whatsapp` e o usuário dele no cluster Postgres que já existe.
--
-- QUEM RODA: quem administra o banco de produção (Leonardo ou Hefler), uma vez,
-- conectado como superusuário do cluster. Nada no deploy roda isto.
--
--   psql -v ON_ERROR_STOP=1 -v senha=<senha gerada> -f criar-banco.sql
--
-- A senha é a mesma de WA_DATABASE_URL em ~/arara-whatsapp/wa.env (o workflow
-- gera esse arquivo no primeiro deploy). Pode rodar mais de uma vez: o que já
-- existe não é recriado, e a senha é regravada com o valor informado.
--
-- O usuário `wa_app`:
--   - é dono só do database `whatsapp` (as migrations do serviço criam as tabelas);
--   - não recebe privilégio nenhum no database da plataforma;
--   - tem teto de conexões, para que o pico do WhatsApp não esgote as do cluster.
--
-- VOLTA: DROP DATABASE whatsapp; DROP ROLE wa_app;  (só antes da virada da
-- entrada; depois dela, o banco é a fonte das conversas — faça backup antes).

SELECT format('CREATE ROLE wa_app LOGIN CONNECTION LIMIT 20 PASSWORD %L', :'senha')
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wa_app')
\gexec

SELECT format('ALTER ROLE wa_app LOGIN CONNECTION LIMIT 20 PASSWORD %L', :'senha')
\gexec

SELECT 'CREATE DATABASE whatsapp OWNER wa_app ENCODING ''UTF8'' TEMPLATE template0'
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'whatsapp')
\gexec

REVOKE ALL ON DATABASE whatsapp FROM PUBLIC;
GRANT CONNECT, CREATE, TEMPORARY ON DATABASE whatsapp TO wa_app;
