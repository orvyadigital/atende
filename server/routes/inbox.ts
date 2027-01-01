import type { FastifyInstance, FastifyRequest } from 'fastify'
import { all, get, insert, json, now, run, tx, update, type Row } from '../db.ts'
import { admin, agent, type TenantCtx } from '../lib/auth.ts'
import { bad, body, id, notFound, oneOf, optId, optStr, params, query, rateLimit, str } from '../lib/http.ts'
import { onlineUsers, publish, subscribe } from '../lib/realtime.ts'
import * as conv from '../services/conversations.ts'
import { render } from '../services/automation.ts'
import { answer } from '../services/knowledge.ts'
import { emailOf, resendPart } from '../services/email.ts'
import { assertLevel, pin, removePart, tagPart, tagsOf } from '../services/parts.ts'
import * as wa from '../services/whatsapp.ts'
import { copilot, generative, REWRITE, rewrite, summarize } from '../services/llm.ts'
import { cleanAttachments } from './uploads.ts'

const CHANNELS = ['chat', 'email', 'whatsapp', 'instagram', 'phone', 'api'] as const
const STATES = ['open', 'snoozed', 'closed'] as const
const safeList = (v: any) => (Array.isArray(v) ? v : v ? [v] : [])

/** Traduz o nome da caixa em SQL. Todo filtro parte do tenant da sessão. */
function scope(c: TenantCtx, view: string): { sql: string; args: any[]; fixedState?: boolean } {
  const base = "c.tenant_id=? AND c.merged_into IS NULL AND NOT (c.state='closed' AND c.closed_at IS NULL)"; const args: any[] = [c.tenantId]
  const [kind, ref] = view.split(':')
  const notSpam = ' AND c.spam=0'
  switch (kind) {
    case 'mine': return { sql: base + notSpam + ' AND c.assignee_id=?', args: [...args, c.userId] }
    case 'mentions': return { sql: base + notSpam + ' AND c.id IN (SELECT conversation_id FROM mentions WHERE user_id=?)', args: [...args, c.userId] }
    case 'created': return { sql: base + notSpam + ' AND c.created_by=?', args: [...args, c.userId] }
    case 'all': return { sql: base + notSpam, args }
    case 'unassigned': return { sql: base + notSpam + ' AND c.assignee_id IS NULL', args }
    case 'spam': return { sql: base + ' AND c.spam=1', args }
    case 'tickets': return { sql: base + notSpam + ' AND c.is_ticket=1', args }
    case 'ai-all': return { sql: base + notSpam + " AND c.ai_status<>'none'", args }
    case 'ai-resolved': return { sql: base + notSpam + " AND c.ai_status='resolved'", args, fixedState: true }
    case 'ai-escalated': return { sql: base + notSpam + " AND c.ai_status='escalated'", args }
    case 'ai-active': return { sql: base + notSpam + " AND c.ai_status='active'", args }
    case 'channel': return { sql: base + notSpam + ' AND c.channel=?', args: [...args, oneOf(ref, CHANNELS, 'Canal')] }
    case 'team': return { sql: base + notSpam + ' AND c.team_id=?', args: [...args, id(ref)] }
    case 'contact': return { sql: base + ' AND c.contact_id=?', args: [...args, id(ref)], fixedState: true }
    case 'view': {
      const v = get('SELECT * FROM views WHERE id=? AND tenant_id=?', id(ref), c.tenantId)
      if (!v) throw notFound('Visão não encontrada')
      const f = json(v.filters, {} as Row); let sql = base + notSpam
      const inList = (col: string, vals: any[]) => { if (vals.length) { sql += ` AND ${col} IN (${vals.map(() => '?').join(',')})`; args.push(...vals) } }
      inList('c.channel', safeList(f.channel)); inList('c.team_id', safeList(f.team_id)); inList('c.assignee_id', safeList(f.assignee_id))
      if (f.priority) sql += ' AND c.priority>=3'
      if (f.sla_breached) sql += ' AND c.sla_breached=1'
      if (safeList(f.tag_id).length) { sql += ` AND c.id IN (SELECT conversation_id FROM conversation_tags WHERE tag_id IN (${safeList(f.tag_id).map(() => '?').join(',')}))`; args.push(...safeList(f.tag_id)) }
      return { sql, args }
    }
  }
  throw notFound('Caixa não encontrada')
}

const LIST = `SELECT c.id,c.number,c.subject,c.channel,c.state,c.priority,c.assignee_id,c.team_id,c.snoozed_until,c.waiting_since,c.ai_status,c.is_ticket,c.ticket_state,
  c.sla_due_at,c.sla_breached,c.rating,c.created_at,c.updated_at,c.contact_id, ct.name contact_name, ct.email contact_email, co.name company_name, u.name assignee_name, tm.name team_name,
  p.body last_body, p.type last_type, p.author_type last_author, p.attachments last_attachments, coalesce(p.created_at,c.created_at) last_at,
  (r.read_at IS NULL OR r.read_at < p.created_at) AND p.author_type='contact' unread
  FROM conversations c JOIN contacts ct ON ct.id=c.contact_id LEFT JOIN companies co ON co.id=ct.company_id LEFT JOIN users u ON u.id=c.assignee_id LEFT JOIN teams tm ON tm.id=c.team_id
  LEFT JOIN parts p ON p.id=(SELECT id FROM parts WHERE conversation_id=c.id AND type<>'event' ORDER BY id DESC LIMIT 1)
  LEFT JOIN conversation_reads r ON r.conversation_id=c.id AND r.user_id=?`

export function detail(c: TenantCtx, convId: number): Row {
  const row = conv.getConversation(c.tenantId, convId)
  const tagged = tagsOf(convId)
  const sent = row.channel === 'whatsapp' ? wa.deliveries(convId) : null
  const contact = get('SELECT ct.*, co.name company_name, co.plan company_plan FROM contacts ct LEFT JOIN companies co ON co.id=ct.company_id WHERE ct.id=?', row.contact_id)!
  return {
    ...row, attributes: json(row.attributes, {}), mail: row.channel === 'email' ? emailOf(c.tenant) : null, whatsapp: row.channel === 'whatsapp' ? wa.channelOf(row) : null,
    contact: { ...contact, custom: json(contact.custom, {}), tags: all('SELECT t.id,t.name,t.color FROM contact_tags x JOIN tags t ON t.id=x.tag_id WHERE x.contact_id=?', contact.id) },
    tags: all('SELECT t.id,t.name,t.color FROM conversation_tags x JOIN tags t ON t.id=x.tag_id WHERE x.conversation_id=? ORDER BY t.name', convId),
    followers: all('SELECT u.id,u.name FROM followers f JOIN users u ON u.id=f.user_id WHERE f.conversation_id=?', convId),
    sla: row.sla_id ? get('SELECT id,name FROM sla_policies WHERE id=?', row.sla_id) : null,
    ticket_type: row.ticket_type_id ? get('SELECT id,name,emoji FROM ticket_types WHERE id=?', row.ticket_type_id) : null,
    recent: all('SELECT id,number,subject,state,updated_at,(SELECT body FROM parts WHERE conversation_id=c.id AND type=\'comment\' ORDER BY id LIMIT 1) preview FROM conversations c WHERE contact_id=? AND id<>? AND merged_into IS NULL ORDER BY updated_at DESC LIMIT 5', row.contact_id, convId),
    parts: all(`SELECT p.*, CASE p.author_type WHEN 'user' THEN (SELECT name FROM users WHERE id=p.author_id) WHEN 'contact' THEN (SELECT coalesce(name,email,'Visitante') FROM contacts WHERE id=p.author_id) END author_name, e.status delivery_status, e.reason delivery_reason FROM parts p LEFT JOIN emails e ON e.part_id=p.id AND e.direction='out' WHERE p.conversation_id=? ORDER BY p.created_at,p.id`, convId)
      .map((p) => ({ ...p, ...(tagged.has(p.id) ? { tags: tagged.get(p.id) } : {}), ...(sent?.has(p.id) ? { delivery_status: sent.get(p.id)!.status, delivery_reason: sent.get(p.id)!.reason } : {}), data: json(p.data, {}), attachments: json(p.attachments, []) })),
  }
}

export default async function (app: FastifyInstance) {
  app.get('/api/events', (req, reply) => {
    const c = agent(req)
    const announce = () => publish(`t:${c.tenantId}`, { type: 'presence' })
    subscribe(`t:${c.tenantId}`, req, reply, c.userId, {}, announce)
    announce()
  })

  /** Dados que a interface inteira usa: membros, equipes, tags, macros etc. */
  app.get('/api/bootstrap', async (req) => {
    const c = agent(req); const t = c.tenantId; const online = onlineUsers(t)
    return {
      members: all('SELECT u.id,u.name,u.email,m.role,m.title,m.away FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.tenant_id=? ORDER BY u.name', t).map((m) => ({ ...m, online: online.includes(m.id) })),
      teams: all('SELECT * FROM teams WHERE tenant_id=? ORDER BY name', t).map((x) => ({ ...x, members: all('SELECT user_id FROM team_members WHERE team_id=?', x.id).map((m) => m.user_id) })),
      tags: all('SELECT id,name,color FROM tags WHERE tenant_id=? AND archived=0 ORDER BY name', t),
      macros: all('SELECT * FROM macros WHERE tenant_id=? ORDER BY uses DESC,name', t).map((m) => ({ ...m, actions: json(m.actions, []) })),
      channels: all('SELECT DISTINCT channel FROM conversations WHERE tenant_id=?', t).map((x) => x.channel),
      slas: all('SELECT * FROM sla_policies WHERE tenant_id=? ORDER BY name', t),
      ticket_types: all('SELECT * FROM ticket_types WHERE tenant_id=? ORDER BY name', t),
      whatsapp: wa.numbersOf(t).map(wa.shape).map(({ id, name, phone, mode, state }) => ({ id, name, phone, mode, state })),
      views: all('SELECT * FROM views WHERE tenant_id=? ORDER BY name', t).map((v) => ({ ...v, filters: json(v.filters, {}) })),
    }
  })

  app.get('/api/inbox/counts', async (req) => {
    const c = agent(req)
    const names = ['mine', 'mentions', 'created', 'all', 'unassigned', 'spam', 'tickets', 'ai-all', 'ai-escalated', 'ai-active', ...CHANNELS.map((k) => `channel:${k}`),
      ...all('SELECT id FROM teams WHERE tenant_id=?', c.tenantId).map((t) => `team:${t.id}`), ...all('SELECT id FROM views WHERE tenant_id=?', c.tenantId).map((v) => `view:${v.id}`)]
    return Object.fromEntries(names.map((v) => { const s = scope(c, v); return [v, get(`SELECT count(*) n FROM conversations c WHERE ${s.sql} AND c.state='open'`, ...s.args)!.n] }))
  })

  app.get('/api/conversations', async (req) => {
    const c = agent(req); const q = query(req)
    const s = scope(c, q.view ?? 'all'); let { sql } = s; const args = [...s.args]
    if (q.state && q.state !== 'any' && !s.fixedState) { sql += ' AND c.state=?'; args.push(oneOf(q.state, STATES, 'Estado')) }
    if (q.q) {
      const like = `%${q.q.slice(0, 100)}%`
      sql += " AND (ct.name LIKE ? OR ct.email LIKE ? OR c.subject LIKE ? OR CAST(c.number AS TEXT)=? OR c.id IN (SELECT conversation_id FROM parts WHERE tenant_id=? AND type<>'event' AND body LIKE ?))"
      args.push(like, like, like, q.q.replace('#', ''), c.tenantId, like)
    }
    const order = { last: 'last_at', created: 'c.created_at', waiting: "coalesce(c.waiting_since,'9999')", priority: 'c.priority DESC, last_at', sla: "coalesce(c.sla_due_at,'9999')" }[q.sort ?? 'last'] ?? 'last_at'
    const dir = q.dir === 'asc' ? 'ASC' : 'DESC'
    const offset = Math.max(0, Number(q.offset) || 0)
    const rows = all(`${LIST} WHERE ${sql} ORDER BY ${order} ${dir}, c.id DESC LIMIT 51 OFFSET ?`, c.userId, ...args, offset)
    return { items: rows.slice(0, 50).map((r) => ({ ...r, last_body: (r.last_body ?? '').slice(0, 160), has_attachment: r.last_attachments ? r.last_attachments !== '[]' : false, last_attachments: undefined })), more: rows.length > 50 }
  })

  app.get('/api/conversations/:id', async (req) => {
    const c = agent(req); const d = detail(c, id(params(req).id))
    conv.markRead(d.id, c.userId)
    return d
  })

  app.post('/api/conversations', async (req) => {
    const c = agent(req); const b = body(req)
    const n = b.channel === 'whatsapp' && b.whatsapp_number_id ? wa.numberOf(c.tenantId, id(b.whatsapp_number_id)) : null
    const filled = n && b.template ? await wa.fillTemplate(n, b.template) : null
    const text = filled?.text ?? str(b.body, 'mensagem', 20_000)
    return tx(() => {
    const row = conv.createConversation(c.tenantId, { contactId: id(b.contact_id), channel: oneOf(b.channel ?? 'chat', CHANNELS, 'Canal'), subject: optStr(b.subject, 'assunto', 200), createdBy: c.userId })
    if (n) { wa.attach(c.tenantId, row.id, n.id); if (!filled) wa.assertCanWrite(conv.getConversation(c.tenantId, row.id)) }
    conv.addPart(c.tenantId, row.id, { type: 'comment', actor: { type: 'user', id: c.userId }, body: text, data: filled?.data })
    return { id: row.id }
    })
  })

  app.post('/api/conversations/:id/parts', async (req) => {
    const c = agent(req); const b = body(req); const convId = id(params(req).id)
    const row = conv.getConversation(c.tenantId, convId)
    if (row.merged_into) throw bad('Esta conversa foi mesclada')
    const actor = { type: 'user' as const, id: c.userId }
    const filled = b.type !== 'note' && b.template && row.whatsapp_number_id ? await wa.fillTemplate(wa.numberOf(c.tenantId, row.whatsapp_number_id), b.template) : null
    if (b.type !== 'note' && !filled) wa.assertCanWrite(row)
    const text = filled?.text ?? (typeof b.body === 'string' ? b.body.slice(0, 20_000) : '')
    const partId = conv.addPart(c.tenantId, convId, { type: b.type === 'note' ? 'note' : 'comment', actor, body: text, data: filled?.data, attachments: filled ? [] : cleanAttachments(c.tenantId, b.attachments), mentions: b.type === 'note' ? safeList(b.mentions).map(Number) : [] })
    if (b.then === 'close') conv.setState(c.tenantId, convId, 'closed', actor)
    if (b.then === 'snooze') conv.setState(c.tenantId, convId, 'snoozed', actor, b.until)
    return { id: partId }
  })

  app.post('/api/conversations/:id/parts/:part/resend', async (req) => { const c = agent(req); const row = conv.getConversation(c.tenantId, id(params(req).id)); if (row.channel === 'whatsapp') wa.resendPart(row, id(params(req).part)); else resendPart(c.tenantId, row.id, id(params(req).part)); return { ok: true } })

  const target = (req: FastifyRequest) => [agent(req), id(params(req).id), id(params(req).part)] as const
  app.post('/api/conversations/:id/parts/:part/pin', async (req) => { pin(...target(req), body(req).on !== false); return { ok: true } })
  app.post('/api/conversations/:id/parts/:part/tags', async (req) => { const b = body(req); tagPart(...target(req), id(b.tag_id), b.on !== false); return { ok: true } })
  app.delete('/api/conversations/:id/parts/:part', async (req) => { removePart(...target(req)); return { ok: true } })

  /** Todas as mudanças de estado passam por aqui, para uma ou várias conversas. */
  const act = (c: TenantCtx, convId: number, b: Row) => {
    const actor = { type: 'user' as const, id: c.userId }; const t = c.tenantId
    switch (b.action) {
      case 'close': return conv.setState(t, convId, 'closed', actor)
      case 'open': return conv.setState(t, convId, 'open', actor)
      case 'snooze': return conv.setState(t, convId, 'snoozed', actor, b.until)
      case 'assign': return conv.assign(t, convId, { ...('user_id' in b ? { userId: optId(b.user_id) } : {}), ...('team_id' in b ? { teamId: optId(b.team_id) } : {}) }, actor)
      case 'priority': return conv.setPriority(t, convId, b.level === undefined ? !!b.on : assertLevel(b.level), actor)
      case 'tag': return conv.setTag(t, convId, id(b.tag_id), b.on !== false, actor)
      case 'ticket': return conv.setTicket(t, convId, { typeId: optId(b.type_id), state: b.state ? oneOf(b.state, ['submitted', 'in_progress', 'waiting', 'resolved'] as const, 'Estado') : undefined }, actor)
      case 'sla': return conv.setSla(t, convId, optId(b.sla_id), actor)
      case 'merge': return conv.merge(t, convId, id(b.into_id), actor)
      case 'subject': conv.getConversation(t, convId); update('conversations', { id: convId, tenant_id: t }, { subject: optStr(b.subject, 'assunto', 200) }); return conv.touch(conv.getConversation(t, convId))
      case 'spam': conv.getConversation(t, convId); update('conversations', { id: convId, tenant_id: t }, { spam: b.on ? 1 : 0 }); return conv.touch(conv.getConversation(t, convId))
      case 'follow': {
        const r = conv.getConversation(t, convId)
        run(b.on ? 'INSERT OR IGNORE INTO followers VALUES (?,?)' : 'DELETE FROM followers WHERE conversation_id=? AND user_id=?', convId, c.userId)
        return conv.touch(r)
      }
      case 'unread': conv.getConversation(t, convId); run('DELETE FROM conversation_reads WHERE conversation_id=? AND user_id=?', convId, c.userId); return
    }
    throw bad('Ação desconhecida')
  }
  app.post('/api/conversations/:id/actions', async (req) => { const c = agent(req); act(c, id(params(req).id), body(req)); return { ok: true } })
  app.post('/api/conversations/bulk', async (req) => {
    const c = agent(req); const b = body(req); const ids = safeList(b.ids).slice(0, 100).map(id)
    if (b.action === 'merge') throw bad('Mescle uma conversa por vez')
    tx(() => ids.forEach((i) => act(c, i, b)))
    return { ok: true, count: ids.length }
  })
  app.post('/api/conversations/:id/typing', async (req) => {
    const c = agent(req); const r = conv.getConversation(c.tenantId, id(params(req).id))
    publish(`c:${r.contact_id}`, { type: 'typing', id: r.id, name: c.user.name.split(' ')[0] })
    return { ok: true }
  })

  app.post('/api/conversations/:id/macro', async (req) => {
    const c = agent(req); const convId = id(params(req).id); const row = conv.getConversation(c.tenantId, convId)
    const m = get('SELECT * FROM macros WHERE id=? AND tenant_id=?', id(body(req).macro_id), c.tenantId)
    if (!m) throw notFound('Macro não encontrada')
    for (const a of json<Row[]>(m.actions, [])) act(c, convId, a.action === 'snooze' ? { ...a, until: new Date(Date.now() + (a.minutes ?? 60) * 60_000).toISOString() } : a)
    run('UPDATE macros SET uses=uses+1 WHERE id=?', m.id)
    return { body: render(m.body, row) }
  })

  // Copiloto: responde ao agente e pode usar artigos internos.
  app.post('/api/copilot', async (req) => {
    const c = agent(req); const b = body(req); const convId = b.conversation_id ? conv.getConversation(c.tenantId, id(b.conversation_id)).id : null
    if (generative(c.tenant)) {
      rateLimit(`copilot:${c.userId}`, 30, 60_000)
      const question = b.summarize ? '' : str(b.question, 'pergunta', 2000)
      // Se o modelo falhar, a busca por palavras responde no lugar.
      try { return { ...(b.summarize ? await summarize(c.tenant, id(convId)) : await copilot(c.tenant, question, convId)), generative: true } } catch (e) { req.log.error(e) }
    }
    if (b.summarize) {
      const d = detail(c, id(b.conversation_id)); const msgs = (d.parts as Row[]).filter((p) => p.type === 'comment')
      const lastC = msgs.findLast((p) => p.author_type === 'contact'); const firstC = msgs.find((p) => p.author_type === 'contact'); const lastA = msgs.findLast((p) => p.author_type === 'user')
      const line = (p?: Row) => p ? p.body.replace(/\s+/g, ' ').slice(0, 180) : '—'
      return { text: [`**Pedido inicial:** ${line(firstC)}`, lastC && lastC !== firstC ? `**Última mensagem do cliente:** ${line(lastC)}` : '', `**Última resposta da equipe:** ${line(lastA)}`, `**Situação:** ${{ open: 'aberta', snoozed: 'adiada', closed: 'fechada' }[d.state as 'open']}, ${msgs.length} mensagens${d.tags.length ? `, tags: ${d.tags.map((t: Row) => t.name).join(', ')}` : ''}.`].filter(Boolean).join('\n\n'), sources: [] }
    }
    return answer(c.tenantId, str(b.question, 'pergunta', 1000), true) ?? { text: 'Não encontrei nada na base de conhecimento sobre isso. Tente outras palavras ou crie um artigo.', sources: [] }
  })

  app.post('/api/ai/rewrite', async (req) => {
    const c = agent(req); const b = body(req)
    if (!generative(c.tenant)) throw bad('A IA generativa não está disponível nesta conta agora')
    rateLimit(`rewrite:${c.userId}`, 30, 60_000)
    try { return { text: await rewrite(c.tenant, str(b.text, 'texto', 10_000), oneOf(b.mode, Object.keys(REWRITE) as (keyof typeof REWRITE)[], 'Modo')) } } catch (e) { if ((e as any).statusCode === 400) throw e; throw bad('A IA não conseguiu revisar agora. Seu texto continua igual.') }
  })

  app.post('/api/views', async (req) => {
    const c = agent(req); const b = body(req)
    return { id: insert('views', { tenant_id: c.tenantId, name: str(b.name, 'nome', 60), filters: b.filters ?? {}, created_by: c.userId, created_at: now() }) }
  })
  app.delete('/api/views/:id', async (req) => {
    const c = agent(req); const v = get('SELECT * FROM views WHERE id=? AND tenant_id=?', id(params(req).id), c.tenantId)
    if (!v) throw notFound()
    if (v.created_by !== c.userId) admin(req)
    run('DELETE FROM views WHERE id=?', v.id); return { ok: true }
  })
}
