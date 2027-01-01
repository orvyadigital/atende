-- Números de WhatsApp de cada conta. O modo muda como o número conecta; fila, conversas e telas são as mesmas.
CREATE TABLE whatsapp_numbers (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('cloud','coexistence','qr')), name TEXT NOT NULL, phone TEXT,
  phone_number_id TEXT, waba_id TEXT, session TEXT UNIQUE,
  credentials TEXT, token_expires_at TEXT,
  state TEXT NOT NULL CHECK (state IN ('connecting','connected','attention','removed')), problem TEXT,
  checked_at TEXT, synced_at TEXT, created_by INTEGER REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL
);
CREATE INDEX whatsapp_by_tenant ON whatsapp_numbers(tenant_id);
-- Um número da Meta pertence a uma conta só: é por ele que a mensagem recebida acha o dono.
CREATE UNIQUE INDEX whatsapp_by_meta ON whatsapp_numbers(phone_number_id) WHERE state<>'removed';

-- Uma linha por mensagem do WhatsApp. Uma resposta com anexos vira várias.
CREATE TABLE whatsapp_messages (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  number_id INTEGER NOT NULL REFERENCES whatsapp_numbers(id) ON DELETE CASCADE,
  part_id INTEGER REFERENCES parts(id) ON DELETE CASCADE, conversation_id INTEGER REFERENCES conversations(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('in','out')), address TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('queued','sent','delivered','read','failed','received','ignored')),
  reason TEXT, payload TEXT, send_key TEXT, external_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 0, next_at TEXT, created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX whatsapp_by_external ON whatsapp_messages(number_id, external_id);
CREATE UNIQUE INDEX whatsapp_by_key ON whatsapp_messages(send_key);
CREATE INDEX whatsapp_by_part ON whatsapp_messages(part_id);
CREATE INDEX whatsapp_queue ON whatsapp_messages(number_id, id) WHERE status='queued';
CREATE INDEX whatsapp_by_month ON whatsapp_messages(created_at);

-- Como o WhatsApp identifica cada pessoa: telefone (tel:), número da Meta por empresa (bsuid:) ou conversa no WAHA (chat:).
-- Sem contact_id, guarda só o nome que veio da agenda do celular.
CREATE TABLE whatsapp_identities (
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, address TEXT NOT NULL,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE CASCADE, name TEXT, PRIMARY KEY (tenant_id, address)
);
CREATE INDEX whatsapp_identity_contact ON whatsapp_identities(contact_id);

-- Avisos recebidos da Meta e do WAHA, guardados antes de processar: se o servidor cair, nada se perde.
CREATE TABLE whatsapp_events (
  id INTEGER PRIMARY KEY, source TEXT NOT NULL CHECK (source IN ('meta','waha')), payload TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, next_at TEXT NOT NULL
);

ALTER TABLE conversations ADD COLUMN whatsapp_number_id INTEGER REFERENCES whatsapp_numbers(id) ON DELETE SET NULL;
ALTER TABLE conversations ADD COLUMN whatsapp_to TEXT;
CREATE INDEX conv_whatsapp ON conversations(whatsapp_number_id, contact_id);
