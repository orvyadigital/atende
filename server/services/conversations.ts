import { all, get, insert, json, now, run, tx, update, type Row } from '../db.ts'
import { bad, notFound } from '../lib/http.ts'
import { publish } from '../lib/realtime.ts'
import { dispatch } from './webhooks.ts'
import { features } from '../lib/auth.ts'

export type Actor = { type: 'user' | 'contact' | 'bot' | 'system'; id?: number | null }
export type Trigger = 'first_message' | 'contact_message' | 'agent_reply' | 'state_changed' | 'assigned' | 'note_added' | 'rated'
export const SYSTEM: Actor = { type: 'system' }
export const BOT: Actor = { type: 'bot' }

// O motor de automação se registra aqui, o que evita import circular.
let onTrigger: (trigger: Trigger, conv: Row, data: Row) => void = () => {}
export const setTriggerHandler = (fn: typeof onTrigger) => { onTrigger = fn }
// Canais que enviam para fora se registram do mesmo jeito.
const senders = new Map<string, (conv: Row, partId: number) => void>()
export const setSender = (channel: string, fn: (conv: Row, partId: number) => void) => { senders.set(channel, fn) }
const fire = (t: Trigger, conv: Row, actor: Actor, data: Row = {}) => { if (actor.type === 'user' || actor.type === 'contact') onTrigger(t, conv, data) }

const addMinutes = (m: number, from = Date.now()) => new Date(from + m * 60_000).toISOString()

export function getConversation(tenantId: number, id: number): Row {
  const c = get('SELECT * FROM conversations WHERE id=? AND tenant_id=?', id, tenantId)
  if (!c) throw notFound('Conversa não encontrada')
  return c
}
export function touch(conv: Row, kind = 'conversation') {
  publish(`t:${conv.tenant_id}`, { type: kind, id: conv.id })
  publish(`c:${conv.contact_id}`, { type: kind, id: conv.id })
}
export function addEvent(conv: Row, actor: Actor, event: string, data: Row = {}) {
  insert('parts', { tenant_id: conv.tenant_id, conversation_id: conv.id, type: 'event', author_type: actor.type, author_id: actor.id ?? null, event, data, created_at: now() })
}

export function createConversation(tenantId: number, o: { contactId: number; channel?: string; subject?: string | null; createdBy?: number | null; createdAt?: string }): Row {
  return tx(() => {
    if (!get('SELECT id FROM contacts WHERE id=? AND tenant_id=?', o.contactId, tenantId)) throw notFound('Contato não encontrado')
    const number = (get('SELECT max(number) n FROM conversations WHERE tenant_id=?', tenantId)?.n ?? 1000) + 1
    const t = o.createdAt ?? now()
    const id = insert('conversations', { tenant_id: tenantId, number, contact_id: o.contactId, channel: o.channel ?? 'chat', subject: o.subject ?? null, created_by: o.createdBy ?? null, created_at: t, updated_at: t })
    dispatch(tenantId, 'conversation.created', { id, number, contact_id: o.contactId, channel: o.channel ?? 'chat' })
    return getConversation(tenantId, id)
  })
}

export type NewPart = { type: 'comment' | 'note'; actor: Actor; body: string; attachments?: Row[]; data?: Row; mentions?: number[]; /** Não dispara automação nem IA. */ quiet?: boolean; /** Já foi enviada fora do Atende, como pelo celular. */ outside?: boolean }
export function addPart(tenantId: number, convId: number, p: NewPart): number {
  const { conv, partId, first } = tx(() => {
    const before = getConversation(tenantId, convId)
    if (!p.body.trim() && !p.attachments?.length) throw bad('Escreva uma mensagem')
    const t = now(); const patch: Row = { updated_at: t }
    const first = p.type === 'comment' && p.actor.type === 'contact' && !get("SELECT 1 FROM parts WHERE conversation_id=? AND type='comment' AND author_type='contact'", convId)
    const partId = insert('parts', { tenant_id: tenantId, conversation_id: convId, type: p.type, author_type: p.actor.type, author_id: p.actor.id ?? null, body: p.body, attachments: p.attachments ?? [], data: p.data ?? {}, created_at: t })
    for (const u of new Set(p.mentions ?? []))
      if (get('SELECT 1 FROM memberships WHERE tenant_id=? AND user_id=?', tenantId, u)) insert('mentions', { part_id: partId, conversation_id: convId, user_id: u })

    if (p.type === 'comment' && p.actor.type === 'contact') {
      patch.waiting_since = before.waiting_since ?? t
      if (before.state === 'closed' && !before.closed_at) patch.state = 'open'
      else if (before.state !== 'open') {
        patch.state = 'open'; patch.snoozed_until = null; patch.closed_at = null
        if (before.state === 'closed') { patch.reopened_count = before.reopened_count + 1; if (before.ai_status === 'resolved') patch.ai_status = 'active' }
        addEvent(before, p.actor, 'state', { from: before.state, to: 'open' })
      }
      if (before.sla_id && !before.sla_due_at) {
        const s = get('SELECT * FROM sla_policies WHERE id=?', before.sla_id)
        const m = before.first_reply_at ? s?.next_reply_minutes : s?.first_reply_minutes
        if (m) patch.sla_due_at = addMinutes(m)
      }
    }
    if (p.type === 'comment' && p.actor.type === 'user') {
      patch.waiting_since = null; patch.first_reply_at = before.first_reply_at ?? t; patch.sla_due_at = null
      if (before.ai_status === 'active') patch.ai_status = 'escalated'
      const settings = json(get('SELECT settings FROM tenants WHERE id=?', tenantId)?.settings, {} as Row)
      if (p.actor.id && !before.assignee_id && settings.auto_assign_on_reply !== false && get('SELECT 1 FROM memberships WHERE tenant_id=? AND user_id=?', tenantId, p.actor.id)) { patch.assignee_id = p.actor.id; addEvent(before, p.actor, 'assigned', { to: p.actor.id }) }
    }
    // Com a resposta da IA, o cliente deixa de esperar e o relógio do SLA para.
    if (p.type === 'comment' && p.actor.type === 'bot' && p.data?.ai) { patch.waiting_since = null; patch.sla_due_at = null }
    update('conversations', { id: convId }, patch)
    if (p.actor.type === 'user' && p.actor.id) markRead(convId, p.actor.id)
    if (!p.outside && p.type === 'comment' && (p.actor.type === 'user' || p.actor.type === 'bot')) senders.get(before.channel)?.(before, partId)
    return { conv: getConversation(tenantId, convId), partId, first }
  })
  touch(conv, 'message')
  if (p.type === 'comment') dispatch(tenantId, 'message.created', { conversation_id: convId, part_id: partId, author_type: p.actor.type, body: p.body })
  if (p.quiet) return partId
  if (p.type === 'note') fire('note_added', conv, p.actor, { body: p.body })
  else if (p.actor.type === 'contact') fire(first ? 'first_message' : 'contact_message', conv, p.actor, { body: p.body })
  else fire('agent_reply', conv, p.actor, { body: p.body })
  return partId
}

export const markRead = (convId: number, userId: number) =>
  run('INSERT INTO conversation_reads VALUES (?,?,?) ON CONFLICT DO UPDATE SET read_at=excluded.read_at', convId, userId, now())

function change(tenantId: number, id: number, patch: Row, actor: Actor, event: string, data: Row): Row {
  const c = getConversation(tenantId, id)
  tx(() => { update('conversations', { id }, { ...patch, updated_at: now() }); addEvent(c, actor, event, data) })
  const next = getConversation(tenantId, id)
  touch(next)
  return next
}

export function setState(tenantId: number, id: number, state: 'open' | 'snoozed' | 'closed', actor: Actor, until?: string | null) {
  const c = getConversation(tenantId, id)
  if (state === 'snoozed') {
    const t = Date.parse(until ?? '')
    if (!Number.isFinite(t) || t <= Date.now()) throw bad('Escolha uma data futura para adiar')
    until = new Date(t).toISOString()
  } else if (c.state === state) return c
  const patch: Row = { state, snoozed_until: state === 'snoozed' ? until : null }
  if (state === 'closed') Object.assign(patch, { closed_at: now(), waiting_since: null, sla_due_at: null, ...(c.is_ticket ? { ticket_state: 'resolved' } : {}) })
  if (state === 'open') { patch.closed_at = null; if (c.state === 'closed') patch.reopened_count = c.reopened_count + 1 }
  const next = change(tenantId, id, patch, actor, 'state', { from: c.state, to: state, until: until ?? null })
  if (state === 'closed') dispatch(tenantId, 'conversation.closed', { id, number: c.number })
  if (state === 'open' && c.state === 'closed') dispatch(tenantId, 'conversation.reopened', { id, number: c.number })
  fire('state_changed', next, actor, { from: c.state, to: state })
  return next
}

export function assign(tenantId: number, id: number, to: { userId?: number | null; teamId?: number | null }, actor: Actor) {
  const c = getConversation(tenantId, id); const patch: Row = {}; const data: Row = {}
  if (to.teamId !== undefined) {
    if (to.teamId && !get('SELECT 1 FROM teams WHERE id=? AND tenant_id=?', to.teamId, tenantId)) throw notFound('Equipe não encontrada')
    patch.team_id = to.teamId; data.team = to.teamId
    if (to.teamId && to.userId === undefined) { const u = nextInTeam(tenantId, to.teamId); if (u) to.userId = u }
  }
  if (to.userId !== undefined) {
    if (to.userId && !get('SELECT 1 FROM memberships WHERE user_id=? AND tenant_id=?', to.userId, tenantId)) throw notFound('Membro não encontrado')
    patch.assignee_id = to.userId; data.to = to.userId; data.from = c.assignee_id
  }
  const next = change(tenantId, id, patch, actor, 'assigned', data)
  fire('assigned', next, actor, data)
  return next
}

/** Rodízio segue a ordem dos membros; balanceado escolhe quem tem menos conversas abertas. Ausentes ficam de fora. */
function nextInTeam(tenantId: number, teamId: number): number | null {
  const team = get('SELECT * FROM teams WHERE id=?', teamId)!
  if (team.assignment === 'manual') return null
  const m = all(`SELECT tm.user_id id, (SELECT count(*) FROM conversations c WHERE c.tenant_id=ms.tenant_id AND c.assignee_id=tm.user_id AND c.state='open') load
    FROM team_members tm JOIN memberships ms ON ms.user_id=tm.user_id AND ms.tenant_id=? WHERE tm.team_id=? AND ms.away=0 ORDER BY tm.user_id`, tenantId, teamId)
  if (!m.length) return null
  const chosen = team.assignment === 'balanced' ? [...m].sort((a, b) => a.load - b.load || a.id - b.id)[0] : m.find((x) => x.id > (team.last_assigned_id ?? 0)) ?? m[0]
  run('UPDATE teams SET last_assigned_id=? WHERE id=?', chosen.id, teamId)
  return chosen.id
}

/** 0 nenhuma, 1 baixa, 2 média, 3 alta, 4 urgente. Automações e macros, que só dizem "prioridade", usam alta. */
export const setPriority = (tenantId: number, id: number, level: number | boolean, actor: Actor) => { const n = level === true ? 3 : Number(level); return change(tenantId, id, { priority: n }, actor, 'priority', { on: n > 0, level: n }) }
export function setTag(tenantId: number, id: number, tagId: number, on: boolean, actor: Actor) {
  const tag = get('SELECT * FROM tags WHERE id=? AND tenant_id=?', tagId, tenantId)
  if (!tag) throw notFound('Tag não encontrada')
  getConversation(tenantId, id)
  const r = on ? run('INSERT OR IGNORE INTO conversation_tags VALUES (?,?)', id, tagId) : run('DELETE FROM conversation_tags WHERE conversation_id=? AND tag_id=?', id, tagId)
  if (r.changes) change(tenantId, id, {}, actor, 'tag', { name: tag.name, on })
}
export function setTicket(tenantId: number, id: number, o: { typeId?: number | null; state?: string }, actor: Actor) {
  const c = getConversation(tenantId, id); const patch: Row = { is_ticket: 1 }
  if (o.typeId) {
    if (!get('SELECT 1 FROM ticket_types WHERE id=? AND tenant_id=?', o.typeId, tenantId)) throw notFound('Tipo de ticket não encontrado')
    patch.ticket_type_id = o.typeId
  }
  patch.ticket_state = o.state ?? c.ticket_state ?? 'submitted'
  return change(tenantId, id, patch, actor, 'ticket', { state: patch.ticket_state, created: !c.is_ticket })
}
export function setSla(tenantId: number, id: number, slaId: number | null, actor: Actor) {
  const c = getConversation(tenantId, id)
  if (!slaId) return change(tenantId, id, { sla_id: null, sla_due_at: null, sla_breached: 0 }, actor, 'sla', { name: null })
  const t = get('SELECT * FROM tenants WHERE id=?', tenantId)!
  if (!features(t).sla) throw bad('SLAs não estão disponíveis no plano atual')
  const s = get('SELECT * FROM sla_policies WHERE id=? AND tenant_id=?', slaId, tenantId)
  if (!s) throw notFound('SLA não encontrado')
  const m = c.first_reply_at ? s.next_reply_minutes : s.first_reply_minutes
  const due = c.waiting_since && m ? addMinutes(m, Date.parse(c.waiting_since)) : null
  return change(tenantId, id, { sla_id: slaId, sla_due_at: due, sla_breached: 0 }, actor, 'sla', { name: s.name })
}
export function rate(tenantId: number, id: number, rating: number, comment: string | null, contactId: number) {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw bad('Avaliação inválida')
  const next = change(tenantId, id, { rating, rating_comment: comment }, { type: 'contact', id: contactId }, 'rating', { rating, comment })
  fire('rated', next, { type: 'contact', id: contactId }, { rating })
}
export function setAi(tenantId: number, id: number, status: string) {
  update('conversations', { id, tenant_id: tenantId }, { ai_status: status }); touch(getConversation(tenantId, id))
}
export function merge(tenantId: number, id: number, intoId: number, actor: Actor) {
  if (id === intoId) throw bad('Escolha outra conversa')
  const a = getConversation(tenantId, id); const b = getConversation(tenantId, intoId)
  if (a.contact_id !== b.contact_id) throw bad('Só é possível mesclar conversas do mesmo contato')
  if (b.merged_into) throw bad('A conversa de destino já foi mesclada')
  tx(() => {
    run('UPDATE parts SET conversation_id=? WHERE conversation_id=?', intoId, id)
    run('UPDATE mentions SET conversation_id=? WHERE conversation_id=?', intoId, id)
    update('conversations', { id }, { state: 'closed', merged_into: intoId, closed_at: now(), waiting_since: null, sla_due_at: null })
    addEvent(b, actor, 'merged', { number: a.number })
    update('conversations', { id: intoId }, { updated_at: now(), state: 'open', snoozed_until: null })
  })
  touch(getConversation(tenantId, id)); touch(getConversation(tenantId, intoId))
}
