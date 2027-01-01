-- Integrações da plataforma, configuradas no Console Admin. As de cada conta continuam em `integrations`.
-- `credentials` guarda só texto cifrado (server/lib/secrets.ts). Fica nulo quando a credencial vem do servidor.
CREATE TABLE platform_integrations (
  key TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1,
  credentials TEXT, saved_by INTEGER REFERENCES users(id) ON DELETE SET NULL, saved_at TEXT
);
-- Motivo da falha, para o Console explicar o que houve mesmo depois de reiniciar.
ALTER TABLE ai_usage ADD COLUMN error TEXT;
