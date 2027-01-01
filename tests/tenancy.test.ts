import { test } from 'node:test'
import assert from 'node:assert/strict'
import { app, client, login, tenant } from './helpers.ts'
import { all, get } from '../server/db.ts'

const admin = await login('beatriz@orvalho.example')
const agent = await login('rafael@orvalho.example')
const superA = await login('super@atende.example')
const nimbus = tenant('nimbus-contabil'), orvalho = tenant('orvalho-cafe')
const foreign = (table: string) => get(`SELECT id FROM ${table} WHERE tenant_id=? ORDER BY id LIMIT 1`, nimbus.id)!.id

test('sem sessão, nada é acessível', async () => {
  for (const u of ['/api/me', '/api/bootstrap', '/api/conversations', '/api/contacts', '/api/reports', '/api/admin/tenants', '/api/admin/overview']) assert.equal((await client().get(u)).status, 401, u)
})
test('listas trazem só dados do próprio tenant', async () => {
  const ids = new Set(all('SELECT id FROM conversations WHERE tenant_id=?', orvalho.id).map((r) => r.id))
  const r = await admin.get('/api/conversations?view=all&state=any')
  assert.ok(r.body.items.length > 0 && r.body.items.every((c: any) => ids.has(c.id)))
})
test('ids de outro tenant devolvem 404 em leitura e escrita', async () => {
  const c = foreign('conversations')
  const calls = [
    admin.get(`/api/conversations/${c}`), admin.post(`/api/conversations/${c}/parts`, { body: 'x' }), admin.post(`/api/conversations/${c}/actions`, { action: 'close' }), admin.post(`/api/conversations/${c}/actions`, { action: 'spam', on: true }),
    admin.post(`/api/conversations/${c}/actions`, { action: 'follow', on: true }), admin.post(`/api/conversations/${c}/typing`), admin.post('/api/conversations/bulk', { ids: [c], action: 'close' }),
    admin.get(`/api/contacts/${foreign('contacts')}`), admin.patch(`/api/contacts/${foreign('contacts')}`, { name: 'x' }), admin.del(`/api/contacts/${foreign('contacts')}`), admin.post(`/api/contacts/${foreign('contacts')}/notes`, { body: 'x' }),
    admin.get(`/api/articles/${foreign('articles')}`), admin.patch(`/api/articles/${foreign('articles')}`, { title: 'x' }), admin.del(`/api/articles/${foreign('articles')}`), admin.get(`/api/workflows/${foreign('workflows')}`), admin.patch(`/api/workflows/${foreign('workflows')}`, { name: 'x' }),
    admin.get(`/api/campaigns/${foreign('campaigns')}`), admin.patch(`/api/teams/${foreign('teams')}`, { name: 'x' }), admin.del(`/api/tags/${foreign('tags')}`), admin.patch(`/api/macros/${foreign('macros')}`, { name: 'x' }), admin.del(`/api/slas/${foreign('sla_policies')}`), admin.get(`/api/conversations?view=view:${foreign('views')}`),
    admin.post('/api/conversations', { contact_id: foreign('contacts'), body: 'x' }),
  ]
  for (const [i, p] of calls.entries()) assert.equal((await p).status, 404, `chamada ${i}`)
})
test('referências cruzadas em campos também são barradas', async () => {
  const own = get('SELECT id FROM conversations WHERE tenant_id=? LIMIT 1', orvalho.id)!.id
  for (const a of [{ action: 'assign', team_id: foreign('teams') }, { action: 'tag', tag_id: foreign('tags') }, { action: 'sla', sla_id: foreign('sla_policies') }, { action: 'ticket', type_id: foreign('ticket_types') }, { action: 'merge', into_id: foreign('conversations') }])
    assert.equal((await admin.post(`/api/conversations/${own}/actions`, a)).status, 404, a.action)
  const outsider = get("SELECT id FROM users WHERE email='patricia@nimbus.example'")!.id
  assert.equal((await admin.post(`/api/conversations/${own}/actions`, { action: 'assign', user_id: outsider })).status, 404)
  assert.equal((await admin.patch(`/api/contacts/${get('SELECT id FROM contacts WHERE tenant_id=?', orvalho.id)!.id}`, { company_id: foreign('companies') })).status, 404)
})
test('agente não altera configurações nem acessa o Console', async () => {
  assert.equal((await agent.get('/api/conversations?view=all')).status, 200)
  for (const p of [agent.post('/api/members', { name: 'X', email: 'x@x.co' }), agent.patch('/api/settings', { name: 'x' }), agent.post('/api/teams', { name: 'x' }), agent.post('/api/workflows', { name: 'x' }), agent.get('/api/webhooks'), agent.get('/api/admin/tenants'), admin.get('/api/admin/tenants'), admin.post('/api/admin/users', { role: 'super' })]) assert.equal((await p).status, 403)
})
test('troca de área de trabalho só entre as próprias', async () => {
  const b = await login('beatriz@orvalho.example')
  assert.equal((await b.post('/api/me/workspace', { tenant_id: nimbus.id })).status, 200)
  await b.post('/api/me/stop-impersonating') // sem impersonar, não muda nada
  const me = (await b.get('/api/me')).body
  assert.equal(me.tenant.id, nimbus.id); assert.equal(me.role, 'agent')
  assert.equal((await b.patch('/api/settings', { name: 'x' })).status, 403)
  assert.equal((await b.post('/api/me/workspace', { tenant_id: tenant('clinica-vitta').id })).status, 403)
})
test('impersonate entra, registra em auditoria e sai', async () => {
  assert.equal((await superA.get('/api/conversations')).status, 403)
  await superA.post(`/api/admin/tenants/${orvalho.id}/impersonate`)
  const me = (await superA.get('/api/me')).body
  assert.equal(me.impersonating, true); assert.equal(me.tenant.id, orvalho.id)
  assert.ok(get("SELECT 1 FROM audit_logs WHERE action='tenant.impersonate_start' AND tenant_id=?", orvalho.id))
  const free = get("SELECT id FROM conversations WHERE tenant_id=? AND state='open' AND assignee_id IS NULL", orvalho.id)!.id
  assert.equal((await superA.post(`/api/conversations/${free}/parts`, { body: 'Oi' })).status, 200)
  assert.equal(get('SELECT assignee_id FROM conversations WHERE id=?', free)!.assignee_id, null)
  await superA.post('/api/me/stop-impersonating')
  assert.equal((await superA.get('/api/me')).body.tenant, null)
})
test('suspender bloqueia membros, widget e central; reativar libera', async () => {
  const j = await login('juliana@vitta.example'); const v = tenant('clinica-vitta')
  await superA.patch(`/api/admin/tenants/${v.id}`, { status: 'suspended' })
  assert.equal((await j.get('/api/conversations')).status, 403)
  assert.equal((await client().post('/api/widget/boot', { key: v.widget_key })).status, 404)
  assert.equal((await client().get(`/api/help/${v.slug}`)).status, 404)
  await assert.rejects(login('juliana@vitta.example'))
  await superA.patch(`/api/admin/tenants/${v.id}`, { status: 'active' })
  assert.equal((await j.get('/api/conversations')).status, 200)
})
test('limite de assentos, último admin e flags do plano', async () => {
  const v = tenant('clinica-vitta'); const j = await login('juliana@vitta.example')
  assert.equal((await j.post('/api/members', { name: 'Terceira', email: 'terceira@vitta.example' })).status, 200)
  assert.match((await j.post('/api/members', { name: 'Quarta', email: 'quarta@vitta.example' })).body.error, /assentos/)
  assert.match((await j.del(`/api/members/${get("SELECT id FROM users WHERE email='juliana@vitta.example'")!.id}`)).body.error, /administrador/)
  assert.equal((await j.post('/api/workflows', { name: 'x' })).status, 403)
  await superA.patch(`/api/admin/tenants/${v.id}`, { feature_flags: { workflows: true } })
  assert.equal((await j.post('/api/workflows', { name: 'x' })).status, 200)
})
test('usuário novo recebe senha temporária e precisa trocar', async () => {
  const r = await superA.post('/api/admin/users', { name: 'Nova Pessoa', email: 'nova@orvalho.example', role: 'agent', tenant_id: orvalho.id })
  const n = await login('nova@orvalho.example', r.body.password)
  assert.equal((await n.get('/api/conversations')).status, 403)
  assert.equal((await n.post('/api/me/password', { current: r.body.password, next: 'curta' })).status, 400)
  assert.equal((await n.post('/api/me/password', { current: r.body.password, next: 'senha-bem-maior' })).status, 200)
  assert.equal((await n.get('/api/conversations')).status, 200)
})
test('requisição de outra origem é recusada', async () => {
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: {}, headers: { origin: 'https://malicioso.example', host: 'localhost' } })
  assert.equal(r.statusCode, 403)
})
