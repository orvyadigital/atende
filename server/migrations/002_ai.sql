-- Uso do modelo de linguagem, com limite mensal por plano (ou por conta).
ALTER TABLE plans ADD COLUMN ai_limit INTEGER NOT NULL DEFAULT 1000;
UPDATE plans SET ai_limit = CASE key WHEN 'starter' THEN 200 WHEN 'growth' THEN 2000 WHEN 'pro' THEN 10000 ELSE 1000 END;
ALTER TABLE tenants ADD COLUMN ai_limit INTEGER;
CREATE TABLE ai_usage (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, feature TEXT NOT NULL, model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0, ok INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
);
CREATE INDEX ai_usage_by_tenant ON ai_usage(tenant_id, created_at);
