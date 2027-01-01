import type { FastifyInstance, FastifyRequest } from 'fastify'
import { all, get, insert, json, now, run, tx, update, type Row } from '../db.ts'
import { features, limits, sha, token } from '../lib/auth.ts'
import { bad, body, email, HttpError, id, notFound, oneOf, optStr, params, query, rateLimit, str } from '../lib/http.ts'
import { subscribe } from '../lib/realtime.ts'
import { addPart, createConversation, getConversation, rate } from '../services/conversations.ts'
import { escalate, isOpenNow, resolveByAi } from '../services/automation.ts'
import { search } from '../services/knowledge.ts'
import { dispatch } from '../services/webhooks.ts'
import { cleanAttachments, saveUpload } from './uploads.ts'
import { contactInput, createContact } from './crm.ts'

function tenantByKey(key: any): Row {
  const t = get("SELECT * FROM tenants WHERE widget_key=? AND status<>'suspended'", String(key ?? ''))
  if (!t) throw notFound('Widget indisponível'); return t
}
function visitor(req: FastifyRequest) {
  const raw = String(req.headers['x-visitor'] ?? query(req).visitor ?? '')
  const v = raw && get("SELECT v.tenant_id,v.contact_id FROM visitors v JOIN tenants t ON t.id=v.tenant_id WHERE v.token_hash=? AND t.status<>'suspended'", sha(raw))
  if (!v) throw new HttpError(401, 'Visitante não reconhecido')
  const contact = get('SELECT * FROM contacts WHERE id=?', v.contact_id)!
  if (contact.blocked) throw new HttpError(403, 'Conversa indisponível')
  return { tenantId: v.tenant_id as number, contact, tenant: get('SELECT * FROM tenants WHERE id=?', v.tenant_id)! }
}
/** Mensagem proativa ainda sem resposta: fechada, mas nunca encerrada por alguém. */
const dormant = (c: Row) => c.state === 'closed' && !c.closed_at
const mine = (v: { tenantId: number; contact: Row }, convId: number) => { const c = getConversation(v.tenantId, convId); if (c.contact_id !== v.contact.id) throw notFound('Conversa não encontrada'); return c }
const PUBLIC_ARTICLE = "status='published' AND audience='public' AND kind='article'"

export default async function (app: FastifyInstance) {
  // Widget
  app.post('/api/widget/boot', async (req) => {
    rateLimit(`boot:${req.ip}`, 120, 60_000)
    const b = body(req); const t = tenantByKey(b.key); const s = json(t.settings, {} as Row); let raw = String(b.visitor ?? '')
    let v = raw ? get('SELECT contact_id FROM visitors WHERE token_hash=? AND tenant_id=?', sha(raw), t.id) : undefined
    if (!v) tx(() => {
      raw = token(24)
      const contactId = insert('contacts', { tenant_id: t.id, type: 'lead', browser: browserOf(req), created_at: now(), last_seen_at: now() })
      insert('visitors', { token_hash: sha(raw), tenant_id: t.id, contact_id: contactId, created_at: now() }); v = { contact_id: contactId }
      dispatch(t.id, 'contact.created', { id: contactId })
    })
    run('UPDATE contacts SET last_seen_at=?, sessions=sessions+1 WHERE id=?', now(), v!.contact_id)
    deliver(t, v!.contact_id)
    const contact = get('SELECT id,name,email FROM contacts WHERE id=?', v!.contact_id)!
    return {
      visitor: raw, contact, tenant: { name: t.name, slug: t.slug }, widget: s.widget ?? {}, open_now: isOpenNow(s), csat: s.csat?.enabled !== false,
      ai: features(t).ai_agent && s.ai?.enabled ? { name: s.ai.name, greeting: s.ai.greeting } : null,
      team: all('SELECT u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.tenant_id=? AND m.away=0 ORDER BY u.id LIMIT 3', t.id).map((u) => u.name.split(' ')[0]),
      articles: all(`SELECT id,title,description FROM articles WHERE tenant_id=? AND ${PUBLIC_ARTICLE} ORDER BY views DESC LIMIT 4`, t.id),
      news: all("SELECT k.id,k.name,k.subject,k.body,k.updated_at FROM campaigns k WHERE k.tenant_id=? AND k.type='news' AND k.status='live' ORDER BY k.updated_at DESC LIMIT 10", t.id),
      banner: get("SELECT k.id,k.body FROM campaigns k JOIN campaign_deliveries d ON d.campaign_id=k.id AND d.contact_id=? WHERE k.tenant_id=? AND k.type='banner' AND k.status='live' AND d.dismissed_at IS NULL ORDER BY k.id DESC LIMIT 1", contact.id, t.id) ?? null,
    }
  })
  /** Entrega mensagens proativas ativas que combinam com o contato, uma única vez por pessoa. */
  function deliver(t: Row, contactId: number) {
    if (!features(t).outbound) return
    const c = get('SELECT * FROM contacts WHERE id=?', contactId)!; if (c.unsubscribed || c.blocked) return
    const fits = (a: string) => a === 'all' || (a === 'users' && c.type === 'user') || (a === 'leads' && c.type === 'lead') || a === 'active' || (a === 'new' && Date.now() - Date.parse(c.created_at) < 7 * 864e5)
    for (const k of all("SELECT * FROM campaigns k WHERE tenant_id=? AND status='live' AND type<>'email' AND NOT EXISTS (SELECT 1 FROM campaign_deliveries WHERE campaign_id=k.id AND contact_id=?)", t.id, contactId)) {
      if (!fits(k.audience)) continue
      run('INSERT INTO campaign_deliveries (campaign_id,contact_id,sent_at) VALUES (?,?,?)', k.id, contactId, now())
      if (k.type === 'chat') {
        const conv = createConversation(t.id, { contactId, channel: 'chat', subject: k.subject })
        // Fica fora da fila até a pessoa responder.
        update('conversations', { id: conv.id }, { state: 'closed' })
        addPart(t.id, conv.id, { type: 'comment', actor: { type: 'bot' }, body: k.body.replaceAll('{{nome}}', c.name?.split(' ')[0] ?? 'tudo bem'), data: { campaign_id: k.id } })
      }
    }
  }
  app.get('/api/widget/events', (req, reply) => { const v = visitor(req); subscribe(`c:${v.contact.id}`, req, reply, undefined, { 'access-control-allow-origin': '*' }) })
  app.post('/api/widget/identify', async (req) => {
    const v = visitor(req); const b = body(req); const p: Row = {}
    if (b.name) p.name = str(b.name, 'nome', 100)
    // Um e-mail já cadastrado não é assumido: sem prova de identidade, isso exporia o histórico de outra pessoa.
    if (b.email) { const m = email(b.email); if (get('SELECT 1 FROM contacts WHERE tenant_id=? AND email=? AND id<>?', v.tenantId, m, v.contact.id)) update('contacts', { id: v.contact.id }, { custom: { ...json(v.contact.custom, {}), email_informado: m } }); else p.email = m }
    update('contacts', { id: v.contact.id }, p); return { ok: true }
  })
  app.get('/api/widget/conversations', async (req) => {
    const v = visitor(req)
    return all(`SELECT c.id,c.state,c.updated_at,p.body last_body,p.author_type,p.created_at last_at,CASE p.author_type WHEN 'user' THEN (SELECT name FROM users WHERE id=p.author_id) END author_name,(p.author_type<>'contact' AND (c.contact_read_at IS NULL OR c.contact_read_at<p.created_at)) unread
      FROM conversations c JOIN parts p ON p.id=(SELECT id FROM parts WHERE conversation_id=c.id AND type='comment' ORDER BY id DESC LIMIT 1) WHERE c.contact_id=? AND c.merged_into IS NULL ORDER BY p.created_at DESC`, v.contact.id).map((c) => ({ ...c, author_name: c.author_name?.split(' ')[0] ?? null }))
  })
  app.get('/api/widget/conversations/:id', async (req) => {
    const v = visitor(req); const c = mine(v, id(params(req).id))
    if (query(req).read === '1') {
      update('conversations', { id: c.id }, { contact_read_at: now() })
      run("UPDATE campaign_deliveries SET opened_at=coalesce(opened_at,?) WHERE contact_id=? AND campaign_id IN (SELECT json_extract(data,'$.campaign_id') FROM parts WHERE conversation_id=?)", now(), v.contact.id, c.id)
    }
    // Notas internas e eventos nunca saem daqui.
    return { id: c.id, state: dormant(c) ? 'open' : c.state, ai_status: c.ai_status, rating: c.rating, parts: all("SELECT p.id,p.author_type,p.body,p.data,p.attachments,p.created_at,(SELECT name FROM users WHERE id=p.author_id AND p.author_type='user') author_name FROM parts p WHERE conversation_id=? AND type='comment' AND json_extract(data,'$.deleted') IS NULL ORDER BY id", c.id).map((p) => { const d = json(p.data, {} as Row); return { ...p, author_name: p.author_name?.split(' ')[0] ?? null, data: { ai: d.ai, sources: d.sources }, attachments: json(p.attachments, []) } }) }
  })
  app.post('/api/widget/conversations', async (req) => {
    const v = visitor(req); rateLimit(`wconv:${v.contact.id}`, 10, 60 * 60_000); const b = body(req)
    const month = get('SELECT count(*) n FROM conversations WHERE tenant_id=? AND created_at>=?', v.tenantId, `${now().slice(0, 7)}-01`)!.n
    if (month >= limits(v.tenant).conversations) throw new HttpError(429, 'O atendimento está indisponível no momento. Tente mais tarde.')
    const text = str(b.body, 'mensagem', 5000); const c = createConversation(v.tenantId, { contactId: v.contact.id, channel: 'chat' })
    addPart(v.tenantId, c.id, { type: 'comment', actor: { type: 'contact', id: v.contact.id }, body: text }); return { id: c.id }
  })
  app.post('/api/widget/conversations/:id/messages', async (req) => {
    const v = visitor(req); rateLimit(`wmsg:${v.contact.id}`, 40, 60_000); const c = mine(v, id(params(req).id)); const b = body(req)
    const text = typeof b.body === 'string' ? b.body.slice(0, 5000) : ''
    addPart(v.tenantId, c.id, { type: 'comment', actor: { type: 'contact', id: v.contact.id }, body: text, attachments: cleanAttachments(v.tenantId, b.attachments) })
    run("UPDATE campaign_deliveries SET replied_at=coalesce(replied_at,?) WHERE contact_id=? AND campaign_id IN (SELECT json_extract(data,'$.campaign_id') FROM parts WHERE conversation_id=?)", now(), v.contact.id, c.id)
    return { ok: true }
  })
  app.post('/api/widget/conversations/:id/feedback', async (req) => {
    const v = visitor(req); const c = mine(v, id(params(req).id)); const b = body(req)
    if (b.rating !== undefined) rate(v.tenantId, c.id, Number(b.rating), optStr(b.comment, 'comentário', 1000), v.contact.id)
    else if (c.ai_status === 'active' && b.resolved === true) resolveByAi(v.tenantId, c.id)
    else if (c.ai_status === 'active' && b.resolved === false) escalate(c, 'Certo, vou chamar alguém da equipe para continuar com você.')
    return { ok: true }
  })
  app.post('/api/widget/uploads', { bodyLimit: 8 * 1024 * 1024 }, async (req) => { const v = visitor(req); rateLimit(`wup:${v.contact.id}`, 10, 60_000); return saveUpload(v.tenantId, body(req)) })
  app.post('/api/widget/banner/:id/dismiss', async (req) => { const v = visitor(req); run('UPDATE campaign_deliveries SET dismissed_at=? WHERE campaign_id=? AND contact_id=?', now(), id(params(req).id), v.contact.id); return { ok: true } })

  // Central de ajuda pública
  const hc = (slug: string) => { const t = get("SELECT * FROM tenants WHERE slug=? AND status<>'suspended'", slug); const s = json(t?.settings, {} as Row); if (!t || s.help_center?.enabled === false) throw notFound('Central de ajuda não encontrada'); return { t, s } }
  app.get('/api/help/:slug', async (req) => {
    const { t, s } = hc(params(req).slug); const q = query(req).q
    if (q) return { results: search(t.id, q, { limit: 10 }).filter((h) => h.article.kind === 'article').map((h) => ({ id: h.article.id, title: h.article.title, description: h.article.description, excerpt: h.excerpt.slice(0, 180) })) }
    return { name: t.name, title: s.help_center?.title, color: s.widget?.color, widget_key: t.widget_key, collections: all('SELECT id,name,description,icon FROM collections WHERE tenant_id=? ORDER BY position', t.id).map((c) => ({ ...c, articles: all(`SELECT id,title,description FROM articles WHERE collection_id=? AND ${PUBLIC_ARTICLE} ORDER BY title`, c.id) })).filter((c) => c.articles.length) }
  })
  app.get('/api/help/:slug/articles/:id', async (req) => {
    const { t } = hc(params(req).slug); const a = get(`SELECT a.id,a.title,a.description,a.body,a.updated_at,a.collection_id,c.name collection_name FROM articles a LEFT JOIN collections c ON c.id=a.collection_id WHERE a.id=? AND a.tenant_id=? AND ${PUBLIC_ARTICLE}`, id(params(req).id), t.id)
    if (!a) throw notFound('Artigo não encontrado'); run('UPDATE articles SET views=views+1 WHERE id=?', a.id); return a
  })
  app.post('/api/help/:slug/articles/:id/feedback', async (req) => { const { t } = hc(params(req).slug); rateLimit(`hcf:${req.ip}:${params(req).id}`, 3, 60 * 60_000); run(`UPDATE articles SET ${body(req).helpful ? 'helpful=helpful+1' : 'unhelpful=unhelpful+1'} WHERE id=? AND tenant_id=?`, id(params(req).id), t.id); return { ok: true } })

  // API pública com token
  const api = (req: FastifyRequest) => {
    const raw = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]; const k = raw && get("SELECT a.id,a.tenant_id FROM api_tokens a JOIN tenants t ON t.id=a.tenant_id WHERE a.token_hash=? AND t.status<>'suspended'", sha(raw))
    if (!k) throw new HttpError(401, 'Token inválido')
    if (!features(get('SELECT * FROM tenants WHERE id=?', k.tenant_id)!).api) throw new HttpError(403, 'API indisponível no plano atual')
    rateLimit(`api:${k.id}`, 300, 60_000); run('UPDATE api_tokens SET last_used_at=? WHERE id=?', now(), k.id); return k.tenant_id as number
  }
  app.get('/api/v1/contacts', async (req) => { const t = api(req); return { data: all('SELECT id,type,name,email,phone,created_at,last_seen_at FROM contacts WHERE tenant_id=? ORDER BY id LIMIT 100 OFFSET ?', t, Math.max(0, Number(query(req).offset) || 0)) } })
  app.post('/api/v1/contacts', async (req, reply) => { const cid = createContact(api(req), body(req)); reply.code(201); return { id: cid } })
  app.get('/api/v1/conversations', async (req) => { const t = api(req); return { data: all('SELECT id,number,contact_id,subject,channel,state,priority,assignee_id,team_id,created_at,updated_at FROM conversations WHERE tenant_id=? ORDER BY id DESC LIMIT 100 OFFSET ?', t, Math.max(0, Number(query(req).offset) || 0)) } })
  /** Porta de entrada para canais externos (e-mail, WhatsApp...): recebe a mensagem do cliente. */
  app.post('/api/v1/messages', async (req, reply) => {
    const t = api(req); const b = body(req); const mail = email(b.email); let c = get('SELECT * FROM contacts WHERE tenant_id=? AND email=?', t, mail)
    if (!c) c = { id: createContact(t, { ...contactInput(t, { name: b.name ?? mail, email: mail }, true) }) }
    const channel = oneOf(b.channel ?? 'api', ['email', 'whatsapp', 'instagram', 'phone', 'api'] as const, 'Canal')
    let conv: Row
    if (b.conversation_id) { conv = getConversation(t, id(b.conversation_id)); if (conv.contact_id !== c.id) throw bad('A conversa pertence a outro contato') } else conv = createConversation(t, { contactId: c.id, channel, subject: optStr(b.subject, 'assunto', 200) })
    const part = addPart(t, conv.id, { type: 'comment', actor: { type: 'contact', id: c.id }, body: str(b.body, 'mensagem', 20_000) }); reply.code(201); return { conversation_id: conv.id, part_id: part }
  })
}
function browserOf(req: FastifyRequest) { const ua = String(req.headers['user-agent'] ?? ''); return /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null }
