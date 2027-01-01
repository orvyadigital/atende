import type { FastifyInstance } from 'fastify'
import { all, get, insert, json, now, run, tx, update, type Row } from '../db.ts'
import { admin, agent, audit, features, hashPassword, killSessions, limits, requireFeature, seatsUsed, sha, token } from '../lib/auth.ts'
import { bad, body, email, id, notFound, oneOf, optStr, params, pick, str } from '../lib/http.ts'
import { emailOf } from '../services/email.ts'
import { ai } from '../services/integrations/anthropic.ts'
import { aiUsed } from '../services/llm.ts'
import { assertPublicUrl, TOPICS } from '../services/webhooks.ts'

export const INTEGRATIONS = ['email', 'whatsapp', 'instagram', 'phone', 'slack', 'telegram', 'stripe', 'hubspot', 'jira', 'zapier', 'shopify', 'google_analytics']
const tempPassword = () => token(9)

/** Cria o usuário se preciso e o liga ao tenant, respeitando o limite de assentos. */
export function addMember(tenant: Row, b: Row): { user_id: number; password: string | null } {
  return tx(() => {
    const mail = email(b.email); const role = oneOf(b.role ?? 'agent', ['admin', 'agent'] as const, 'Papel')
    if (seatsUsed(tenant.id) >= limits(tenant).seats) throw bad(`O plano permite ${limits(tenant).seats} assentos e todos estão em uso`)
    let u = get('SELECT * FROM users WHERE email=?', mail); let password: string | null = null
    if (u && get('SELECT 1 FROM memberships WHERE tenant_id=? AND user_id=?', tenant.id, u.id)) throw bad('Esta pessoa já faz parte da equipe')
    if (!u) { password = tempPassword(); u = { id: insert('users', { email: mail, name: str(b.name, 'nome', 100), password_hash: hashPassword(password), must_reset: 1, created_at: now() }) } }
    insert('memberships', { tenant_id: tenant.id, user_id: u.id, role, title: optStr(b.title, 'cargo', 80), created_at: now() })
    return { user_id: u.id, password }
  })
}
export function assertNotLastAdmin(tenantId: number, userId: number) {
  const m = get('SELECT role FROM memberships WHERE tenant_id=? AND user_id=?', tenantId, userId)
  if (!m) throw notFound('Membro não encontrado')
  if (m.role === 'admin' && get("SELECT count(*) n FROM memberships WHERE tenant_id=? AND role='admin'", tenantId)!.n <= 1) throw bad('A conta precisa de pelo menos um administrador')
}

export default async function (app: FastifyInstance) {
  app.patch('/api/settings', async (req) => {
    const c = admin(req); const b = body(req); const cur = json(c.tenant.settings, {} as Row); const patch: Row = {}
    const p = pick(b.settings ?? {}, ['timezone', 'office_hours', 'widget', 'ai', 'auto_assign_on_reply', 'help_center', 'csat', 'channels'])
    if (p.timezone) try { new Intl.DateTimeFormat('pt-BR', { timeZone: p.timezone }) } catch { throw bad('Fuso horário inválido') }
    if (p.widget?.color && !/^#[0-9a-f]{6}$/i.test(p.widget.color)) throw bad('Cor inválida')
    if (p.ai) { requireFeature(c, 'ai_agent'); if (p.ai.instructions) p.ai.instructions = str(p.ai.instructions, 'orientações', 2000) }
    // Mescla um nível, para uma tela não apagar o que a outra gravou.
    for (const [k, v] of Object.entries(p)) cur[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...cur[k], ...v } : v
    patch.settings = cur
    if (b.name !== undefined) patch.name = str(b.name, 'nome', 80)
    if (b.onboarding) patch.onboarding = { ...json(c.tenant.onboarding, {}), ...pick(b.onboarding, ['channels', 'team', 'articles', 'ai', 'widget', 'dismissed']) }
    update('tenants', { id: c.tenantId }, patch)
    audit(c, 'settings.updated', Object.keys(p).join(', ') || 'geral', {}, req.ip)
    return { ok: true }
  })

  // Equipe
  app.post('/api/members', async (req) => { const c = admin(req); const r = addMember(c.tenant, body(req)); audit(c, 'member.added', body(req).email, {}, req.ip); return r })
  app.patch('/api/members/:id', async (req) => {
    const c = admin(req); const u = id(params(req).id); const b = body(req); const p: Row = {}
    if (b.role !== undefined) { p.role = oneOf(b.role, ['admin', 'agent'] as const, 'Papel'); if (p.role === 'agent') assertNotLastAdmin(c.tenantId, u) }
    if (b.title !== undefined) p.title = optStr(b.title, 'cargo', 80)
    if (b.away !== undefined) p.away = b.away ? 1 : 0
    if (!update('memberships', { tenant_id: c.tenantId, user_id: u }, p)) throw notFound('Membro não encontrado')
    audit(c, 'member.updated', String(u), p, req.ip); return { ok: true }
  })
  app.delete('/api/members/:id', async (req) => {
    const c = admin(req); const u = id(params(req).id); assertNotLastAdmin(c.tenantId, u)
    tx(() => {
      run('UPDATE conversations SET assignee_id=NULL WHERE tenant_id=? AND assignee_id=?', c.tenantId, u)
      run('DELETE FROM team_members WHERE user_id=? AND team_id IN (SELECT id FROM teams WHERE tenant_id=?)', u, c.tenantId)
      run('DELETE FROM memberships WHERE tenant_id=? AND user_id=?', c.tenantId, u)
    })
    audit(c, 'member.removed', String(u), {}, req.ip); return { ok: true }
  })
  const saveTeam = (tenantId: number, teamId: number, members: any) => {
    if (!Array.isArray(members)) return
    run('DELETE FROM team_members WHERE team_id=?', teamId)
    for (const m of new Set(members.map(id))) if (get('SELECT 1 FROM memberships WHERE tenant_id=? AND user_id=?', tenantId, m)) run('INSERT INTO team_members VALUES (?,?)', teamId, m)
  }
  const teamInput = (b: Row) => ({ ...(b.name !== undefined ? { name: str(b.name, 'nome', 60) } : {}), ...(b.emoji !== undefined ? { emoji: str(b.emoji, 'ícone', 8) } : {}), ...(b.assignment !== undefined ? { assignment: oneOf(b.assignment, ['manual', 'round_robin', 'balanced'] as const, 'Distribuição') } : {}) })
  app.post('/api/teams', async (req) => { const c = admin(req); const b = body(req); return tx(() => { const t = insert('teams', { tenant_id: c.tenantId, ...teamInput({ ...b, name: b.name ?? '' }), created_at: now() }); saveTeam(c.tenantId, t, b.members); return { id: t } }) })
  app.patch('/api/teams/:id', async (req) => { const c = admin(req); const t = id(params(req).id); if (!get('SELECT 1 FROM teams WHERE id=? AND tenant_id=?', t, c.tenantId)) throw notFound(); tx(() => { update('teams', { id: t }, teamInput(body(req))); saveTeam(c.tenantId, t, body(req).members) }); return { ok: true } })

  // Cadastros simples: criar, editar e excluir com a mesma regra de tenant.
  const crud = (path: string, table: string, input: (b: Row, creating: boolean) => Row, feature?: 'sla') => {
    app.post(`/api/${path}`, async (req) => { const c = admin(req); if (feature) requireFeature(c, feature); return { id: insert(table, { tenant_id: c.tenantId, ...input(body(req), true), created_at: now() }) } })
    app.patch(`/api/${path}/:id`, async (req) => { const c = admin(req); if (!update(table, { id: id(params(req).id), tenant_id: c.tenantId }, input(body(req), false))) throw notFound(); return { ok: true } })
  }
  for (const [path, table] of [['teams', 'teams'], ['tags', 'tags'], ['macros', 'macros'], ['slas', 'sla_policies'], ['ticket-types', 'ticket_types'], ['webhooks', 'webhooks'], ['api-tokens', 'api_tokens']] as const)
    app.delete(`/api/${path}/:id`, async (req) => { const c = admin(req); if (!run(`DELETE FROM ${table} WHERE id=? AND tenant_id=?`, id(params(req).id), c.tenantId).changes) throw notFound(); return { ok: true } })

  app.get('/api/tags', async (req) => all('SELECT t.*,(SELECT count(*) FROM conversation_tags WHERE tag_id=t.id) conversations,(SELECT count(*) FROM contact_tags WHERE tag_id=t.id) contacts FROM tags t WHERE tenant_id=? ORDER BY name', agent(req).tenantId))
  app.post('/api/tags', async (req) => {
    const c = agent(req); const name = str(body(req).name, 'nome', 40)
    if (get('SELECT 1 FROM tags WHERE tenant_id=? AND name=?', c.tenantId, name)) throw bad('Já existe uma tag com esse nome')
    return { id: insert('tags', { tenant_id: c.tenantId, name, color: optStr(body(req).color, 'cor', 20) ?? 'blue', created_by: c.userId, created_at: now() }) }
  })
  app.patch('/api/tags/:id', async (req) => { const c = admin(req); const b = body(req); const p = pick(b, ['color']); if (b.name !== undefined) p.name = str(b.name, 'nome', 40); if (b.archived !== undefined) p.archived = b.archived ? 1 : 0; if (!update('tags', { id: id(params(req).id), tenant_id: c.tenantId }, p)) throw notFound(); return { ok: true } })

  const ACTIONS = ['close', 'snooze', 'assign', 'priority', 'tag', 'ticket']
  crud('macros', 'macros', (b, creating) => ({ ...(creating || b.name !== undefined ? { name: str(b.name, 'nome', 80) } : {}), ...(b.body !== undefined ? { body: String(b.body).slice(0, 10_000) } : {}), ...(b.folder !== undefined ? { folder: optStr(b.folder, 'pasta', 60) } : {}), ...(b.actions !== undefined ? { actions: (Array.isArray(b.actions) ? b.actions : []).filter((a: Row) => ACTIONS.includes(a?.action)).slice(0, 10) } : {}) }))
  const minutes = (v: any) => v === '' || v === null || v === undefined ? null : Math.min(525_600, Math.max(1, Math.round(Number(v) || 1)))
  crud('slas', 'sla_policies', (b, creating) => ({ ...(creating || b.name !== undefined ? { name: str(b.name, 'nome', 80) } : {}), first_reply_minutes: minutes(b.first_reply_minutes), next_reply_minutes: minutes(b.next_reply_minutes), close_minutes: minutes(b.close_minutes) }), 'sla')
  crud('ticket-types', 'ticket_types', (b, creating) => ({ ...(creating || b.name !== undefined ? { name: str(b.name, 'nome', 80) } : {}), ...(b.category !== undefined ? { category: oneOf(b.category, ['customer', 'backoffice', 'tracker'] as const, 'Categoria') } : {}), ...(b.emoji !== undefined ? { emoji: str(b.emoji, 'ícone', 8) } : {}), ...(b.description !== undefined ? { description: optStr(b.description, 'descrição', 300) } : {}) }))

  // Integrações
  app.get('/api/integrations', async (req) => { const c = admin(req); const on = new Map(all('SELECT * FROM integrations WHERE tenant_id=?', c.tenantId).map((i) => [i.key, i])); return INTEGRATIONS.map((key) => ({ key, enabled: !!on.get(key)?.enabled, config: json(on.get(key)?.config, {}), ...(key === 'email' ? { mail: emailOf(c.tenant) } : {}) })) })
  app.put('/api/integrations/:key', async (req) => {
    const c = admin(req); const key = oneOf(params(req).key, INTEGRATIONS, 'Integração'); const b = body(req)
    run('INSERT INTO integrations VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET enabled=excluded.enabled, config=excluded.config', c.tenantId, key, b.enabled ? 1 : 0, JSON.stringify(b.config ?? {}))
    audit(c, b.enabled ? 'integration.enabled' : 'integration.disabled', key, {}, req.ip); return { ok: true }
  })
  app.get('/api/webhooks', async (req) => all('SELECT id,url,topics,active,last_status,last_at,created_at FROM webhooks WHERE tenant_id=?', admin(req).tenantId).map((w) => ({ ...w, topics: json(w.topics, []) })))
  app.post('/api/webhooks', async (req) => {
    const c = admin(req); requireFeature(c, 'api'); const b = body(req); const url = str(b.url, 'URL', 500)
    try { await assertPublicUrl(url) } catch (e) { throw bad(e instanceof TypeError ? 'URL inválida' : (e as any).code ? 'Não foi possível encontrar esse endereço' : (e as Error).message) }
    const topics = (Array.isArray(b.topics) ? b.topics : []).filter((t: any) => (TOPICS as readonly string[]).includes(t)); if (!topics.length) throw bad('Escolha pelo menos um evento')
    const secret = token(24); return { id: insert('webhooks', { tenant_id: c.tenantId, url, topics, secret, created_at: now() }), secret }
  })
  app.get('/api/api-tokens', async (req) => all('SELECT id,name,prefix,last_used_at,created_at FROM api_tokens WHERE tenant_id=?', admin(req).tenantId))
  app.post('/api/api-tokens', async (req) => {
    const c = admin(req); requireFeature(c, 'api'); const t = `atd_${token(30)}`; const name = str(body(req).name, 'nome', 60)
    insert('api_tokens', { tenant_id: c.tenantId, name, prefix: t.slice(0, 10), token_hash: sha(t), created_by: c.userId, created_at: now() }); audit(c, 'api_token.created', name, {}, req.ip)
    return { token: t }
  })
  app.get('/api/audit', async (req) => all('SELECT * FROM audit_logs WHERE tenant_id=? ORDER BY id DESC LIMIT 100', admin(req).tenantId).map((a) => ({ ...a, meta: json(a.meta, {}) })))
  app.get('/api/usage', async (req) => {
    const c = agent(req); const month = `${now().slice(0, 7)}-01`
    return { limits: limits(c.tenant), features: features(c.tenant), seats: seatsUsed(c.tenantId), conversations: get('SELECT count(*) n FROM conversations WHERE tenant_id=? AND created_at>=?', c.tenantId, month)!.n, ai: aiUsed(c.tenantId), ai_connected: ai.ready(), articles: get('SELECT count(*) n FROM articles WHERE tenant_id=?', c.tenantId)!.n, contacts: get('SELECT count(*) n FROM contacts WHERE tenant_id=?', c.tenantId)!.n }
  })
}
export function resetAccess(userId: number): string {
  const password = tempPassword()
  update('users', { id: userId }, { password_hash: hashPassword(password), must_reset: 1 }); killSessions(userId)
  return password
}
