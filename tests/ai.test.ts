// Usa o SDK de verdade contra um servidor local que imita a API da Anthropic.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'

const calls: any[] = []; let next: (body: any) => any = () => ({}); let delay = 0
const fake = createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c
  const send = (code: number, b: any) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)) }
  if (req.url?.startsWith('/v1/models/')) return send(200, { type: 'model', id: 'claude-opus-5-6', display_name: 'x', created_at: '2026-01-01T00:00:00Z' })
  const body = JSON.parse(raw); calls.push({ body, headers: req.headers, url: req.url })
  const r = next(body); if (delay) await new Promise((o) => setTimeout(o, delay))
  if (r.status) return send(r.status, { type: 'error', error: { type: 'api_error', message: 'falhou' } })
  send(200, { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason: r.stop ?? 'end_turn', stop_sequence: null, content: r.stop === 'refusal' ? [] : [{ type: 'text', text: JSON.stringify(r) }], usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 } })
})
await new Promise<void>((o) => fake.listen(0, '127.0.0.1', o))
process.env.ATENDE_AI = 'on'; process.env.ANTHROPIC_API_KEY = 'chave-falsa-de-teste'; process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(fake.address() as any).port}`
const { client, login, tenant } = await import('./helpers.ts'); const { get, run } = await import('../server/db.ts'); const { aiUsed } = await import('../server/services/llm.ts'); const { connectAll } = await import('../server/services/integrations/index.ts')
after(() => fake.close())

const admin = await login('beatriz@orvalho.example'); const t = tenant('orvalho-cafe')
const boot = async () => { const r = await client().post('/api/widget/boot', { key: t.widget_key }); const h = { 'x-visitor': r.body.visitor }; return { get: (u: string) => client().get(u, h), post: (u: string, b?: any) => client().post(u, b, h) } }
const read = async (id: number) => (await admin.get(`/api/conversations/${id}`)).body
const until = async (fn: () => Promise<boolean>) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await new Promise((o) => setTimeout(o, 20)) } assert.fail('tempo esgotado') }
const say = async (v: any, body: string) => (await v.post('/api/widget/conversations', { body })).body.id as number
const bots = (c: any) => c.parts.filter((p: any) => p.author_type === 'bot' && p.type === 'comment')
const cancel = get("SELECT id FROM articles WHERE tenant_id=? AND title LIKE 'Como cancelar%'", t.id)!.id

test('conecta e envia o pedido no formato esperado, só com artigos públicos', async () => {
  await connectAll(); assert.equal((await admin.get('/api/me')).body.tenant.generative, true)
  next = () => ({ outcome: 'answer', reply: 'Vá em **Minha conta** e cancele quando quiser.', source_ids: [cancel, 999999] })
  const v = await boot(); const id = await say(v, 'não quero mais receber café todo mês'); await until(async () => bots(await read(id)).length === 1)
  const c = await read(id); assert.equal(c.ai_status, 'active'); assert.equal(c.waiting_since, null); assert.deepEqual(bots(c)[0].data.sources.map((s: any) => s.id), [cancel])
  const { body, headers } = calls.at(-1); const sys = JSON.stringify(body.system)
  assert.equal(body.model, 'claude-opus-5-6'); assert.equal(body.fallbacks, 'default'); assert.match(String(headers['anthropic-beta']), /server-side-fallback-2026-07-01/); assert.equal(body.output_config.effort, 'low'); assert.equal(body.output_config.format.type, 'json_schema'); assert.ok(body.system[0].cache_control); assert.equal(body.thinking, undefined); assert.equal(body.temperature, undefined)
  assert.match(sys, /Como cancelar a assinatura/); assert.ok(!sys.includes('Política de cortesia') && !sys.includes('Horário de atendimento em feriados')); assert.ok(!sys.includes('certificado digital'))
  const seen = (await v.get(`/api/widget/conversations/${id}`)).body.parts.at(-1); assert.match(seen.body, /Minha conta/)
})
test('transfere, resolve e registra o uso', async () => {
  next = () => ({ outcome: 'handoff', reply: 'Vou chamar a equipe para ver seu pedido.', source_ids: [] }); const v = await boot(); const a = await say(v, 'cadê meu pedido 123?'); await until(async () => (await read(a)).ai_status === 'escalated'); let c = await read(a); assert.ok(c.team_id && c.waiting_since && c.sla_due_at)
  next = () => ({ outcome: 'resolved', reply: 'Que bom!', source_ids: [] }); const b = await say(v, 'deu certo'); await until(async () => (await read(b)).ai_status === 'resolved'); assert.equal((await read(b)).state, 'closed')
  const u = get('SELECT * FROM ai_usage WHERE tenant_id=? ORDER BY id DESC', t.id)!; assert.equal(u.ok, 1); assert.ok(Math.abs(u.cost_usd - (100 * 4 + 50 * 20 + 1000 * 0.2) / 1e6) < 1e-9)
})
test('falha, recusa e resposta cortada caem na busca por palavras', async () => {
  for (const r of [{ status: 500 }, { stop: 'refusal' }, { stop: 'max_tokens', outcome: 'answer', reply: 'x', source_ids: [] }]) { next = () => r; const v = await boot(); const id = await say(v, 'Como cancelo a assinatura?'); await until(async () => bots(await read(id)).length === 1); const p = bots(await read(id))[0]; assert.match(p.body, /cancelar/i); assert.equal(p.data.generative, undefined) }
})
test('quem assume antes da resposta fica com a conversa; mensagem nova substitui a anterior', async () => {
  delay = 250; next = () => ({ outcome: 'answer', reply: 'Atrasada', source_ids: [] }); const v = await boot(); const a = await say(v, 'oi'); await admin.post(`/api/conversations/${a}/parts`, { body: 'Oi, sou a Beatriz' }); await new Promise((o) => setTimeout(o, 450)); assert.equal(bots(await read(a)).length, 0)
  let n = 0; next = () => ({ outcome: 'answer', reply: `Resposta ${++n}`, source_ids: [] }); const b = await say(v, 'primeira'); await v.post(`/api/widget/conversations/${b}/messages`, { body: 'segunda' }); await new Promise((o) => setTimeout(o, 500)); const r = bots(await read(b)); delay = 0; assert.equal(r.length, 1); assert.equal(r[0].body, 'Resposta 2')
})
test('copiloto, redação e operador usam o modelo; notas e artigos internos só para a equipe', async () => {
  next = () => ({ text: 'Resposta do modelo', source_ids: [cancel] }); const id = get("SELECT conversation_id id FROM parts WHERE tenant_id=? AND type='note' LIMIT 1", t.id)!.id
  const r = (await admin.post('/api/copilot', { question: 'O que faço?', conversation_id: id })).body; assert.equal(r.text, 'Resposta do modelo'); const sent = JSON.stringify(calls.at(-1).body); assert.match(sent, /Política de cortesia/); assert.match(sent, /nota interna de/)
  assert.equal((await admin.post('/api/ai/rewrite', { text: 'oi td bem', mode: 'improve' })).body.text, 'Resposta do modelo'); assert.equal((await admin.post('/api/ai/rewrite', { text: 'x', mode: 'apagar' })).status, 400)
  assert.equal((await admin.post('/api/operator', { question: 'Como estamos?' })).body.generative, true); assert.match(calls.at(-1).body.messages[0].content, /situacao_atual/)
  const foreign = get('SELECT id FROM conversations WHERE tenant_id=?', tenant('nimbus-contabil').id)!.id; const before = calls.length; assert.equal((await admin.post('/api/copilot', { question: 'x', conversation_id: foreign })).status, 404); assert.equal(calls.length, before)
})
test('limite mensal e chave da conta desligam o modelo', async () => {
  const n = calls.length; run('UPDATE tenants SET ai_limit=? WHERE id=?', aiUsed(t.id), t.id); assert.equal((await admin.get('/api/me')).body.tenant.generative, false); const v = await boot(); const id = await say(v, 'Como cancelo a assinatura?'); assert.equal(bots(await read(id)).length, 1)
  run('UPDATE tenants SET ai_limit=NULL WHERE id=?', t.id); await admin.patch('/api/settings', { settings: { ai: { generative: false } } }); assert.equal((await admin.get('/api/me')).body.tenant.generative, false); assert.equal((await admin.post('/api/ai/rewrite', { text: 'x', mode: 'improve' })).status, 400); assert.equal(calls.length, n)
})
