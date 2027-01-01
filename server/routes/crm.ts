import type { FastifyInstance } from 'fastify'
import { all, get, insert, json, now, run, tx, update, type Row } from '../db.ts'
import { admin, agent } from '../lib/auth.ts'
import { bad, body, email, id, notFound, oneOf, optId, optStr, params, pick, query, str } from '../lib/http.ts'
import { dispatch } from '../services/webhooks.ts'

const SELECT = `SELECT c.*, co.name company_name, u.name owner_name, (SELECT count(*) FROM conversations x WHERE x.contact_id=c.id) conversations
  FROM contacts c LEFT JOIN companies co ON co.id=c.company_id LEFT JOIN users u ON u.id=c.owner_id`
const daysAgo = (d: number) => new Date(Date.now() - d * 864e5).toISOString()

export function contactInput(tenantId: number, b: Row, creating: boolean): Row {
  const p = pick(b, ['name', 'phone', 'city', 'country', 'external_id'])
  for (const k of Object.keys(p)) p[k] = optStr(p[k], k, 200)
  if (b.email !== undefined) p.email = b.email ? email(b.email) : null
  if (b.type !== undefined) p.type = oneOf(b.type, ['user', 'lead'] as const, 'Tipo')
  if (b.company_id !== undefined) {
    p.company_id = optId(b.company_id)
    if (p.company_id && !get('SELECT 1 FROM companies WHERE id=? AND tenant_id=?', p.company_id, tenantId)) throw notFound('Empresa não encontrada')
  }
  if (b.owner_id !== undefined) {
    p.owner_id = optId(b.owner_id)
    if (p.owner_id && !get('SELECT 1 FROM memberships WHERE user_id=? AND tenant_id=?', p.owner_id, tenantId)) throw notFound('Membro não encontrado')
  }
  if (b.custom && typeof b.custom === 'object') p.custom = b.custom
  if (b.blocked !== undefined) p.blocked = b.blocked ? 1 : 0
  if (creating && !p.name && !p.email) throw bad('Informe nome ou e-mail')
  return p
}
export function createContact(tenantId: number, b: Row): number {
  const p = contactInput(tenantId, b, true)
  if (p.email && get('SELECT 1 FROM contacts WHERE tenant_id=? AND email=?', tenantId, p.email)) throw bad('Já existe um contato com este e-mail')
  const cid = insert('contacts', { tenant_id: tenantId, type: 'lead', ...p, created_at: now(), last_seen_at: null })
  dispatch(tenantId, 'contact.created', { id: cid, name: p.name, email: p.email })
  return cid
}

export default async function (app: FastifyInstance) {
  app.get('/api/contacts', async (req) => {
    const c = agent(req); const q = query(req); let sql = 'c.tenant_id=?'; const args: any[] = [c.tenantId]
    const add = (s: string, ...a: any[]) => { sql += ` AND ${s}`; args.push(...a) }
    if (q.segment === 'users') add("c.type='user'")
    if (q.segment === 'leads') add("c.type='lead'")
    if (q.segment === 'active') add('c.last_seen_at>=?', daysAgo(30))
    if (q.segment === 'new') add('c.created_at>=?', daysAgo(7))
    if (q.segment === 'inactive') add('(c.last_seen_at IS NULL OR c.last_seen_at<?)', daysAgo(30))
    if (q.company) add('c.company_id=?', id(q.company))
    if (q.tag) add('c.id IN (SELECT contact_id FROM contact_tags WHERE tag_id=?)', id(q.tag))
    if (q.q) { const l = `%${q.q.slice(0, 100)}%`; add('(c.name LIKE ? OR c.email LIKE ? OR c.phone LIKE ? OR co.name LIKE ?)', l, l, l, l) }
    const sort = { name: 'c.name', last_seen: 'c.last_seen_at', created: 'c.created_at', sessions: 'c.sessions' }[q.sort ?? ''] ?? 'c.last_seen_at'
    const total = get(`SELECT count(*) n FROM contacts c LEFT JOIN companies co ON co.id=c.company_id WHERE ${sql}`, ...args)!.n
    const items = all(`${SELECT} WHERE ${sql} ORDER BY ${sort} ${q.dir === 'asc' ? 'ASC' : 'DESC'} NULLS LAST LIMIT 50 OFFSET ?`, ...args, Math.max(0, Number(q.offset) || 0))
    const count = (w: string, ...a: any[]) => get(`SELECT count(*) n FROM contacts WHERE tenant_id=? ${w}`, c.tenantId, ...a)!.n
    return { total, items, segments: { all: count(''), users: count("AND type='user'"), leads: count("AND type='lead'"), active: count('AND last_seen_at>=?', daysAgo(30)), new: count('AND created_at>=?', daysAgo(7)), inactive: count('AND (last_seen_at IS NULL OR last_seen_at<?)', daysAgo(30)) } }
  })
  app.get('/api/contacts/:id', async (req) => {
    const c = agent(req); const r = get(`${SELECT} WHERE c.id=? AND c.tenant_id=?`, id(params(req).id), c.tenantId)
    if (!r) throw notFound('Contato não encontrado')
    return {
      ...r, custom: json(r.custom, {}),
      tags: all('SELECT t.id,t.name,t.color FROM contact_tags x JOIN tags t ON t.id=x.tag_id WHERE x.contact_id=?', r.id),
      notes: all('SELECT n.*,u.name author FROM contact_notes n LEFT JOIN users u ON u.id=n.user_id WHERE n.contact_id=? ORDER BY n.id DESC', r.id),
      history: all(`SELECT c.id,c.number,c.subject,c.channel,c.state,c.updated_at,(SELECT body FROM parts WHERE conversation_id=c.id AND type='comment' ORDER BY id DESC LIMIT 1) preview FROM conversations c WHERE c.contact_id=? AND c.merged_into IS NULL ORDER BY c.updated_at DESC`, r.id),
      campaigns: all('SELECT k.name,k.type,d.* FROM campaign_deliveries d JOIN campaigns k ON k.id=d.campaign_id WHERE d.contact_id=? ORDER BY d.sent_at DESC LIMIT 10', r.id),
    }
  })
  app.post('/api/contacts', async (req) => ({ id: createContact(agent(req).tenantId, body(req)) }))
  app.patch('/api/contacts/:id', async (req) => {
    const c = agent(req); const cid = id(params(req).id); const p = contactInput(c.tenantId, body(req), false)
    if (p.email && get('SELECT 1 FROM contacts WHERE tenant_id=? AND email=? AND id<>?', c.tenantId, p.email, cid)) throw bad('Já existe um contato com este e-mail')
    if (Object.keys(p).length && !update('contacts', { id: cid, tenant_id: c.tenantId }, p)) throw notFound('Contato não encontrado')
    return { ok: true }
  })
  app.delete('/api/contacts/:id', async (req) => {
    const c = admin(req)
    if (!run('DELETE FROM contacts WHERE id=? AND tenant_id=?', id(params(req).id), c.tenantId).changes) throw notFound('Contato não encontrado')
    return { ok: true }
  })
  app.post('/api/contacts/:id/notes', async (req) => {
    const c = agent(req); const cid = id(params(req).id)
    if (!get('SELECT 1 FROM contacts WHERE id=? AND tenant_id=?', cid, c.tenantId)) throw notFound()
    return { id: insert('contact_notes', { tenant_id: c.tenantId, contact_id: cid, user_id: c.userId, body: str(body(req).body, 'nota', 5000), created_at: now() }) }
  })
  app.post('/api/contacts/tag', async (req) => {
    const c = agent(req); const b = body(req); const tag = id(b.tag_id); const ids = (Array.isArray(b.ids) ? b.ids : []).slice(0, 500).map(id)
    if (!get('SELECT 1 FROM tags WHERE id=? AND tenant_id=?', tag, c.tenantId)) throw notFound('Tag não encontrada')
    tx(() => { for (const i of ids) if (get('SELECT 1 FROM contacts WHERE id=? AND tenant_id=?', i, c.tenantId)) run(b.on === false ? 'DELETE FROM contact_tags WHERE contact_id=? AND tag_id=?' : 'INSERT OR IGNORE INTO contact_tags VALUES (?,?)', i, tag) })
    return { ok: true }
  })
  app.post('/api/contacts/import', async (req) => {
    const c = admin(req); const rows = body(req).rows
    if (!Array.isArray(rows) || rows.length > 5000) throw bad('Envie até 5.000 linhas')
    let created = 0; const errors: string[] = []
    tx(() => rows.forEach((r: Row, i: number) => { try { createContact(c.tenantId, pick(r, ['name', 'email', 'phone', 'city', 'country', 'type'])); created++ } catch (e) { if (errors.length < 20) errors.push(`Linha ${i + 1}: ${(e as Error).message}`) } }))
    return { created, errors }
  })

  app.get('/api/companies', async (req) => {
    const c = agent(req); const l = `%${query(req).q ?? ''}%`
    return all(`SELECT co.*, (SELECT count(*) FROM contacts WHERE company_id=co.id) people, (SELECT count(*) FROM conversations x JOIN contacts k ON k.id=x.contact_id WHERE k.company_id=co.id AND x.state='open') open_conversations,
      (SELECT max(last_seen_at) FROM contacts WHERE company_id=co.id) last_seen_at FROM companies co WHERE co.tenant_id=? AND co.name LIKE ? ORDER BY co.name LIMIT 200`, c.tenantId, l)
  })
  const companyInput = (b: Row) => {
    const p = pick(b, ['domain', 'plan', 'industry']); for (const k of Object.keys(p)) p[k] = optStr(p[k], k, 120)
    for (const k of ['size', 'monthly_spend']) if (b[k] !== undefined) p[k] = b[k] === '' || b[k] === null ? null : Math.max(0, Math.round(Number(b[k]) || 0))
    if (b.name !== undefined) p.name = str(b.name, 'nome', 120)
    return p
  }
  app.post('/api/companies', async (req) => { const c = agent(req); const b = body(req); return { id: insert('companies', { tenant_id: c.tenantId, ...companyInput({ ...b, name: b.name ?? '' }), created_at: now() }) } })
  app.patch('/api/companies/:id', async (req) => { const c = agent(req); if (!update('companies', { id: id(params(req).id), tenant_id: c.tenantId }, companyInput(body(req)))) throw notFound(); return { ok: true } })
  app.delete('/api/companies/:id', async (req) => { const c = admin(req); if (!run('DELETE FROM companies WHERE id=? AND tenant_id=?', id(params(req).id), c.tenantId).changes) throw notFound(); return { ok: true } })
}
