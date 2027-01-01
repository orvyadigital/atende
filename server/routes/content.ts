import type { FastifyInstance } from 'fastify'
import { all, get, insert, json, now, run, tx, update, type Row } from '../db.ts'
import { admin, agent, requireFeature } from '../lib/auth.ts'
import { bad, body, id, notFound, oneOf, optId, optStr, params, pick, query, rateLimit, str } from '../lib/http.ts'
import { answer, search } from '../services/knowledge.ts'
import { customerReply, generative } from '../services/llm.ts'
import { checkSteps, TRIGGERS } from '../services/automation.ts'

export default async function (app: FastifyInstance) {
  // Conhecimento
  app.get('/api/collections', async (req) => all(`SELECT c.*, (SELECT count(*) FROM articles WHERE collection_id=c.id) articles FROM collections c WHERE tenant_id=? ORDER BY position,name`, agent(req).tenantId))
  app.post('/api/collections', async (req) => { const c = agent(req); const b = body(req); return { id: insert('collections', { tenant_id: c.tenantId, name: str(b.name, 'nome', 80), description: optStr(b.description, 'descrição', 300), icon: optStr(b.icon, 'ícone', 8) ?? '📘', position: get('SELECT count(*) n FROM collections WHERE tenant_id=?', c.tenantId)!.n }) } })
  app.patch('/api/collections/:id', async (req) => { const c = agent(req); const b = body(req); const p = pick(b, ['description', 'icon']); if (b.name !== undefined) p.name = str(b.name, 'nome', 80); if (!update('collections', { id: id(params(req).id), tenant_id: c.tenantId }, p)) throw notFound(); return { ok: true } })
  app.delete('/api/collections/:id', async (req) => { const c = admin(req); if (!run('DELETE FROM collections WHERE id=? AND tenant_id=?', id(params(req).id), c.tenantId).changes) throw notFound(); return { ok: true } })

  app.get('/api/articles', async (req) => {
    const c = agent(req); const q = query(req)
    if (q.search) return search(c.tenantId, q.search, { internal: true, limit: 10 }).map((h) => ({ id: h.article.id, title: h.article.title, excerpt: h.excerpt, audience: h.article.audience }))
    return all(`SELECT a.id,a.title,a.description,a.status,a.audience,a.kind,a.ai_enabled,a.views,a.helpful,a.unhelpful,a.updated_at,a.collection_id,c.name collection_name,u.name author FROM articles a LEFT JOIN collections c ON c.id=a.collection_id LEFT JOIN users u ON u.id=a.author_id WHERE a.tenant_id=? ORDER BY a.updated_at DESC`, c.tenantId)
  })
  app.get('/api/articles/:id', async (req) => { const a = get('SELECT a.*,u.name author FROM articles a LEFT JOIN users u ON u.id=a.author_id WHERE a.id=? AND a.tenant_id=?', id(params(req).id), agent(req).tenantId); if (!a) throw notFound('Artigo não encontrado'); return a })
  const articleInput = (tenantId: number, b: Row) => {
    const p: Row = {}
    if (b.title !== undefined) p.title = str(b.title, 'título', 200)
    if (b.description !== undefined) p.description = optStr(b.description, 'descrição', 300)
    if (b.body !== undefined) p.body = String(b.body).slice(0, 200_000)
    if (b.status !== undefined) p.status = oneOf(b.status, ['draft', 'published'] as const, 'Status')
    if (b.audience !== undefined) p.audience = oneOf(b.audience, ['public', 'internal'] as const, 'Público')
    if (b.kind !== undefined) p.kind = oneOf(b.kind, ['article', 'snippet'] as const, 'Tipo')
    if (b.ai_enabled !== undefined) p.ai_enabled = b.ai_enabled ? 1 : 0
    if (b.collection_id !== undefined) { p.collection_id = optId(b.collection_id); if (p.collection_id && !get('SELECT 1 FROM collections WHERE id=? AND tenant_id=?', p.collection_id, tenantId)) throw notFound('Coleção não encontrada') }
    return p
  }
  app.post('/api/articles', async (req) => { const c = agent(req); const b = body(req); const p = articleInput(c.tenantId, { title: 'Artigo sem título', ...b }); return { id: insert('articles', { tenant_id: c.tenantId, ...p, author_id: c.userId, created_at: now(), updated_at: now() }) } })
  app.patch('/api/articles/:id', async (req) => {
    const c = agent(req); const aid = id(params(req).id); const cur = get('SELECT * FROM articles WHERE id=? AND tenant_id=?', aid, c.tenantId); if (!cur) throw notFound('Artigo não encontrado')
    const p = articleInput(c.tenantId, body(req))
    if ((p.status ?? cur.status) === 'published' && !(p.body ?? cur.body).trim()) throw bad('Escreva o conteúdo antes de publicar')
    update('articles', { id: aid }, { ...p, updated_at: now() }); return { ok: true }
  })
  app.delete('/api/articles/:id', async (req) => { const c = agent(req); if (!run('DELETE FROM articles WHERE id=? AND tenant_id=?', id(params(req).id), c.tenantId).changes) throw notFound(); return { ok: true } })

  // Agente IA: teste sem criar conversa.
  app.post('/api/ai/test', async (req) => {
    const c = agent(req); requireFeature(c, 'ai_agent'); const q = str(body(req).question, 'pergunta', 1000)
    const candidates = search(c.tenantId, q, { ai: true, limit: 3 }).map((h) => ({ id: h.article.id, title: h.article.title, coverage: Math.round(h.coverage * 100) }))
    if (generative(c.tenant)) {
      rateLimit(`aitest:${c.userId}`, 30, 60_000)
      try { const r = await customerReply(c.tenant, JSON.stringify({ de: 'cliente', texto: q }), q); return { generative: true, outcome: r.outcome, answer: { text: r.text, sources: r.sources }, candidates: [] } } catch (e) { req.log.error(e) }
    }
    const a = answer(c.tenantId, q)
    return { generative: false, outcome: a ? 'answer' : 'handoff', answer: a, candidates }
  })

  // Workflows
  const shape = (w: Row) => ({ ...w, steps: json(w.steps, []), channels: json(w.channels, []) })
  app.get('/api/workflows', async (req) => all('SELECT w.*, (SELECT count(*) FROM workflow_runs WHERE workflow_id=w.id AND status=\'failed\') failures FROM workflows w WHERE tenant_id=? ORDER BY position,id', agent(req).tenantId).map(shape))
  app.get('/api/workflows/:id', async (req) => { const w = get('SELECT * FROM workflows WHERE id=? AND tenant_id=?', id(params(req).id), agent(req).tenantId); if (!w) throw notFound('Workflow não encontrado'); return shape(w) })
  const workflowInput = (b: Row, cur?: Row) => {
    const p: Row = {}
    if (b.name !== undefined) p.name = str(b.name, 'nome', 100)
    if (b.trigger !== undefined) p.trigger = oneOf(b.trigger, TRIGGERS, 'Gatilho')
    if (b.audience !== undefined) p.audience = oneOf(b.audience, ['all', 'user', 'lead'] as const, 'Público')
    if (b.channels !== undefined) p.channels = Array.isArray(b.channels) ? b.channels.map(String).slice(0, 10) : []
    if (b.status !== undefined) p.status = oneOf(b.status, ['draft', 'live', 'paused'] as const, 'Status')
    const steps = b.steps ?? json(cur?.steps, [])
    checkSteps(steps, (p.status ?? cur?.status) === 'live')
    if ((p.status ?? cur?.status) === 'live' && !steps.length) throw bad('Adicione pelo menos uma etapa antes de ativar')
    if (b.steps !== undefined) p.steps = JSON.stringify(steps)
    return p
  }
  app.post('/api/workflows', async (req) => { const c = admin(req); requireFeature(c, 'workflows'); const b = body(req); return { id: insert('workflows', { tenant_id: c.tenantId, name: 'Workflow sem título', trigger: 'first_message', ...workflowInput({ ...b, status: 'draft' }), created_at: now(), updated_at: now() }) } })
  app.patch('/api/workflows/:id', async (req) => {
    const c = admin(req); requireFeature(c, 'workflows'); const wid = id(params(req).id); const cur = get('SELECT * FROM workflows WHERE id=? AND tenant_id=?', wid, c.tenantId); if (!cur) throw notFound()
    update('workflows', { id: wid }, { ...workflowInput(body(req), cur), updated_at: now() }); return { ok: true }
  })
  app.delete('/api/workflows/:id', async (req) => { const c = admin(req); if (!run('DELETE FROM workflows WHERE id=? AND tenant_id=?', id(params(req).id), c.tenantId).changes) throw notFound(); return { ok: true } })

  // Saídas
  const stats = `(SELECT count(*) FROM campaign_deliveries WHERE campaign_id=c.id) sent,(SELECT count(*) FROM campaign_deliveries WHERE campaign_id=c.id AND opened_at IS NOT NULL) opened,(SELECT count(*) FROM campaign_deliveries WHERE campaign_id=c.id AND replied_at IS NOT NULL) replied`
  const AUD = ['all', 'users', 'leads', 'active', 'new'] as const
  app.get('/api/campaigns', async (req) => all(`SELECT c.*,${stats} FROM campaigns c WHERE tenant_id=? ORDER BY updated_at DESC`, agent(req).tenantId))
  app.get('/api/campaigns/:id', async (req) => { const r = get(`SELECT c.*,${stats} FROM campaigns c WHERE id=? AND tenant_id=?`, id(params(req).id), agent(req).tenantId); if (!r) throw notFound('Mensagem não encontrada'); return r })
  const campaignInput = (b: Row, cur?: Row) => {
    const p: Row = {}
    if (b.name !== undefined) p.name = str(b.name, 'nome', 100)
    if (b.type !== undefined) p.type = oneOf(b.type, ['chat', 'email', 'banner', 'news'] as const, 'Tipo')
    if (b.subject !== undefined) p.subject = optStr(b.subject, 'assunto', 200)
    if (b.body !== undefined) p.body = String(b.body).slice(0, 20_000)
    if (b.audience !== undefined) p.audience = oneOf(b.audience, AUD, 'Público')
    if (b.status !== undefined) p.status = oneOf(b.status, ['draft', 'live', 'paused'] as const, 'Status')
    if (p.status === 'live') {
      if (!(p.body ?? cur?.body)?.trim()) throw bad('Escreva a mensagem antes de ativar')
      if ((p.type ?? cur?.type) === 'email') throw bad('O Atende ainda não envia campanhas por e-mail. Use chat, banner ou notícia.')
    }
    return p
  }
  app.post('/api/campaigns', async (req) => { const c = admin(req); requireFeature(c, 'outbound'); return { id: insert('campaigns', { tenant_id: c.tenantId, name: 'Mensagem sem título', ...campaignInput({ ...body(req), status: 'draft' }), created_by: c.userId, created_at: now(), updated_at: now() }) } })
  app.patch('/api/campaigns/:id', async (req) => { const c = admin(req); requireFeature(c, 'outbound'); const k = id(params(req).id); const cur = get('SELECT * FROM campaigns WHERE id=? AND tenant_id=?', k, c.tenantId); if (!cur) throw notFound(); update('campaigns', { id: k }, { ...campaignInput(body(req), cur), updated_at: now() }); return { ok: true } })
  app.delete('/api/campaigns/:id', async (req) => { const c = admin(req); if (!run('DELETE FROM campaigns WHERE id=? AND tenant_id=?', id(params(req).id), c.tenantId).changes) throw notFound(); return { ok: true } })

  // Força de trabalho
  app.get('/api/shifts', async (req) => { const c = agent(req); const q = query(req); requireFeature(c, 'workforce'); return all('SELECT s.*,u.name FROM shifts s JOIN users u ON u.id=s.user_id WHERE s.tenant_id=? AND s.starts_at<? AND s.ends_at>? ORDER BY s.starts_at', c.tenantId, q.to ?? '9999', q.from ?? '') })
  app.post('/api/shifts', async (req) => {
    const c = admin(req); requireFeature(c, 'workforce'); const b = body(req); const u = id(b.user_id)
    if (!get('SELECT 1 FROM memberships WHERE user_id=? AND tenant_id=?', u, c.tenantId)) throw notFound('Membro não encontrado')
    const s = Date.parse(b.starts_at), e = Date.parse(b.ends_at)
    if (!(s < e) || e - s > 864e5) throw bad('O fim precisa ser depois do início, em até 24 horas')
    const from = new Date(s).toISOString(), to = new Date(e).toISOString()
    if (get('SELECT 1 FROM shifts WHERE tenant_id=? AND user_id=? AND starts_at<? AND ends_at>?', c.tenantId, u, to, from)) throw bad('Este membro já tem uma atividade nesse horário')
    return { id: insert('shifts', { tenant_id: c.tenantId, user_id: u, activity: oneOf(b.activity, ['chat', 'email', 'phone', 'break', 'training'] as const, 'Atividade'), starts_at: from, ends_at: to }) }
  })
  app.delete('/api/shifts/:id', async (req) => { const c = admin(req); if (!run('DELETE FROM shifts WHERE id=? AND tenant_id=?', id(params(req).id), c.tenantId).changes) throw notFound(); return { ok: true } })
}
