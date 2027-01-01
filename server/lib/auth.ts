import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import { all, get, insert, json, now, run, type Row } from '../db.ts'
import { HttpError } from './http.ts'

export const COOKIE = 'atende_session'
const SESSION_DAYS = 14
export const sha = (s: string) => createHash('sha256').update(s).digest('hex')
export const token = (n = 24) => randomBytes(n).toString('base64url')

export function hashPassword(pw: string) {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${scryptSync(pw, salt, 32).toString('hex')}`
}
export function verifyPassword(pw: string, stored: string) {
  const [salt, hash] = stored.split(':')
  return timingSafeEqual(scryptSync(pw, Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'))
}

export type Ctx = { userId: number; user: Row; tenantId: number | null; tenant: Row | null; role: 'admin' | 'agent' | null; impersonating: boolean; tokenHash: string }

export function createSession(userId: number, tenantId: number | null, impersonating = false) {
  const t = token(32)
  insert('sessions', { token_hash: sha(t), user_id: userId, tenant_id: tenantId, impersonating, created_at: now(), expires_at: new Date(Date.now() + SESSION_DAYS * 864e5).toISOString() })
  return t
}
export const cookieOptions = { path: '/', httpOnly: true, sameSite: 'lax' as const, secure: process.env.COOKIE_SECURE === '1', maxAge: SESSION_DAYS * 86400 }

export const membershipsOf = (userId: number) =>
  all(`SELECT t.id, t.name, t.slug, t.status, m.role FROM memberships m JOIN tenants t ON t.id=m.tenant_id WHERE m.user_id=? ORDER BY t.name`, userId)

/** Lê a sessão a cada requisição: suspensão, remoção de membro e troca de papel valem na hora. */
export function readSession(req: FastifyRequest): Ctx | null {
  const raw = (req as any).cookies?.[COOKIE]
  if (!raw) return null
  const tokenHash = sha(raw)
  const s = get('SELECT * FROM sessions WHERE token_hash=? AND expires_at>?', tokenHash, now())
  if (!s) return null
  const user = get('SELECT id,email,name,is_super_admin,status,must_reset FROM users WHERE id=?', s.user_id)
  if (!user || user.status !== 'active') return null
  let tenant = s.tenant_id ? get('SELECT * FROM tenants WHERE id=?', s.tenant_id) ?? null : null
  let role: Ctx['role'] = null
  if (tenant) {
    const m = get('SELECT role FROM memberships WHERE tenant_id=? AND user_id=?', tenant.id, user.id)
    if (s.impersonating && user.is_super_admin) role = 'admin'
    else if (m) role = m.role
    else tenant = null
  }
  return { userId: user.id, user, tenantId: tenant?.id ?? null, tenant, role, impersonating: !!(s.impersonating && tenant), tokenHash }
}

export type TenantCtx = Ctx & { tenantId: number; tenant: Row }
export function session(req: FastifyRequest): Ctx {
  const c = readSession(req)
  if (!c) throw new HttpError(401, 'Entre para continuar')
  return c
}
export function agent(req: FastifyRequest): TenantCtx {
  const c = session(req)
  if (c.user.must_reset && !c.impersonating) throw new HttpError(403, 'Defina uma nova senha antes de continuar')
  if (!c.tenant) throw new HttpError(403, 'Selecione uma área de trabalho')
  if (c.tenant.status === 'suspended' && !c.impersonating) throw new HttpError(403, 'Esta conta está suspensa. Fale com o suporte do Atende.')
  return c as TenantCtx
}
export function admin(req: FastifyRequest): TenantCtx {
  const c = agent(req)
  if (c.role !== 'admin') throw new HttpError(403, 'Somente administradores podem fazer isso')
  return c
}
export function superAdmin(req: FastifyRequest): Ctx {
  const c = session(req)
  if (!c.user.is_super_admin || c.user.must_reset) throw new HttpError(403, 'Acesso restrito ao Super Admin')
  return c
}

export const FEATURES = ['workflows', 'ai_agent', 'outbound', 'workforce', 'api', 'sla'] as const
export type Feature = (typeof FEATURES)[number]
export function features(tenant: Row): Record<Feature, boolean> {
  const plan = json(get('SELECT features FROM plans WHERE id=?', tenant.plan_id)?.features, {} as Row)
  const own = json(tenant.feature_flags, {} as Row)
  return Object.fromEntries(FEATURES.map((f) => [f, Boolean(own[f] ?? plan[f])])) as Record<Feature, boolean>
}
export function requireFeature(c: TenantCtx, f: Feature) {
  if (!features(c.tenant)[f]) throw new HttpError(403, 'Este recurso não está disponível no plano atual')
}
export function limits(tenant: Row) {
  const p = get('SELECT * FROM plans WHERE id=?', tenant.plan_id)!
  return { seats: tenant.seat_limit ?? p.seat_limit, conversations: tenant.conversation_limit ?? p.conversation_limit, ai: (tenant.ai_limit ?? p.ai_limit) as number, plan: p.name as string }
}
export const seatsUsed = (tenantId: number) => get('SELECT count(*) n FROM memberships WHERE tenant_id=?', tenantId)!.n as number

export function audit(c: { userId?: number; user?: Row; tenantId?: number | null; impersonating?: boolean } | null, action: string, target?: string, meta: Row = {}, ip?: string) {
  insert('audit_logs', { tenant_id: c?.tenantId ?? null, user_id: c?.userId ?? null, actor: c?.user?.name ?? 'Sistema', action, target: target ?? null, meta: { ...meta, ...(c?.impersonating ? { impersonating: true } : {}) }, ip: ip ?? null, created_at: now() })
}
export const killSessions = (userId: number, except?: string) => run('DELETE FROM sessions WHERE user_id=? AND token_hash<>?', userId, except ?? '')
