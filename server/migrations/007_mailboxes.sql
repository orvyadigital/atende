-- O canal de e-mail passa a usar caixas de verdade (Hostinger Mail) no lugar do Resend: uma caixa por conta.
CREATE TABLE mailboxes (
  tenant_id INTEGER PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  mailbox_id TEXT NOT NULL UNIQUE, address TEXT NOT NULL COLLATE NOCASE,
  -- Última mensagem já vista na caixa de entrada. O que havia antes de ligar a caixa não entra no Atende.
  last_uid INTEGER NOT NULL DEFAULT 0, last_date TEXT, sent_folder TEXT, created_at TEXT NOT NULL
);
-- Onde a mensagem está na caixa. É o que permite responder na mesma sequência e achar a cópia enviada.
ALTER TABLE emails ADD COLUMN mailbox_id TEXT;
ALTER TABLE emails ADD COLUMN folder TEXT;
ALTER TABLE emails ADD COLUMN uid INTEGER;
ALTER TABLE emails ADD COLUMN subject TEXT;
ALTER TABLE emails ADD COLUMN sent_at TEXT;
-- O envio pode ter saído sem a confirmação voltar. Só a pasta de enviados responde.
ALTER TABLE emails ADD COLUMN unsure INTEGER NOT NULL DEFAULT 0;
CREATE INDEX emails_by_message ON emails(tenant_id, message_id);
-- Restos do Resend: a credencial e o código no endereço de resposta, que a Hostinger não oferece.
DELETE FROM platform_integrations WHERE key='resend';
DROP INDEX conv_email_token;
ALTER TABLE conversations DROP COLUMN email_token;
ALTER TABLE platform_integrations DROP COLUMN synced_at;
