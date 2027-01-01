import type { FastifyInstance } from 'fastify'
import { get, json, now, run, update } from '../db.ts'
import { audit, COOKIE, cookieOptions, createSession, features, hashPassword, killSessions, limits, membershipsOf, session, verifyPassword, agent, type Ctx } from '../lib/auth.ts'
import { ai } from '../services/integrations/anthropic.ts'
import { generative } from '../services/llm.ts'
import { bad, body, email, HttpError, id, rateLimit, str } from '../lib/http.ts'

const DUMMY = hashPassword('nenhuma-conta-usa-esta-senha')

export function me(c: Ctx) {
  const t = c.tenant
  return {
    user: { id: c.user.id, name: c.user.name, email: c.user.email, is_super_admin: !!c.user.is_super_admin, must_reset: !!c.user.must_reset && !c.impersonating },
    role: c.role, impersonating: c.impersonating, workspaces: membershipsOf(c.userId),
    away: t ? !!get('SELECT away FROM memberships WHERE tenant_id=? AND user_id=?', t.id, c.userId)?.away : false,
    tenant: t && { id: t.id, name: t.name, slug: t.slug, status: t.status, widget_key: t.widget_key, trial_ends_at: t.trial_ends_at, settings: json(t.settings, {}), onboarding: json(t.onboarding, {}), features: features(t), limits: limits(t), generative: generative(t), ai_connected: ai.ready() },
  }
}

export default async function (app: FastifyInstance) {
  app.post('/api/auth/login', async (req, reply) => {
    const b = body(req); const mail = email(b.email)
    rateLimit(`login:${req.ip}:${mail}`, 10, 10 * 60_000)
    const u = get('SELECT * FROM users WHERE email=?', mail)
    const ok = verifyPassword(String(b.password ?? ''), u?.password_hash ?? DUMMY)
    if (!u || !ok) throw new HttpError(401, 'E-mail ou senha incorretos')
    if (u.status !== 'active') throw new HttpError(403, 'Este usuário está desativado')
    const spaces = membershipsOf(u.id)
    const usable = spaces.filter((s) => s.status !== 'suspended')
    const first = usable.find((s) => s.role === 'admin') ?? usable[0]
    if (!first && !u.is_super_admin) throw new HttpError(403, spaces.length ? 'Sua conta está suspensa. Fale com o suporte do Atende.' : 'Você não participa de nenhuma área de trabalho')
    update('users', { id: u.id }, { last_seen_at: now() })
    const t = createSession(u.id, first?.id ?? null)
    audit({ userId: u.id, user: u, tenantId: first?.id ?? null }, 'auth.login', u.email, {}, req.ip)
    reply.setCookie(COOKIE, t, cookieOptions)
    return { ok: true, super_admin: !!u.is_super_admin }
  })
  app.post('/api/auth/logout', async (req, reply) => {
    const c = session(req)
    run('DELETE FROM sessions WHERE token_hash=?', c.tokenHash)
    reply.clearCookie(COOKIE, { path: '/' })
    return { ok: true }
  })
  app.get('/api/me', async (req) => me(session(req)))
  app.post('/api/me/workspace', async (req) => {
    const c = session(req); const t = id(body(req).tenant_id)
    const m = membershipsOf(c.userId).find((x) => x.id === t)
    if (!m) throw new HttpError(403, 'Você não participa desta área de trabalho')
    if (m.status === 'suspended') throw new HttpError(403, 'Esta conta está suspensa')
    run('UPDATE sessions SET tenant_id=?, impersonating=0 WHERE token_hash=?', t, c.tokenHash)
    return { ok: true }
  })
  app.post('/api/me/stop-impersonating', async (req) => {
    const c = session(req)
    if (!c.impersonating) return { ok: true }
    audit(c, 'tenant.impersonate_end', c.tenant?.name, {}, req.ip)
    run('UPDATE sessions SET tenant_id=?, impersonating=0 WHERE token_hash=?', membershipsOf(c.userId)[0]?.id ?? null, c.tokenHash)
    return { ok: true }
  })
  app.post('/api/me/password', async (req) => {
    const c = session(req); const b = body(req)
    const u = get('SELECT password_hash FROM users WHERE id=?', c.userId)!
    if (!verifyPassword(String(b.current ?? ''), u.password_hash)) throw bad('A senha atual não confere')
    const next = str(b.next, 'nova senha', 200)
    if (next.length < 8) throw bad('Use pelo menos 8 caracteres')
    update('users', { id: c.userId }, { password_hash: hashPassword(next), must_reset: 0 })
    killSessions(c.userId, c.tokenHash)
    audit(c, 'user.password_changed', c.user.email, {}, req.ip)
    return { ok: true }
  })
  app.patch('/api/me', async (req) => {
    const c = agent(req); const b = body(req)
    if (b.name !== undefined) update('users', { id: c.userId }, { name: str(b.name, 'nome', 100) })
    if (b.away !== undefined) run('UPDATE memberships SET away=? WHERE tenant_id=? AND user_id=?', b.away ? 1 : 0, c.tenantId, c.userId)
    return me(session(req))
  })
}
