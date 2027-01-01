import { test } from 'node:test'
import assert from 'node:assert/strict'
import { client, login, tenant } from './helpers.ts'
import { all, get, run } from '../server/db.ts'
import { tick } from '../server/services/automation.ts'
import { answer } from '../server/services/knowledge.ts'

const admin = await login('beatriz@orvalho.example'); const t = tenant('orvalho-cafe')
const boot = async (key = t.widget_key, visitor?: string) => { const r = await client().post('/api/widget/boot', { key, visitor }); const h = { 'x-visitor': r.body.visitor }; return { ...r.body, get: (u: string) => client().get(u, h), post: (u: string, b?: any) => client().post(u, b, h) } }
const newConv = async () => { const contact = get('SELECT id FROM contacts WHERE tenant_id=? LIMIT 1', t.id)!.id; return (await admin.post('/api/conversations', { contact_id: contact, body: 'Olá' })).body.id as number }
const act = (id: number, b: any) => admin.post(`/api/conversations/${id}/actions`, b)
const read = async (id: number) => (await admin.get(`/api/conversations/${id}`)).body

test('ciclo de vida: adiar, acordar, fechar e reabrir', async () => {
  const id = await newConv()
  assert.equal((await act(id, { action: 'snooze', until: '2020-01-01' })).status, 400)
  await act(id, { action: 'snooze', until: new Date(Date.now() + 60_000).toISOString() }); assert.equal((await read(id)).state, 'snoozed')
  tick(new Date(Date.now() + 120_000).toISOString()); assert.equal((await read(id)).state, 'open')
  await act(id, { action: 'close' }); assert.ok((await read(id)).closed_at)
  await act(id, { action: 'open' }); const c = await read(id); assert.equal(c.state, 'open'); assert.equal(c.reopened_count, 1)
  assert.deepEqual(c.parts.filter((p: any) => p.event === 'state').map((p: any) => p.data.to), ['snoozed', 'open', 'closed', 'open'])
})
test('nota interna e eventos nunca chegam ao visitante', async () => {
  const v = await boot(); const { body } = await v.post('/api/widget/conversations', { body: 'Quero falar com um atendente' })
  await admin.post(`/api/conversations/${body.id}/parts`, { type: 'note', body: 'SEGREDO interno', mentions: [get("SELECT id FROM users WHERE email='rafael@orvalho.example'")!.id] })
  const seen = await v.get(`/api/widget/conversations/${body.id}`)
  assert.ok(!JSON.stringify(seen.body).includes('SEGREDO')); assert.ok(seen.body.parts.every((p: any) => ['contact', 'bot', 'user'].includes(p.author_type)))
  const rafa = await login('rafael@orvalho.example'); assert.ok((await rafa.get('/api/conversations?view=mentions&state=any')).body.items.some((c: any) => c.id === body.id))
})
test('visitante não lê conversa de outro visitante', async () => {
  const a = await boot(), b = await boot(); const { body } = await a.post('/api/widget/conversations', { body: 'Oi, tudo certo?' })
  assert.equal((await b.get(`/api/widget/conversations/${body.id}`)).status, 404)
  assert.equal((await b.post(`/api/widget/conversations/${body.id}/messages`, { body: 'x' })).status, 404)
  assert.equal((await client().get('/api/widget/conversations')).status, 401)
})
test('Agente IA responde pela base e resolve; pergunta sem base é transferida', async () => {
  const v = await boot(); const a = (await v.post('/api/widget/conversations', { body: 'Como faço para cancelar minha assinatura?' })).body.id
  let c = await read(a); assert.equal(c.ai_status, 'active'); const reply = c.parts.find((p: any) => p.author_type === 'bot'); assert.match(reply.body, /cancelar/i); assert.ok(reply.data.sources.length)
  assert.equal(c.sla_due_at, null); assert.equal(c.waiting_since, null); assert.match(reply.body, /Minha conta > Assinatura/)
  const h = (await v.post('/api/widget/conversations', { body: 'Como cancelo a assinatura?' })).body.id; await v.post(`/api/widget/conversations/${h}/feedback`, { resolved: false }); const e = await read(h); assert.equal(e.ai_status, 'escalated'); assert.ok(e.waiting_since && e.sla_due_at)
  await v.post(`/api/widget/conversations/${a}/feedback`, { resolved: true }); c = await read(a); assert.equal(c.ai_status, 'resolved'); assert.equal(c.state, 'closed')
  const b = (await v.post('/api/widget/conversations', { body: 'Vocês patrocinam campeonato de xadrez?' })).body.id
  c = await read(b); assert.equal(c.ai_status, 'escalated'); assert.equal(c.state, 'open'); assert.ok(c.team_id)
})
test('artigos internos ficam fora da resposta ao cliente', () => {
  assert.equal(answer(t.id, 'política de cortesia desconto reenvio atraso')?.sources.some((s) => s.audience === 'internal') ?? false, false)
  assert.ok(answer(t.id, 'política de cortesia desconto reenvio atraso', true)?.sources.some((s) => s.audience === 'internal'))
})
test('workflow com ramificação prioriza mensagem urgente', async () => {
  const v = await boot(); const id = (await v.post('/api/widget/conversations', { body: 'URGENTE: preciso resolver hoje' })).body.id; const c = await read(id)
  assert.equal(c.priority, 3); assert.ok(c.team_id && c.assignee_id); assert.ok(c.sla && c.sla_due_at); assert.equal(c.ai_status, 'none')
})
test('workflow com espera pausa e retoma', async () => {
  const w = (await admin.post('/api/workflows', { name: 'Espera', trigger: 'note_added', steps: [{ id: '1', type: 'wait', minutes: 5 }, { id: '2', type: 'priority' }] })).body.id
  assert.equal((await admin.patch(`/api/workflows/${w}`, { status: 'live' })).status, 200)
  const id = await newConv(); await admin.post(`/api/conversations/${id}/parts`, { type: 'note', body: 'x' }); assert.equal((await read(id)).priority, 0)
  tick(new Date(Date.now() + 6 * 60_000).toISOString()); assert.equal((await read(id)).priority, 3); await admin.del(`/api/workflows/${w}`)
})
test('workflow incompleto não ativa', async () => {
  const w = (await admin.post('/api/workflows', { name: 'Vazio', steps: [] })).body.id; assert.equal((await admin.patch(`/api/workflows/${w}`, { status: 'live' })).status, 400)
  assert.equal((await admin.patch(`/api/workflows/${w}`, { steps: [{ type: 'message', body: '' }], status: 'live' })).status, 400); assert.equal((await admin.patch(`/api/workflows/${w}`, { steps: [{ type: 'apagar_tudo' }] })).status, 400)
})
test('SLA estoura no prazo e a resposta zera o relógio', async () => {
  const v = await boot(); const id = (await v.post('/api/widget/conversations', { body: 'urgente, me ajudem' })).body.id
  tick(new Date(Date.now() + 90 * 60_000).toISOString()); assert.equal((await read(id)).sla_breached, 1)
  await admin.post(`/api/conversations/${id}/parts`, { body: 'Oi!' }); const c = await read(id); assert.equal(c.sla_due_at, null); assert.equal(c.waiting_since, null)
})
test('cliente que responde reabre a conversa', async () => {
  const v = await boot(); const id = (await v.post('/api/widget/conversations', { body: 'quero um atendente' })).body.id
  await act(id, { action: 'close' }); await v.post(`/api/widget/conversations/${id}/messages`, { body: 'Voltei' }); assert.equal((await read(id)).state, 'open')
})
test('distribuição balanceada ignora ausentes', async () => {
  const team = get("SELECT id FROM teams WHERE tenant_id=? AND assignment='balanced'", t.id)!.id; const m = all('SELECT user_id FROM team_members WHERE team_id=?', team).map((x) => x.user_id)
  run('UPDATE memberships SET away=1 WHERE tenant_id=? AND user_id=?', t.id, m[0]); const id = await newConv(); await act(id, { action: 'assign', team_id: team, }); assert.equal((await read(id)).assignee_id, m[1]); run('UPDATE memberships SET away=0 WHERE tenant_id=?', t.id)
})
test('mesclar move as mensagens; macro aplica ações', async () => {
  const a = await newConv(), b = await newConv(); assert.equal((await act(a, { action: 'merge', into_id: b })).status, 200)
  assert.equal((await read(b)).parts.filter((p: any) => p.type === 'comment').length, 2); assert.equal((await read(a)).merged_into, b)
  const macro = get("SELECT id FROM macros WHERE tenant_id=? AND name='Pedido atrasado'", t.id)!.id; const r = await admin.post(`/api/conversations/${b}/macro`, { macro_id: macro }); assert.ok(!r.body.body.includes('{{')); assert.equal((await read(b)).priority, 3)
})
test('campanha é entregue uma vez por pessoa', async () => {
  const v = await boot(); const n = () => get("SELECT count(*) n FROM campaign_deliveries WHERE contact_id=?", v.contact.id)!.n; const first = n(); assert.ok(first > 0); await boot(t.widget_key, v.visitor); assert.equal(n(), first)
})
test('mensagem proativa só entra na Inbox quando a pessoa responde', async () => {
  const v = await boot(); const c = (await v.get('/api/widget/conversations')).body[0]; const seen = async () => (await admin.get('/api/conversations?view=all&state=any&sort=created')).body.items.some((x: any) => x.id === c.id)
  assert.equal(await seen(), false); assert.equal((await v.get(`/api/widget/conversations/${c.id}`)).body.state, 'open')
  await v.post(`/api/widget/conversations/${c.id}/messages`, { body: 'Tenho uma dúvida' }); assert.equal(await seen(), true); assert.equal((await read(c.id)).reopened_count, 0)
})
test('a IA entende variações da mesma palavra', () => {
  for (const q of ['Como pauso minha assinatura?', 'quero pausar a assinatura', 'cancelamento da assinatura', 'meu café veio errado', 'quais as formas de pagamento']) assert.ok(answer(t.id, q), q)
  for (const q of ['vocês contratam motorista?', 'qual a capital da França']) assert.equal(answer(t.id, q), null, q)
})
test('e-mail já cadastrado não é assumido pelo widget', async () => {
  const known = get('SELECT email FROM contacts WHERE tenant_id=? AND email IS NOT NULL', t.id)!.email; const v = await boot(); await v.post('/api/widget/identify', { name: 'Impostor', email: known }); assert.equal(get('SELECT email FROM contacts WHERE id=?', v.contact.id)!.email, null)
})
test('API pública exige token e respeita o tenant', async () => {
  assert.equal((await client().get('/api/v1/contacts')).status, 401); const { body } = await admin.post('/api/api-tokens', { name: 'Teste' }); const h = { authorization: `Bearer ${body.token}` }
  const list = (await client().get('/api/v1/contacts', h)).body.data; const own = new Set(all('SELECT id FROM contacts WHERE tenant_id=?', t.id).map((c) => c.id)); assert.ok(list.length && list.every((c: any) => own.has(c.id)))
  const m = await client().post('/api/v1/messages', { email: 'novo@correio.example', name: 'Novo', channel: 'email', subject: 'Oi', body: 'Mensagem por e-mail' }, h); assert.equal(m.status, 201); assert.equal((await read(m.body.conversation_id)).channel, 'email')
})
test('webhook recusa endereço interno; upload recusa HTML', async () => {
  for (const url of ['http://127.0.0.1:3000/x', 'http://169.254.169.254/', 'http://[::1]/', 'file:///etc/passwd']) assert.equal((await admin.post('/api/webhooks', { url, topics: ['message.created'] })).status, 400, url)
  assert.equal((await admin.post('/api/uploads', { name: 'a.html', type: 'text/html', data: 'PGI+' })).status, 400)
})
test('relatórios e operador respondem com dados', async () => {
  const r = (await admin.get('/api/reports?days=28')).body; assert.equal(r.series.length, 28); assert.ok(r.now.new > 0 && r.channels.length)
  assert.equal(r.series.reduce((s: number, d: any) => s + d.new, 0), r.now.new); assert.match((await admin.post('/api/operator', { question: 'Quantas conversas abertas?' })).body.text, /abertas/)
})
