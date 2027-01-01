-- Plataforma
CREATE TABLE plans (
  id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL, price_cents INTEGER NOT NULL DEFAULT 0,
  seat_limit INTEGER NOT NULL, conversation_limit INTEGER NOT NULL, features TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE tenants (
  id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'trial' CHECK (status IN ('trial','active','suspended')),
  plan_id INTEGER NOT NULL REFERENCES plans(id), seat_limit INTEGER, conversation_limit INTEGER,
  feature_flags TEXT NOT NULL DEFAULT '{}', settings TEXT NOT NULL DEFAULT '{}', widget_key TEXT NOT NULL UNIQUE,
  onboarding TEXT NOT NULL DEFAULT '{}', trial_ends_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE users (
  id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, password_hash TEXT NOT NULL,
  is_super_admin INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  must_reset INTEGER NOT NULL DEFAULT 0, last_seen_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE memberships (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK (role IN ('admin','agent')),
  title TEXT, away INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, UNIQUE (tenant_id, user_id)
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE SET NULL, impersonating INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL
);
CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY, tenant_id INTEGER REFERENCES tenants(id) ON DELETE SET NULL, user_id INTEGER, actor TEXT NOT NULL,
  action TEXT NOT NULL, target TEXT, meta TEXT NOT NULL DEFAULT '{}', ip TEXT, created_at TEXT NOT NULL
);
CREATE INDEX audit_by_tenant ON audit_logs(tenant_id, id DESC);

-- Equipes
CREATE TABLE teams (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, name TEXT NOT NULL,
  emoji TEXT NOT NULL DEFAULT '💬', assignment TEXT NOT NULL DEFAULT 'manual' CHECK (assignment IN ('manual','round_robin','balanced')),
  last_assigned_id INTEGER, created_at TEXT NOT NULL
);
CREATE TABLE team_members (
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (team_id, user_id)
);

-- Pessoas
CREATE TABLE companies (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, name TEXT NOT NULL, domain TEXT,
  plan TEXT, size INTEGER, industry TEXT, monthly_spend INTEGER, created_at TEXT NOT NULL
);
CREATE TABLE contacts (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'lead' CHECK (type IN ('user','lead')), name TEXT, email TEXT COLLATE NOCASE, phone TEXT,
  company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL, owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  external_id TEXT, city TEXT, country TEXT, browser TEXT, os TEXT, sessions INTEGER NOT NULL DEFAULT 0,
  custom TEXT NOT NULL DEFAULT '{}', blocked INTEGER NOT NULL DEFAULT 0, unsubscribed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, last_seen_at TEXT
);
CREATE INDEX contacts_by_tenant ON contacts(tenant_id, last_seen_at DESC);
CREATE INDEX contacts_by_email ON contacts(tenant_id, email);
CREATE TABLE contact_notes (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE visitors (
  token_hash TEXT PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE, created_at TEXT NOT NULL
);
CREATE TABLE tags (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, name TEXT NOT NULL COLLATE NOCASE,
  color TEXT NOT NULL DEFAULT 'blue', archived INTEGER NOT NULL DEFAULT 0, created_by INTEGER, created_at TEXT NOT NULL, UNIQUE (tenant_id, name)
);
CREATE TABLE contact_tags (
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE, tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (contact_id, tag_id)
);

-- Conversas
CREATE TABLE sla_policies (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, name TEXT NOT NULL,
  first_reply_minutes INTEGER, next_reply_minutes INTEGER, close_minutes INTEGER, created_at TEXT NOT NULL
);
CREATE TABLE ticket_types (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'customer' CHECK (category IN ('customer','backoffice','tracker')), emoji TEXT NOT NULL DEFAULT '🎫',
  description TEXT, created_at TEXT NOT NULL
);
CREATE TABLE conversations (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, number INTEGER NOT NULL,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE, subject TEXT,
  channel TEXT NOT NULL DEFAULT 'chat' CHECK (channel IN ('chat','email','whatsapp','instagram','phone','api')),
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','snoozed','closed')), priority INTEGER NOT NULL DEFAULT 0,
  spam INTEGER NOT NULL DEFAULT 0, assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL, team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL, snoozed_until TEXT, waiting_since TEXT,
  ai_status TEXT NOT NULL DEFAULT 'none' CHECK (ai_status IN ('none','active','resolved','escalated')),
  is_ticket INTEGER NOT NULL DEFAULT 0, ticket_type_id INTEGER REFERENCES ticket_types(id) ON DELETE SET NULL,
  ticket_state TEXT CHECK (ticket_state IN ('submitted','in_progress','waiting','resolved')),
  sla_id INTEGER REFERENCES sla_policies(id) ON DELETE SET NULL, sla_due_at TEXT, sla_breached INTEGER NOT NULL DEFAULT 0,
  rating INTEGER CHECK (rating BETWEEN 1 AND 5), rating_comment TEXT, merged_into INTEGER REFERENCES conversations(id) ON DELETE SET NULL,
  attributes TEXT NOT NULL DEFAULT '{}', reopened_count INTEGER NOT NULL DEFAULT 0, first_reply_at TEXT, closed_at TEXT,
  contact_read_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE (tenant_id, number)
);
CREATE INDEX conv_list ON conversations(tenant_id, state, updated_at DESC);
CREATE INDEX conv_assignee ON conversations(tenant_id, assignee_id, state);
CREATE INDEX conv_contact ON conversations(contact_id);
CREATE INDEX conv_snooze ON conversations(state, snoozed_until);
CREATE TABLE parts (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('comment','note','event')), author_type TEXT NOT NULL CHECK (author_type IN ('user','contact','bot','system')),
  author_id INTEGER, body TEXT NOT NULL DEFAULT '', event TEXT, data TEXT NOT NULL DEFAULT '{}', attachments TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL
);
CREATE INDEX parts_by_conv ON parts(conversation_id, id);
CREATE INDEX parts_by_tenant ON parts(tenant_id, created_at);
CREATE TABLE conversation_tags (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (conversation_id, tag_id)
);
CREATE TABLE mentions (
  part_id INTEGER NOT NULL REFERENCES parts(id) ON DELETE CASCADE, conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (part_id, user_id)
);
CREATE TABLE conversation_reads (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at TEXT NOT NULL, PRIMARY KEY (conversation_id, user_id)
);
CREATE TABLE followers (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (conversation_id, user_id)
);
CREATE TABLE views (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, name TEXT NOT NULL,
  filters TEXT NOT NULL DEFAULT '{}', created_by INTEGER, created_at TEXT NOT NULL
);
CREATE TABLE macros (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, name TEXT NOT NULL, folder TEXT,
  body TEXT NOT NULL DEFAULT '', actions TEXT NOT NULL DEFAULT '[]', uses INTEGER NOT NULL DEFAULT 0, created_by INTEGER, created_at TEXT NOT NULL
);

-- Automação
CREATE TABLE workflows (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, name TEXT NOT NULL, trigger TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','live','paused')), audience TEXT NOT NULL DEFAULT 'all', channels TEXT NOT NULL DEFAULT '[]',
  steps TEXT NOT NULL DEFAULT '[]', runs INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE workflow_runs (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  workflow_id INTEGER NOT NULL REFERENCES workflows(id) ON DELETE CASCADE, conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'done' CHECK (status IN ('waiting','done','failed')), pending TEXT NOT NULL DEFAULT '[]', resume_at TEXT, created_at TEXT NOT NULL
);
CREATE INDEX runs_waiting ON workflow_runs(status, resume_at);

-- Conhecimento
CREATE TABLE collections (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, name TEXT NOT NULL, description TEXT,
  icon TEXT NOT NULL DEFAULT '📘', position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE articles (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, collection_id INTEGER REFERENCES collections(id) ON DELETE SET NULL,
  title TEXT NOT NULL, description TEXT, body TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  audience TEXT NOT NULL DEFAULT 'public' CHECK (audience IN ('public','internal')), kind TEXT NOT NULL DEFAULT 'article' CHECK (kind IN ('article','snippet')),
  ai_enabled INTEGER NOT NULL DEFAULT 1, author_id INTEGER, views INTEGER NOT NULL DEFAULT 0, helpful INTEGER NOT NULL DEFAULT 0, unhelpful INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX articles_by_tenant ON articles(tenant_id, status, audience);

-- Saídas, integrações, escalas
CREATE TABLE campaigns (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'chat' CHECK (type IN ('chat','email','banner','news')), status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','live','paused')),
  subject TEXT, body TEXT NOT NULL DEFAULT '', audience TEXT NOT NULL DEFAULT 'all', created_by INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE campaign_deliveries (
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE, contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  sent_at TEXT NOT NULL, opened_at TEXT, replied_at TEXT, dismissed_at TEXT, PRIMARY KEY (campaign_id, contact_id)
);
CREATE TABLE integrations (
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, key TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0,
  config TEXT NOT NULL DEFAULT '{}', PRIMARY KEY (tenant_id, key)
);
CREATE TABLE webhooks (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, url TEXT NOT NULL, topics TEXT NOT NULL DEFAULT '[]',
  secret TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, last_status INTEGER, last_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE api_tokens (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, name TEXT NOT NULL, prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE, created_by INTEGER, last_used_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE shifts (
  id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  activity TEXT NOT NULL DEFAULT 'chat', starts_at TEXT NOT NULL, ends_at TEXT NOT NULL
);
CREATE INDEX shifts_by_tenant ON shifts(tenant_id, starts_at);
