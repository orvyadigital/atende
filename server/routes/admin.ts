import type { FastifyInstance } from 'fastify'
import { statSync } from 'node:fs'
import { all, get, insert, json, now, run, tx, update, type Row } from '../db.ts'
import { audit, FEATURES, features, hashPassword, killSessions, limits, seatsUsed, superAdmin, token } from '../lib/auth.ts'
import { bad, body, email, id, notFound, oneOf, optStr, params, pick, query, str } from '../lib/http.ts'
import { closeChannel, openConnections } from '../lib/realtime.ts'
import { addMember, assertNotLastAdmin, resetAccess } from './settings.ts'

const slugify = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
export const DEFAULT_SETTINGS = {
  timezone: 'America/Sao_Paulo', auto_assign_on_reply: true, csat: { enabled: true },
  office_hours: { enabled: false, days: Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri'].map((d) => [d, { from: '09:00', to: '18:00' }])) },
  widget: { color: '#222222', greeting: 'Olá 👋', subtitle: 'Como podemos ajudar?', reply_time: 'Respondemos em poucos minutos', launcher: true },
  ai: { enabled: false, name: 'Agente IA', channels: ['chat'], greeting: 'Oi! Sou o Agente IA. Me conte o que você precisa.' }, help_center: { enabled: true, title: 'Como podemos ajudar?' },
}
const TENANTS = `SELECT t.*,p.name plan_name,p.price_cents,(SELECT count(*) FROM memberships WHERE tenant_id=t.id) seats,(SELECT count(*) FROM contacts WHERE tenant_id=t.id) contacts,
  (SELECT count(*) FROM conversations WHERE tenant_id=t.id) conversations,(SELECT count(*) FROM conversations WHERE tenant_id=t.id AND created_at>=?) month_conversations,(SELECT count(*) FROM ai_usage WHERE tenant_id=t.id AND created_at>=strftime('%Y-%m-01','now') AND (ok=1 OR cost_usd>0)) month_ai,(SELECT max(created_at) FROM parts WHERE tenant_id=t.id) last_activity_at FROM tenants t JOIN plans p ON p.id=t.plan_id`
const month = () => `${now().slice(0, 7)}-01`
const shape = (t: Row) => ({ ...t, settings: undefined, feature_flags: json(t.feature_flags, {}), onboarding: json(t.onboarding, {}), features: features(t), limits: limits(t) })

export function createTenant(b: Row): number {
  const name = str(b.name, 'nome', 80); const slug = slugify(b.slug || name); if (!slug) throw bad('Identificador inválido')
  if (get('SELECT 1 FROM tenants WHERE slug=?', slug)) throw bad('Já existe uma conta com esse identificador')
  const plan = get('SELECT id FROM plans WHERE id=?', id(b.plan_id)); if (!plan) throw notFound('Plano não encontrado')
  const status = oneOf(b.status ?? 'trial', ['trial', 'active'] as const, 'Status')
  return insert('tenants', { slug, name, status, plan_id: plan.id, widget_key: `atw_${token(12)}`, settings: { ...DEFAULT_SETTINGS, help_center: { ...DEFAULT_SETTINGS.help_center } }, trial_ends_at: status === 'trial' ? new Date(Date.now() + 14 * 864e5).toISOString() : null, created_at: now() })
}

export default async function (app: FastifyInstance) {
  app.get('/api/admin/overview', async (req) => {
    superAdmin(req); const n = (s: string, ...a: any[]) => get(s, ...a)!.n as number
    const since = new Date(Date.now() - 30 * 864e5).toISOString()
    const days = Array.from({ length: 30 }, (_, i) => new Date(Date.now() - (29 - i) * 864e5).toISOString().slice(0, 10))
    const per = new Map(all('SELECT substr(created_at,1,10) d,count(*) n FROM conversations WHERE created_at>=? GROUP BY d', since).map((r) => [r.d, r.n]))
    let size = 0; try { size = statSync(get('PRAGMA database_list')!.file).size } catch { /* banco em memória */ }
    return {
      tenants: { total: n('SELECT count(*) n FROM tenants'), active: n("SELECT count(*) n FROM tenants WHERE status='active'"), trial: n("SELECT count(*) n FROM tenants WHERE status='trial'"), suspended: n("SELECT count(*) n FROM tenants WHERE status='suspended'") },
      users: n("SELECT count(*) n FROM users WHERE status='active'"), active_users: n('SELECT count(*) n FROM users WHERE last_seen_at>=?', since),
      conversations: n('SELECT count(*) n FROM conversations'), month_conversations: n('SELECT count(*) n FROM conversations WHERE created_at>=?', month()), messages: n("SELECT count(*) n FROM parts WHERE type='comment'"),
      mrr_cents: get("SELECT coalesce(sum(p.price_cents),0) n FROM tenants t JOIN plans p ON p.id=t.plan_id WHERE t.status='active'")!.n,
      series: days.map((day) => ({ day, n: per.get(day) ?? 0 })),
      top: all(`${TENANTS} ORDER BY month_conversations DESC LIMIT 5`, month()).map(shape),
      system: { uptime: Math.round(process.uptime()), node: process.version, memory_mb: Math.round(process.memoryUsage().rss / 1048576), db_mb: +(size / 1048576).toFixed(1), connections: openConnections(), workflows_waiting: n("SELECT count(*) n FROM workflow_runs WHERE status='waiting'"), workflows_failed: n("SELECT count(*) n FROM workflow_runs WHERE status='failed'"), migrations: n('SELECT count(*) n FROM schema_migrations') },
      recent: all('SELECT a.*,t.name tenant_name FROM audit_logs a LEFT JOIN tenants t ON t.id=a.tenant_id ORDER BY a.id DESC LIMIT 8'),
    }
  })

  app.get('/api/admin/tenants', async (req) => { superAdmin(req); const q = query(req); const l = `%${q.q ?? ''}%`; return all(`${TENANTS} WHERE (t.name LIKE ? OR t.slug LIKE ?) ${q.status ? 'AND t.status=?' : ''} ORDER BY t.name`, month(), l, l, ...(q.status ? [q.status] : [])).map(shape) })
  app.get('/api/admin/tenants/:id', async (req) => {
    superAdmin(req); const t = get(`${TENANTS} WHERE t.id=?`, month(), id(params(req).id)); if (!t) throw notFound('Conta não encontrada')
    return { ...shape(t), members: all('SELECT u.id,u.name,u.email,u.status,u.last_seen_at,m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.tenant_id=? ORDER BY m.role,u.name', t.id), audit: all('SELECT * FROM audit_logs WHERE tenant_id=? ORDER BY id DESC LIMIT 20', t.id) }
  })
  app.post('/api/admin/tenants', async (req) => {
    const c = superAdmin(req); const b = body(req)
    const r = tx(() => { const t = createTenant(b); const row = get('SELECT * FROM tenants WHERE id=?', t)!; return { id: t, ...addMember(row, { name: b.admin_name, email: b.admin_email, role: 'admin' }) } })
    audit({ ...c, tenantId: r.id }, 'tenant.created', b.name, {}, req.ip); return r
  })
  app.patch('/api/admin/tenants/:id', async (req) => {
    const c = superAdmin(req); const t = id(params(req).id); const b = body(req); const cur = get('SELECT * FROM tenants WHERE id=?', t); if (!cur) throw notFound('Conta não encontrada')
    const p: Row = {}
    if (b.name !== undefined) p.name = str(b.name, 'nome', 80)
    if (b.plan_id !== undefined) { p.plan_id = id(b.plan_id); if (!get('SELECT 1 FROM plans WHERE id=?', p.plan_id)) throw notFound('Plano não encontrado') }
    if (b.status !== undefined) { p.status = oneOf(b.status, ['trial', 'active', 'suspended'] as const, 'Status'); if (p.status === 'active') p.trial_ends_at = null }
    for (const k of ['seat_limit', 'conversation_limit', 'ai_limit']) if (b[k] !== undefined) { p[k] = b[k] === null || b[k] === '' ? null : Math.round(Number(b[k])); if (p[k] !== null && !(p[k] > 0)) throw bad('O limite precisa ser maior que zero') }
    if (b.feature_flags) p.feature_flags = Object.fromEntries(Object.entries(pick(b.feature_flags, [...FEATURES])).filter(([, v]) => typeof v === 'boolean'))
    update('tenants', { id: t }, p)
    if (p.status === 'suspended') closeChannel(`t:${t}`)
    audit({ ...c, tenantId: t }, p.status === 'suspended' ? 'tenant.suspended' : p.status && cur.status === 'suspended' ? 'tenant.reactivated' : 'tenant.updated', cur.name, p, req.ip)
    return { ok: true }
  })
  app.post('/api/admin/tenants/:id/impersonate', async (req) => {
    const c = superAdmin(req); const t = get('SELECT id,name FROM tenants WHERE id=?', id(params(req).id)); if (!t) throw notFound('Conta não encontrada')
    run('UPDATE sessions SET tenant_id=?, impersonating=1 WHERE token_hash=?', t.id, c.tokenHash)
    audit({ ...c, tenantId: t.id }, 'tenant.impersonate_start', t.name, {}, req.ip); return { ok: true }
  })
  app.post('/api/admin/tenants/:id/members', async (req) => { const c = superAdmin(req); const t = get('SELECT * FROM tenants WHERE id=?', id(params(req).id)); if (!t) throw notFound(); const r = addMember(t, body(req)); audit({ ...c, tenantId: t.id }, 'member.added', body(req).email, {}, req.ip); return r })

  app.get('/api/admin/users', async (req) => {
    superAdmin(req); const q = query(req); const l = `%${q.q ?? ''}%`
    return all(`SELECT id,name,email,status,is_super_admin,must_reset,last_seen_at,created_at FROM users WHERE (name LIKE ? OR email LIKE ?) ${q.role === 'super' ? 'AND is_super_admin=1' : q.role === 'admin' || q.role === 'agent' ? 'AND id IN (SELECT user_id FROM memberships WHERE role=?)' : ''} ORDER BY name LIMIT 200`, l, l, ...(q.role === 'admin' || q.role === 'agent' ? [q.role] : []))
      .map((u) => ({ ...u, memberships: all('SELECT t.id tenant_id,t.name,m.role FROM memberships m JOIN tenants t ON t.id=m.tenant_id WHERE m.user_id=? ORDER BY t.name', u.id) }))
  })
  app.post('/api/admin/users', async (req) => {
    const c = superAdmin(req); const b = body(req); let r: { user_id: number; password: string | null }
    if (b.role === 'super') {
      const mail = email(b.email); if (get('SELECT 1 FROM users WHERE email=?', mail)) throw bad('Já existe um usuário com este e-mail')
      const password = token(9); r = { user_id: insert('users', { email: mail, name: str(b.name, 'nome', 100), password_hash: hashPassword(password), is_super_admin: 1, must_reset: 1, created_at: now() }), password }
    } else { const t = get('SELECT * FROM tenants WHERE id=?', id(b.tenant_id)); if (!t) throw notFound('Conta não encontrada'); r = addMember(t, b) }
    audit({ ...c, tenantId: b.role === 'super' ? null : id(b.tenant_id) }, 'user.created', b.email, { role: b.role }, req.ip); return r
  })
  app.patch('/api/admin/users/:id', async (req) => {
    const c = superAdmin(req); const u = id(params(req).id); const b = body(req); const cur = get('SELECT * FROM users WHERE id=?', u); if (!cur) throw notFound('Usuário não encontrado')
    const p: Row = {}
    if (b.name !== undefined) p.name = str(b.name, 'nome', 100)
    if (b.status !== undefined) p.status = oneOf(b.status, ['active', 'disabled'] as const, 'Status')
    if (b.is_super_admin !== undefined) p.is_super_admin = b.is_super_admin ? 1 : 0
    if (u === c.userId && (p.status === 'disabled' || p.is_super_admin === 0)) throw bad('Você não pode remover o próprio acesso')
    tx(() => {
      update('users', { id: u }, p)
      if (b.tenant_id && b.role) { const role = oneOf(b.role, ['admin', 'agent'] as const, 'Papel'); if (role === 'agent') assertNotLastAdmin(id(b.tenant_id), u); if (!update('memberships', { tenant_id: id(b.tenant_id), user_id: u }, { role })) throw notFound('Membro não encontrado') }
    })
    if (p.status === 'disabled') killSessions(u)
    audit({ ...c, tenantId: null }, 'user.updated', cur.email, { ...p, ...(b.role ? { role: b.role, tenant_id: b.tenant_id } : {}) }, req.ip); return { ok: true }
  })
  app.post('/api/admin/users/:id/reset', async (req) => { const c = superAdmin(req); const u = get('SELECT id,email FROM users WHERE id=?', id(params(req).id)); if (!u) throw notFound('Usuário não encontrado'); if (u.id === c.userId) throw bad('Altere sua senha em Perfil'); const password = resetAccess(u.id); audit({ ...c, tenantId: null }, 'user.access_reset', u.email, {}, req.ip); return { password } })

  app.get('/api/admin/plans', async (req) => { superAdmin(req); return all('SELECT p.*,(SELECT count(*) FROM tenants WHERE plan_id=p.id) tenants FROM plans p ORDER BY price_cents').map((p) => ({ ...p, features: json(p.features, {}) })) })
  const planInput = (b: Row) => { const p: Row = { name: str(b.name, 'nome', 60) }; for (const k of ['price_cents', 'seat_limit', 'conversation_limit', 'ai_limit']) { p[k] = Math.round(Number(b[k])); if (!(p[k] >= (k === 'price_cents' || k === 'ai_limit' ? 0 : 1))) throw bad('Preencha preço e limites') } p.features = Object.fromEntries(FEATURES.map((f) => [f, !!b.features?.[f]])); return p }
  app.post('/api/admin/plans', async (req) => { const c = superAdmin(req); const p = planInput(body(req)); const key = slugify(p.name); if (get('SELECT 1 FROM plans WHERE key=?', key)) throw bad('Já existe um plano com esse nome'); const r = { id: insert('plans', { key, ...p }) }; audit({ ...c, tenantId: null }, 'plan.created', p.name, {}, req.ip); return r })
  app.patch('/api/admin/plans/:id', async (req) => { const c = superAdmin(req); const p = planInput(body(req)); if (!update('plans', { id: id(params(req).id) }, p)) throw notFound('Plano não encontrado'); audit({ ...c, tenantId: null }, 'plan.updated', p.name, {}, req.ip); return { ok: true } })

  app.get('/api/admin/audit', async (req) => { superAdmin(req); const q = query(req); const l = `%${q.q ?? ''}%`; return all('SELECT a.*,t.name tenant_name FROM audit_logs a LEFT JOIN tenants t ON t.id=a.tenant_id WHERE (a.action LIKE ? OR a.actor LIKE ? OR a.target LIKE ? OR t.name LIKE ?) ORDER BY a.id DESC LIMIT 200', l, l, l, l).map((a) => ({ ...a, meta: json(a.meta, {}) })) })
}
