-- Canal de e-mail: fila de envio, situação de entrega e registro do que já chegou.
-- Uma linha por mensagem. `part_id` fica nulo quando o e-mail recebido foi ignorado; `reason` diz por quê.
CREATE TABLE emails (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  part_id INTEGER REFERENCES parts(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('in','out')), address TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','sent','delivered','delayed','bounced','complained','failed','received','ignored')),
  reason TEXT, send_key TEXT, provider_id TEXT, message_id TEXT, in_reply_to TEXT,
  attempts INTEGER NOT NULL DEFAULT 0, next_at TEXT, created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX emails_by_part ON emails(part_id);
CREATE UNIQUE INDEX emails_by_provider ON emails(tenant_id, direction, provider_id);
CREATE INDEX emails_due ON emails(next_at) WHERE next_at IS NOT NULL;
CREATE INDEX emails_by_month ON emails(created_at);
-- Parte do endereço de resposta que leva de volta à conversa. Aleatória, para ninguém escrever na conversa de outro.
ALTER TABLE conversations ADD COLUMN email_token TEXT;
CREATE UNIQUE INDEX conv_email_token ON conversations(email_token);
-- Desde quando buscar o que chegou, e até onde a busca já foi.
ALTER TABLE platform_integrations ADD COLUMN connected_at TEXT;
ALTER TABLE platform_integrations ADD COLUMN synced_at TEXT;
UPDATE platform_integrations SET connected_at=saved_at;
