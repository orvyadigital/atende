// Ações em uma mensagem da conversa: fixar, marcar e excluir.
import { unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { all, get, json, now, run, tx, update, type Row } from '../db.ts'
import type { TenantCtx } from '../lib/auth.ts'
import { bad, HttpError, notFound } from '../lib/http.ts'
import { UPLOAD_DIR } from '../routes/uploads.ts'
import { addEvent, getConversation, setTag, touch } from './conversations.ts'

function partOf(c: TenantCtx, convId: number, partId: number): { conv: Row; part: Row } {
  const conv = getConversation(c.tenantId, convId); const part = get("SELECT * FROM parts WHERE id=? AND conversation_id=? AND type<>'event'", partId, convId)
  if (!part || json(part.data, {} as Row).deleted) throw notFound('Mensagem não encontrada')
  return { conv, part }
}
export function pin(c: TenantCtx, convId: number, partId: number, on: boolean) {
  const { conv, part } = partOf(c, convId, partId)
  update('parts', { id: part.id }, { pinned_at: on ? now() : null }); touch(conv)
}
/** A tag da mensagem também vai para a conversa, que é onde os filtros procuram. Tirar da mensagem não tira da conversa. */
export function tagPart(c: TenantCtx, convId: number, partId: number, tagId: number, on: boolean) {
  const { conv, part } = partOf(c, convId, partId)
  tx(() => {
    if (!on) { run('DELETE FROM part_tags WHERE part_id=? AND tag_id=?', part.id, tagId); return }
    setTag(c.tenantId, convId, tagId, true, { type: 'user', id: c.userId }); run('INSERT OR IGNORE INTO part_tags VALUES (?,?)', part.id, tagId)
  })
  touch(conv)
}
/** Apaga o conteúdo e deixa a marca de que havia uma mensagem. O que já saiu por e-mail ou WhatsApp continua com o cliente. */
export function removePart(c: TenantCtx, convId: number, partId: number) {
  const { conv, part } = partOf(c, convId, partId); const own = part.author_type === 'user' && part.author_id === c.userId
  if (!own && c.role !== 'admin') throw new HttpError(403, 'Só administradores excluem mensagens de outras pessoas')
  tx(() => {
    // Ainda na fila: excluir cancela o envio.
    run("DELETE FROM emails WHERE part_id=? AND status='queued'", part.id); run("DELETE FROM whatsapp_messages WHERE part_id=? AND status='queued'", part.id)
    run('DELETE FROM part_tags WHERE part_id=?', part.id); run('DELETE FROM mentions WHERE part_id=?', part.id)
    update('parts', { id: part.id }, { body: '', attachments: [], pinned_at: null, data: { deleted: true } }); addEvent(conv, { type: 'user', id: c.userId }, 'part_deleted', { note: part.type === 'note' })
  })
  for (const f of json<Row[]>(part.attachments, [])) try { unlinkSync(join(UPLOAD_DIR, String(f.url).replace('/uploads/', ''))) } catch { /* já não existe */ }
  touch(conv, 'message')
}
export function tagsOf(convId: number): Map<number, Row[]> {
  const out = new Map<number, Row[]>()
  for (const t of all('SELECT x.part_id,t.id,t.name,t.color FROM part_tags x JOIN tags t ON t.id=x.tag_id JOIN parts p ON p.id=x.part_id WHERE p.conversation_id=? ORDER BY t.name', convId)) out.set(t.part_id, [...(out.get(t.part_id) ?? []), { id: t.id, name: t.name, color: t.color }])
  return out
}
export const assertLevel = (v: unknown): number => { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 4) throw bad('Prioridade inválida'); return n }
