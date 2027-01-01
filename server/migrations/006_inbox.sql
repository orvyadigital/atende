-- Prioridade em níveis: 0 nenhuma, 1 baixa, 2 média, 3 alta, 4 urgente. O que era só "prioridade" vira alta.
UPDATE conversations SET priority=3 WHERE priority=1;
-- Ações em uma mensagem específica.
ALTER TABLE parts ADD COLUMN pinned_at TEXT;
CREATE INDEX parts_pinned ON parts(conversation_id) WHERE pinned_at IS NOT NULL;
CREATE TABLE part_tags (
  part_id INTEGER NOT NULL REFERENCES parts(id) ON DELETE CASCADE, tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (part_id, tag_id)
);
