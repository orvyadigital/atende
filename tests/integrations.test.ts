// Console > Integrações. Usa o SDK de verdade contra um servidor local que imita a Anthropic: o comportamento depende da chave.
import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const GOOD = 'sk-ant-api03-chave-boa-para-teste-A1b2', GOOD2 = 'sk-ant-api03-outra-chave-boa-teste-Z9y8', BAD = 'sk-ant-api03-chave-recusada-teste-0000', BROKE = 'sk-ant-api03-sem-credito-para-teste-1111'
const CAPPED = 'sk-ant-api03-limite-de-gasto-teste-2222', ORG = 'sk-ant-api03-escopo-organizacao-teste-3333', NOMODEL = 'sk-ant-api03-sem-modelo-para-teste-4444', DOWN = 'sk-ant-api03-servico-fora-do-ar-5555'
type Reply = { status: number; type?: string; message?: string; code?: string } | 'drop' | null
const rules: Record<string, { models?: Reply; messages?: Reply }> = {
  [BROKE]: { messages: { status: 402, type: 'billing_error', message: 'Check your payment details.' } },
  [CAPPED]: { messages: { status: 429, type: 'rate_limit_error', message: 'You have reached your API usage limits.', code: 'enforced_spend_limit_reached' } },
  [ORG]: { models: { status: 400, type: 'invalid_request_error', message: 'This API key is not scoped to a workspace' } },
  [NOMODEL]: { models: { status: 404, type: 'not_found_error', message: 'model: claude-opus-5-6' } },
  [DOWN]: { models: 'drop', messages: 'drop' },
}
const known = new Set([GOOD, GOOD2, ...Object.keys(rules), 'chave-do-servidor'])
const calls: { path: string; key: string; body: any }[] = []
const fake = createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c
  const key = String(req.headers.authorization ?? '').replace('Bearer ', '') || String(req.headers['x-api-key']); const models = req.url!.startsWith('/v1/models/')
  calls.push({ path: models ? 'models' : 'messages', key, body: raw ? JSON.parse(raw) : null })
  const send = (code: number, b: any) => { res.writeHead(code, { 'content-type': 'application/json', 'x-should-retry': 'false' }); res.end(JSON.stringify(b)) }
  const rule: Reply = !known.has(key) ? { status: 401, type: 'authentication_error', message: 'invalid x-api-key' } : (rules[key]?.[models ? 'models' : 'messages'] ?? null)
  if (rule === 'drop') return req.socket.destroy()
  if (rule) return send(rule.status, { type: 'error', error: { type: rule.type, message: rule.message, ...(rule.code ? { details: { error_code: rule.code } } : {}) } })
  if (models) return send(200, { type: 'model', id: 'claude-opus-5-6', display_name: 'x', created_at: '2026-01-01T00:00:00Z' })
  const text = JSON.stringify(calls.at(-1)!.body.output_config.format).includes('outcome') ? { outcome: 'answer', reply: 'Resposta do modelo', source_ids: [] } : { ok: true, text: 'ok', source_ids: [] }
  send(200, { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason: 'end_turn', stop_sequence: null, content: [{ type: 'text', text: JSON.stringify(text) }], usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } })
})
await new Promise<void>((o) => fake.listen(0, '127.0.0.1', o))
const temp = mkdtempSync(join(tmpdir(), 'atende-integracoes-'))
Object.assign(process.env, { ATENDE_AI: 'on', ANTHROPIC_BASE_URL: `http://127.0.0.1:${(fake.address() as any).port}`, ANTHROPIC_CONFIG_DIR: temp }); delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_AUTH_TOKEN
const { client, login, tenant } = await import('./helpers.ts'); const { all, get, run } = await import('../server/db.ts'); const { connectAll, recheckAll } = await import('../server/services/integrations/index.ts')
const { aiUsed } = await import('../server/services/llm.ts'); const { seal, unseal } = await import('../server/lib/secrets.ts')
after(() => { fake.close(); rmSync(temp, { recursive: true, force: true }) })

const sup = await login('super@atende.example'), admin = await login('beatriz@orvalho.example'); const t = tenant('orvalho-cafe'); const URL = '/api/admin/integrations/anthropic'
const save = (api_key: unknown) => sup.put(URL, { credentials: { api_key } }); const tryKey = (api_key?: string) => sup.post(`${URL}/test`, api_key ? { credentials: { api_key } } : {})
const view = async () => (await sup.get(URL)).body; const generative = async () => (await admin.get('/api/me')).body.tenant.generative as boolean
// Cada teste começa sem nada salvo e com o limite de tentativas zerado (usuário conta por minuto).
let clock = Date.now(); const realNow = Date.now
beforeEach(async () => { clock = Math.max(clock + 61_000, realNow()); Date.now = () => clock; await sup.del(URL); delete process.env.ANTHROPIC_API_KEY; await connectAll(); calls.length = 0 })
after(() => { Date.now = realNow })

test('só o Super Admin acessa as integrações', async () => {
  for (const [who, code] of [[client(), 401], [admin, 403]] as const)
    for (const p of [who.get('/api/admin/integrations'), who.get(URL), who.post(`${URL}/test`), who.put(URL, { credentials: { api_key: GOOD } }), who.patch(URL, { enabled: false }), who.del(URL)]) assert.equal((await p).status, code)
  assert.equal((await sup.get('/api/admin/integrations/inexistente')).status, 404)
  assert.equal(calls.length, 0)
})
test('começa desconectada e mostra o que pede', async () => {
  const [card] = (await sup.get('/api/admin/integrations')).body; assert.equal(card.key, 'anthropic'); assert.equal(card.state, 'disconnected')
  const i = await view(); assert.equal(i.fields[0].name, 'api_key'); assert.equal(i.fields[0].saved, null); assert.equal(i.source, null); assert.ok(i.used_by.length); assert.equal(await generative(), false)
})
test('testar uma chave nova não salva nem liga nada', async () => {
  const r = (await tryKey(GOOD)).body; assert.equal(r.ok, true); assert.deepEqual(r.checks.map((c: any) => c.ok), [true, true, true])
  assert.equal(get('SELECT count(*) n FROM platform_integrations')!.n, 0); assert.equal((await view()).state, 'disconnected'); assert.equal(await generative(), false)
  // O teste manda o mesmo tipo de pedido que o app usa, com saída curta.
  const b = calls.find((c) => c.path === 'messages')!.body; assert.equal(b.model, 'claude-opus-5-6'); assert.equal(b.fallbacks, 'default'); assert.equal(b.output_config.format.type, 'json_schema'); assert.ok(b.max_tokens <= 400)
})
test('salvar conecta na hora, e a chave não aparece em lugar nenhum', async () => {
  const r = (await save(`  ${GOOD}\n`)).body; assert.equal(r.saved, true); assert.equal(r.test.ok, true); assert.equal(await generative(), true)
  const i = await view(); assert.equal(i.state, 'connected'); assert.equal(i.source, 'console'); assert.equal(i.fields[0].saved, 'sk-ant-…A1b2'); assert.equal(i.saved_by, 'Equipe Atende')
  const everywhere = JSON.stringify([r, i, (await sup.get('/api/admin/integrations')).body, (await sup.get('/api/admin/audit')).body, (await sup.get('/api/admin/overview')).body, all('SELECT * FROM platform_integrations'), all('SELECT * FROM audit_logs')])
  assert.ok(!everywhere.includes(GOOD) && !everywhere.includes('chave-boa-para-teste')); assert.ok(get("SELECT 1 FROM audit_logs WHERE action='integration.connected' AND target='Anthropic'"))
})
test('chave recusada não substitui a que está valendo', async () => {
  await save(GOOD); const r = (await save(BAD)).body; assert.equal(r.saved, false); assert.equal(r.test.problem.kind, 'credential'); assert.deepEqual(r.test.checks.map((c: any) => c.ok), [false, null, null])
  const i = await view(); assert.equal(i.fields[0].saved, 'sk-ant-…A1b2'); assert.equal(i.state, 'connected'); assert.equal(await generative(), true)
  assert.equal((await save(GOOD2)).body.saved, true); assert.equal((await view()).fields[0].saved, 'sk-ant-…Z9y8')
})
test('erros de digitação são apontados sem chamar a Anthropic', async () => {
  for (const [v, m] of [['', /Preencha/], [undefined, /Preencha/], [123, /Preencha/], ['sk-ant-api03 com espaço', /espaço/], ['sk-ant-api03-\u200binvisivel', /inválido/], ['sk-ant-admin01-abcdefghijklmnop', /administração/], ['x'.repeat(501), /máximo/]] as const) { const r = await save(v); assert.equal(r.status, 400); assert.match(r.body.error, m) }
  assert.equal(calls.length, 0)
})
test('falta de crédito aparece no teste, salva com aviso e some quando uma resposta dá certo', async () => {
  for (const k of [BROKE, CAPPED]) { const r = (await tryKey(k)).body; assert.equal(r.problem.kind, 'billing', k); assert.deepEqual(r.checks.map((c: any) => c.ok), [true, true, false]) }
  const r = (await save(BROKE)).body; assert.equal(r.saved, true); let i = await view(); assert.equal(i.state, 'attention'); assert.match(i.message, /crédito/); assert.equal(i.detail, 'Check your payment details.'); assert.equal(await generative(), false)
  // Um minuto depois, libera nova tentativa sem apagar o aviso. Só o uso real mostra que o crédito voltou.
  await recheckAll(); assert.equal((await view()).state, 'attention'); assert.equal(await generative(), true)
  const rule = rules[BROKE]; delete rules[BROKE]; known.add(BROKE)
  try { assert.equal((await admin.post('/api/operator', { question: 'Como estamos?' })).body.generative, true); i = await view(); assert.equal(i.state, 'connected'); assert.equal(i.message, null) } finally { rules[BROKE] = rule }
})
test('cada problema tem uma explicação própria', async () => {
  for (const [k, kind, oks] of [[ORG, 'request', [false, null, null]], [NOMODEL, 'model', [true, false, null]], [DOWN, 'network', [false, null, null]]] as const) { const r = (await tryKey(k)).body; assert.equal(r.problem.kind, kind, k); assert.deepEqual(r.checks.map((c: any) => c.ok), oks, k); assert.ok(r.problem.message.length > 20) }
  assert.match((await tryKey(ORG)).body.problem.detail, /not scoped to a workspace/)
})
test('serviço fora do ar não impede de salvar, e a conexão volta sozinha', async () => {
  assert.equal((await save(DOWN)).body.saved, true); assert.equal((await view()).state, 'attention'); assert.equal(await generative(), false)
  const rule = rules[DOWN]; delete rules[DOWN]; known.add(DOWN)
  try { await recheckAll(); assert.equal((await view()).state, 'connected'); assert.equal(await generative(), true) } finally { rules[DOWN] = rule }
})
test('chave revogada em uso vira aviso, não consome o limite da conta e não fica sendo repetida', async () => {
  await save(GOOD); const before = aiUsed(t.id); known.delete(GOOD)
  try {
    const r = (await admin.post('/api/operator', { question: 'Quantas conversas abertas?' })).body; assert.equal(r.generative, undefined); assert.match(r.text, /abertas/) // a busca por palavras responde no lugar
    const i = await view(); assert.equal(i.state, 'attention'); assert.match(i.message, /não aceitou/); assert.match(i.usage.last_failure.message, /não aceitou/); assert.equal(aiUsed(t.id), before); assert.equal(await generative(), false)
    calls.length = 0; await recheckAll(); assert.equal(calls.length, 0)
  } finally { known.add(GOOD) }
  assert.equal((await tryKey()).body.ok, true); assert.equal((await view()).state, 'connected')
})
test('recusas isoladas não alarmam; três seguidas sim', async () => {
  await save(GOOD); rules[GOOD] = { messages: { status: 400, type: 'invalid_request_error', message: 'Limite definido pela organização' } }; const ask = () => admin.post('/api/operator', { question: 'Como estamos?' })
  try { await ask(); await ask(); assert.equal((await view()).state, 'connected'); await ask(); const i = await view(); assert.equal(i.state, 'attention'); assert.equal(i.detail, 'Limite definido pela organização'); assert.equal(await generative(), true) } finally { delete rules[GOOD] }
  await ask(); assert.equal((await view()).state, 'connected')
})
test('pausar desliga para todas as contas e reativar volta com a mesma chave', async () => {
  await save(GOOD); await sup.patch(URL, { enabled: false }); calls.length = 0
  let i = await view(); assert.equal(i.state, 'paused'); assert.equal(i.fields[0].saved, 'sk-ant-…A1b2'); assert.equal(await generative(), false)
  await admin.post('/api/operator', { question: 'Como estamos?' }); await recheckAll(); assert.equal(calls.length, 0)
  assert.equal((await tryKey()).body.ok, true); assert.equal((await view()).state, 'paused') // testar não reativa
  assert.equal((await sup.patch(URL, { enabled: 'sim' })).status, 400); await sup.patch(URL, { enabled: true }); i = await view(); assert.equal(i.state, 'connected'); assert.equal(await generative(), true)
})
test('a chave do Console vale mais que a do servidor; ao remover, volta a do servidor', async () => {
  process.env.ANTHROPIC_API_KEY = 'chave-do-servidor'; await connectAll(); let i = await view(); assert.equal(i.state, 'connected'); assert.equal(i.source, 'server'); assert.match(i.server_credential, /ANTHROPIC_API_KEY/); assert.equal(i.fields[0].saved, null); assert.ok(!JSON.stringify(i).includes('chave-do-servidor'))
  await save(GOOD); calls.length = 0; await admin.post('/api/operator', { question: 'Como estamos?' }); assert.equal(calls.at(-1)!.key, GOOD); assert.equal((await view()).source, 'console')
  await sup.del(URL); i = await view(); assert.equal(i.source, 'server'); assert.equal(i.state, 'connected'); assert.equal(get('SELECT count(*) n FROM platform_integrations')!.n, 0); assert.ok(get("SELECT 1 FROM audit_logs WHERE action='integration.removed'"))
})
test('tentativas em excesso são limitadas', async () => {
  let last = 0; for (let n = 0; n < 11; n++) last = (await tryKey(GOOD)).status; assert.equal(last, 429)
})
test('texto cifrado alterado ou movido não abre, e a tela pede a chave de novo', async () => {
  const s = seal('segredo', 'a'); assert.ok(!s.includes('segredo')); assert.notEqual(s, seal('segredo', 'a')); assert.equal(unseal(s, 'a'), 'segredo'); assert.throws(() => unseal(s, 'b')); assert.throws(() => unseal(s.slice(0, -2) + (s.endsWith('AA') ? 'BB' : 'AA'), 'a')); assert.throws(() => unseal('qualquer coisa', 'a'))
  await save(GOOD); run("UPDATE platform_integrations SET credentials=?", s); await connectAll(); const i = await view(); assert.equal(i.state, 'attention'); assert.match(i.message, /Cole a chave de novo/); assert.equal(i.fields[0].saved, null); assert.equal(await generative(), false)
  assert.equal((await save(GOOD)).body.saved, true); assert.equal((await view()).state, 'connected')
})
test('a chave sobrevive a reiniciar o servidor e não abre sem a chave mestra', () => {
  const dir = mkdtempSync(join(temp, 'banco-')); const file = join(dir, 'x.db'); const root = new globalThis.URL('../server/', import.meta.url).href
  const node = (code: string) => execFileSync(process.execPath, ['--input-type=module', '-e', `const { migrate } = await import('${root}db.ts'); migrate(); const s = await import('${root}services/integrations/store.ts'); ${code}`], { env: { ...process.env, DATABASE_FILE: file, ATENDE_SECRET_KEY: '' }, encoding: 'utf8' }).trim()
  node(`const { insert, now } = await import('${root}db.ts'); insert('users', { email: 'a@a.co', name: 'A', password_hash: 'x', created_at: now() }); s.saveCredentials('anthropic', { api_key: '${GOOD}' }, 1)`)
  assert.ok(existsSync(join(dir, 'secret.key'))); for (const f of ['x.db', 'x.db-wal'].map((n) => join(dir, n)).filter(existsSync)) assert.ok(!readFileSync(f).includes('chave-boa-para-teste'), f)
  assert.equal(node("console.log(s.stored('anthropic').credentials.api_key)"), GOOD)
  rmSync(join(dir, 'secret.key')); assert.equal(node("const r = s.stored('anthropic'); console.log(r.credentials, r.unreadable)"), 'null true')
})
