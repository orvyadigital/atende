// WhatsApp nos três modos, de ponta a ponta, contra uma Meta e um WAHA de mentira.
import { after, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { APP, emit, fake, reset, start, stop, WAHA_KEY } from './fake-whatsapp.ts'

const BASE = await start(); process.env.META_GRAPH_URL = BASE
const { app, client, login, tenant } = await import('./helpers.ts'); const { all, get, run } = await import('../server/db.ts'); const { connectAll } = await import('../server/services/integrations/index.ts')
const { catchUp, pump, work, whatsappTick } = await import('../server/services/whatsapp.ts'); const { chunks, fromWhatsApp, phoneDigits, toWhatsApp } = await import('../server/lib/whatsapptext.ts')
const PUBLIC = await app.listen({ port: 0, host: '127.0.0.1' }); after(async () => { await sup.del(`${ADM}/waha`); stop(); app.server.closeAllConnections(); await app.close() })

type Row = Record<string, any>
const sup = await login('super@atende.example'), admin = await login('beatriz@orvalho.example'), other = await login('juliana@vitta.example'); const t = tenant('orvalho-cafe'); const ADM = '/api/admin/integrations'
const NUM = '106540352242922', WABA = '102290129340398'
const cloud = (o: Row = {}) => sup.put(`${ADM}/whatsapp-cloud`, { credentials: { app_id: APP.id, app_secret: APP.secret, public_url: PUBLIC, config_id: '555666777', ...o } })
const coex = () => sup.put(`${ADM}/whatsapp-coexistence`, { credentials: { config_id: '888999000' } }); const wahaOn = (o: Row = {}) => sup.put(`${ADM}/waha`, { credentials: { url: BASE, api_key: WAHA_KEY, ...o } })
const view = async (k: string) => (await sup.get(`${ADM}/${k}`)).body; const mine = async () => (await admin.get('/api/whatsapp')).body
const manual = (o: Row = {}, as = admin) => as.post('/api/whatsapp/cloud', { phone_number_id: NUM, waba_id: WABA, token: 'EAA-bom', ...o })
let clock = Date.now(), n = 0; mock.timers.enable({ apis: ['Date'], now: clock }); const pass = (ms: number) => { clock += ms; mock.timers.setTime(clock) }
const until = async (ok: () => any, ms = 3000) => { const end = performance.now() + ms; while (!ok()) { if (performance.now() > end) throw new Error('não aconteceu a tempo'); await new Promise((o) => setTimeout(o, 10)) } }
beforeEach(async () => { pass(61_000); reset(); for (const q of ['DELETE FROM whatsapp_events', 'DELETE FROM whatsapp_messages', 'DELETE FROM whatsapp_numbers', 'DELETE FROM whatsapp_identities']) run(q); for (const k of ['whatsapp-cloud', 'whatsapp-coexistence', 'waha']) await sup.del(`${ADM}/${k}`); await connectAll(); fake.calls = [] })

const hook = async (field: string, value: Row, secret = APP.secret, waba = WABA) => { const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: waba, changes: [{ field, value: { messaging_product: 'whatsapp', metadata: { phone_number_id: NUM }, ...value } }] }] }); const r = await app.inject({ method: 'POST', url: '/api/meta/webhook', payload: raw, headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}` } }); await work(); return r.statusCode }
const says = (m: Row, c: Row = {}) => hook('messages', { contacts: [{ profile: { name: 'Carla Ávila' }, wa_id: m.from, user_id: m.from_user_id, ...c }], messages: [{ id: `wamid.in${++n}`, timestamp: '1', type: 'text', from: '551198887777', text: { body: 'Oi' }, ...m }] })
const last = () => get("SELECT * FROM conversations WHERE tenant_id=? AND channel='whatsapp' ORDER BY id DESC LIMIT 1", t.id)!
const talk = async (id: number) => (await admin.get(`/api/conversations/${id}`)).body; const comment = async (id: number, k = -1) => (await talk(id)).parts.filter((p: Row) => p.type === 'comment').at(k)
const reply = async (id: number, body = 'Olá!', x: Row = {}) => { const r = await admin.post(`/api/conversations/${id}/parts`, { type: 'comment', body, ...x }); await pump(); return r }
const person = async (phone: string | null) => (await admin.post('/api/contacts', { name: `Pessoa ${++n}`, ...(phone ? { phone } : {}) })).body.id as number

// ── Console ──────────────────────────────────────────────────────────────────

test('Cloud API: confere app e endereço, avisa a Meta sozinha e não mostra a chave', async () => {
  const r = (await cloud()).body; assert.equal(r.state, 'connected'); assert.deepEqual(r.test.checks.map((c: Row) => c.ok), [true, true, true]); const s = fake.calls.find((c) => c.path.endsWith('/subscriptions'))!; assert.equal(s.body.callback_url, `${PUBLIC}/api/meta/webhook`); assert.equal(s.body.fields, 'messages,account_update')
  const v = await view('whatsapp-cloud'); assert.equal(v.fields[1].saved.includes('aaaaaaaaaaaa'), false); assert.ok(!JSON.stringify([v, r, all('SELECT * FROM platform_integrations')]).includes(APP.secret))
  await coex(); assert.match(fake.calls.filter((c) => c.path.endsWith('/subscriptions')).at(-1)!.body.fields, /smb_message_echoes/); assert.equal((await view('whatsapp-coexistence')).state, 'connected')
})
test('as três formas dividem um card, e as outras integrações ficam sozinhas', async () => {
  const list = (await sup.get(ADM)).body; const g = list.filter((i: Row) => i.group?.key === 'whatsapp'); assert.deepEqual(g.map((i: Row) => i.short), ['Cloud API', 'Coexistência', 'QR Code']); assert.ok(g.every((i: Row) => i.group.name === 'WhatsApp' && i.logo === 'whatsapp')); assert.ok(list.filter((i: Row) => !i.group).every((i: Row) => i.logo === i.key && i.short === i.name))
})
test('Cloud API: app errado não é salvo, e endereço que não chega salva com aviso', async () => {
  assert.equal((await cloud({ app_secret: 'b'.repeat(32) })).body.saved, false); assert.equal((await cloud({ app_id: 'abc' })).status, 400); assert.equal((await cloud({ app_secret: 'curta' })).status, 400)
  const r = (await cloud({ public_url: 'http://127.0.0.1:1', config_id: '' })).body; assert.equal(r.saved, true); assert.equal(r.state, 'attention'); assert.equal(r.test.checks[2].ok, null); assert.match((await view('whatsapp-cloud')).message, /não chega/)
  const m = await mine(); assert.equal(m.modes.cloud, true); assert.equal(m.modes.cloud_signup, null); assert.equal(m.meta.receives, false); assert.equal((await view('whatsapp-coexistence')).state, 'disconnected'); assert.equal((await coex()).body.state, 'attention')
})
test('WAHA: servidor, chave e conexão ao vivo são conferidos separadamente', async () => {
  assert.deepEqual((await wahaOn()).body.test.checks.map((c: Row) => c.ok), [true, true, true]); await until(() => fake.sockets.size); assert.equal((await view('waha')).state, 'connected')
  const bad = (await wahaOn({ api_key: 'errada' })).body; assert.equal(bad.saved, false); assert.deepEqual(bad.test.checks.map((c: Row) => c.ok), [true, false, null]); assert.equal((await wahaOn({ url: 'http://127.0.0.1:1' })).body.test.problem.kind, 'network'); assert.equal((await wahaOn({ url: `${BASE}/dashboard` })).status, 400)
  assert.equal((await wahaOn({ url: PUBLIC })).body.saved, false); fake.noSocket = true; const r = (await wahaOn()).body; assert.equal(r.state, 'attention'); assert.match(r.test.problem.message, /WebSocket/)
})
test('só administradores conectam números, e uma conta não vê os da outra', async () => {
  await cloud(); const agent = await login('rafael@orvalho.example').catch(() => null); if (agent) assert.equal((await manual({}, agent)).status, 403); assert.equal((await client().get('/api/whatsapp')).status, 401)
  const id = (await manual()).body.id; assert.equal((await other.get('/api/whatsapp')).body.numbers.length, 0); for (const r of [other.del(`/api/whatsapp/${id}`), other.patch(`/api/whatsapp/${id}`, { name: 'x' }), other.post(`/api/whatsapp/${id}/restart`), other.get(`/api/whatsapp/${id}/templates`)]) assert.equal((await r).status, 404)
  assert.match((await manual({}, other)).body.error, /outra conta/)
})

// ── Cloud API ────────────────────────────────────────────────────────────────

test('manual: conecta, cifra o token e confere cada dado', async () => {
  assert.match((await manual()).body.error, /não está conectada/); await cloud(); fake.tokens.fraco = { app_id: APP.id, is_valid: true, scopes: ['whatsapp_business_messaging'] }
  assert.match((await manual({ token: 'fraco' })).body.error, /whatsapp_business_management/); assert.match((await manual({ token: 'inventado' })).body.error, /não é válido/); assert.match((await manual({ waba_id: '999999' })).body.error, /não pertence/); assert.equal((await manual({ phone_number_id: 'abc' })).status, 400)
  const r = await manual(); assert.equal(r.status, 200); const [x] = (await mine()).numbers; assert.equal(x.name, 'Loja Teste'); assert.equal(x.phone, '+55 11 4002-8922'); assert.equal(x.state, 'connected'); assert.ok(!JSON.stringify([await mine(), all('SELECT * FROM whatsapp_numbers'), all('SELECT * FROM audit_logs')]).includes('EAA-bom'))
  assert.ok(fake.calls.some((c) => c.path === `/${WABA}/subscribed_apps`)); assert.ok(fake.calls.filter((c) => c.auth === 'EAA-bom').every((c) => c.query.appsecret_proof))
})
test('manual: número sem registro pede PIN, e PIN errado é explicado', async () => {
  await cloud(); fake.numbers[0].platform_type = 'NOT_APPLICABLE'; assert.match((await manual()).body.error, /PIN de 6/); assert.match((await manual({ pin: '999999' })).body.error, /PIN não confere/); assert.equal((await manual({ pin: '12' })).status, 400); assert.equal((await manual({ pin: '123456' })).status, 200)
})
test('manual com app próprio: exige a chave dele e só aceita avisos assinados por ela ou pela plataforma', async () => {
  await cloud(); fake.tokens.proprio = { app_id: '777', is_valid: true, scopes: fake.tokens['EAA-bom'].scopes }; assert.match((await manual({ token: 'proprio' })).body.error, /outro app/); const own = 'c'.repeat(32)
  assert.equal((await manual({ token: 'proprio', app_secret: own })).status, 200); assert.equal(fake.calls.findLast((c) => c.path.endsWith('/subscribed_apps'))!.body.override_callback_uri, `${PUBLIC}/api/meta/webhook`)
  const m = { messages: [{ id: 'w1', from: '5511999990000', type: 'text', text: { body: 'x' } }] }; assert.equal(await hook('messages', m, own), 200); assert.equal(await hook('messages', m, 'd'.repeat(32)), 401); assert.equal(await hook('messages', m, own, '123'), 401)
})
test('interativo: troca o código, registra com PIN e conecta', async () => {
  await cloud(); fake.numbers[0].platform_type = 'ON_PREMISE'; const go = (o: Row = {}) => admin.post('/api/whatsapp/signup', { mode: 'cloud', code: 'codigo-bom', waba_id: WABA, phone_number_id: NUM, pin: '123456', ...o })
  assert.match((await go({ code: 'vencido' })).body.error, /não aceitou/); assert.equal((await go()).status, 200); const [x] = (await mine()).numbers; assert.equal(x.mode, 'cloud'); assert.ok(Date.parse(x.token_expires_at) > clock + 59 * 864e5); assert.ok(fake.calls.every((c) => !(c.path.endsWith('access_token') && c.auth)))
  await cloud({ config_id: '' }); assert.match((await go()).body.error, /não está ativa/)
})
test('mensagem recebida vira conversa, e assinatura errada é recusada', async () => {
  await cloud(); await manual(); assert.equal(await says({ text: { body: 'Quero *trocar* o pedido' } }), 200); const c = await talk(last().id); assert.equal(c.contact.name, 'Carla Ávila'); assert.equal(c.contact.phone, '+55 11 99888-7777'); assert.equal((await comment(c.id, 0)).body, 'Quero **trocar** o pedido'); assert.equal(c.whatsapp.number.phone, '+55 11 4002-8922')
  const before = get('SELECT count(*) n FROM parts')!.n; assert.equal(await hook('messages', { messages: [{ id: 'z', from: '5511', type: 'text', text: { body: 'x' } }] }, 'e'.repeat(32)), 401); assert.equal((await app.inject({ method: 'POST', url: '/api/meta/webhook', payload: {} })).statusCode, 401); assert.equal(get('SELECT count(*) n FROM parts')!.n, before)
  assert.equal((await client().get('/api/meta/webhook?hub.mode=subscribe&hub.verify_token=chute&hub.challenge=1')).status, 403)
})
test('repetida não duplica; mesma pessoa com e sem nono dígito é um contato só', async () => {
  await cloud(); await manual(); const id = await person('(11) 98888-7777'); const m = { id: 'wamid.rep', from: '551188887777' }; await says(m); await says(m); const c = last(); assert.equal(c.contact_id, id); assert.equal((await talk(c.id)).parts.filter((p: Row) => p.author_type === 'contact').length, 1)
  await says({ from: '5511988887777', text: { body: 'de novo' } }); assert.equal(last().id, c.id); await reply(c.id); assert.equal(fake.sent.at(-1)!.to, '5511988887777')
})
test('pessoa sem telefone visível é reconhecida pelo ID da Meta', async () => {
  await cloud(); await manual(); await says({ from: undefined, from_user_id: 'BR.123', text: { body: 'a' } }, { wa_id: undefined, profile: { username: 'carla' } }); const c = last(); await reply(c.id); assert.equal(fake.sent[0].recipient, 'BR.123'); assert.equal(fake.sent[0].to, undefined)
  await says({ from: '5511977776666', from_user_id: 'BR.123' }); assert.equal(last().id, c.id); assert.equal((await talk(c.id)).contact.phone, '+55 11 97777-6666')
})
test('a resposta sai formatada, e a situação avança até lida sem voltar atrás', async () => {
  await cloud(); await manual(); await says({}); const c = last(); await reply(c.id, '**Oi** [site](https://x.com)'); const m = fake.sent[0]; assert.equal(m.text.body, '*Oi* site: https://x.com'); assert.equal((await comment(c.id)).delivery_status, 'sent')
  const st = (status: string, x: Row = {}) => hook('messages', { statuses: [{ id: m.id, status, ...x }] }); await st('delivered'); await st('read'); await st('delivered'); assert.equal((await comment(c.id)).delivery_status, 'read')
  await admin.post(`/api/conversations/${c.id}/parts`, { type: 'note', body: 'interno' }); await pump(); assert.equal(fake.sent.length, 1)
})
test('falha avisada depois do envio aparece com motivo, reabre e pode ser reenviada', async () => {
  await cloud(); await manual(); await says({}); const c = last(); await reply(c.id); await admin.post(`/api/conversations/${c.id}/actions`, { action: 'close' }); await hook('messages', { statuses: [{ id: fake.sent[0].id, status: 'failed', errors: [{ code: 131026, message: 'undeliverable' }] }] })
  const v = await talk(c.id); const p = v.parts.filter((x: Row) => x.author_type === 'user' && x.type === 'comment').at(-1); assert.equal(v.state, 'open'); assert.equal(p.delivery_status, 'failed'); assert.match(p.delivery_reason, /não conseguiu entregar/); await hook('messages', { statuses: [{ id: fake.sent[0].id, status: 'sent' }] }); assert.equal((await comment(c.id)).delivery_status, 'failed')
  assert.equal((await other.post(`/api/conversations/${c.id}/parts/${p.id}/resend`)).status, 404); assert.equal((await admin.post(`/api/conversations/${c.id}/parts/${p.id}/resend`)).status, 200); await pump(); assert.equal(fake.sent.length, 2)
})
test('janela de 24 horas: barra texto, aceita modelo e abre quando o cliente escreve', async () => {
  await cloud(); const num = (await manual()).body.id; await says({}); const c = last(); pass(25 * 3600_000); assert.match((await reply(c.id)).body.error, /24 horas/); assert.equal(fake.sent.length, 0)
  const body = (text: string, x: Row[] = []) => [{ type: 'BODY', text }, ...x]; fake.templates = [{ name: 'pedido_pronto', language: 'pt_BR', status: 'APPROVED', category: 'UTILITY', components: body('Oi {{1}}, seu pedido {{2}} saiu.') }, { name: 'com_imagem', language: 'pt_BR', status: 'APPROVED', category: 'MARKETING', components: body('x', [{ type: 'HEADER', format: 'IMAGE' }]) }]
  const list = (await admin.get(`/api/whatsapp/${num}/templates`)).body; assert.deepEqual(list.map((x: Row) => x.name), ['pedido_pronto']); const template = { name: 'pedido_pronto', language: 'pt_BR', values: ['Carla', '10'] }
  assert.match((await reply(c.id, '', { template: { ...template, values: ['Carla'] } })).body.error, /todos os campos/); assert.match((await reply(c.id, '', { template: { ...template, name: 'com_imagem' } })).body.error, /disponível/)
  assert.equal((await reply(c.id, '', { template })).status, 200); assert.deepEqual(fake.sent[0].template.components[0].parameters.map((x: Row) => x.text), ['Carla', '10']); assert.equal((await comment(c.id)).body, 'Oi Carla, seu pedido 10 saiu.'); await says({}); assert.equal((await reply(c.id)).status, 200)
})
test('conversa nova pela API oficial só com modelo, e contato precisa de telefone', async () => {
  await cloud(); const num = (await manual()).body.id; fake.templates = [{ name: 'ola', language: 'pt_BR', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'BODY', text: 'Olá!' }] }]; const id = await person('11 97777-1111'); const before = get('SELECT count(*) n FROM conversations')!.n
  const open = (o: Row) => admin.post('/api/conversations', { channel: 'whatsapp', whatsapp_number_id: num, body: 'Oi', ...o }); assert.equal((await open({ contact_id: id })).status, 400); assert.match((await open({ contact_id: await person(null), template: { name: 'ola', language: 'pt_BR' } })).body.error, /telefone/); assert.equal(get('SELECT count(*) n FROM conversations')!.n, before)
  assert.equal((await open({ contact_id: id, template: { name: 'ola', language: 'pt_BR' } })).status, 200); await pump(); assert.equal(fake.sent[0].to, '5511977771111'); assert.equal((await other.post('/api/conversations', { channel: 'whatsapp', whatsapp_number_id: num, contact_id: id, body: 'x' })).status, 404)
})
test('limite e token vencido seguram a fila; queda no meio do envio não duplica', async () => {
  await cloud(); const num = (await manual()).body.id; await says({}); const c = last(); fake.fail = (p) => (p.endsWith('/messages') ? { code: 130429, message: 'limit' } : undefined); await reply(c.id, 'um'); assert.equal((await comment(c.id)).delivery_status, 'queued'); fake.fail = null; await pump(); assert.equal(fake.sent.length, 0); pass(6000); await pump(); assert.equal(fake.sent.length, 1)
  // Uma mensagem esperando não deixa a seguinte da mesma conversa passar na frente.
  fake.fail = (p, b) => (b?.text?.body === 'a' ? { code: 131056, message: 'pair' } : undefined); await reply(c.id, 'a'); await reply(c.id, 'b'); assert.equal(fake.sent.length, 1); fake.fail = null; pass(6000); await pump(); assert.deepEqual(fake.sent.splice(1).map((m) => m.text.body), ['a', 'b'])
  const good = fake.tokens['EAA-bom']; delete fake.tokens['EAA-bom']; await reply(c.id, 'dois'); await reply(c.id, 'três'); assert.equal((await mine()).numbers[0].state, 'attention'); fake.tokens['EAA-bom'] = good; await admin.post(`/api/whatsapp/${num}/restart`); await pump(); assert.deepEqual(fake.sent.map((m) => m.text.body), ['um', 'dois', 'três'])
  fake.fail = (p) => (p.endsWith('/messages') ? 'drop' : undefined); await reply(c.id, 'quatro'); const p = await comment(c.id); assert.equal(p.delivery_status, 'failed'); assert.match(p.delivery_reason, /confirmar/); fake.fail = null; await pump(); assert.equal(fake.sent.length, 3)
  const key = get("SELECT send_key FROM whatsapp_messages WHERE part_id=?", p.id)!.send_key; await hook('messages', { statuses: [{ id: 'wamid.tarde', status: 'delivered', biz_opaque_callback_data: key }] }); assert.equal((await comment(c.id)).delivery_status, 'delivered')
})
test('arquivos: recebe áudio e imagem, recusa o perigoso e envia com legenda', async () => {
  await cloud(); await manual(); await says({ type: 'audio', text: undefined, audio: { id: 'midia-a', mime_type: 'audio/ogg; codecs=opus' } }); const c = last(); let p = await comment(c.id); assert.equal(p.attachments[0].type, 'audio/ogg'); assert.match(p.attachments[0].url, /\.ogg$/)
  await says({ type: 'document', text: undefined, document: { id: 'midia-b', mime_type: 'text/html', filename: 'x.html' } }); p = await comment(c.id); assert.deepEqual(p.data.skipped, ['x.html']); assert.equal(p.attachments.length, 0)
  const up = (await admin.post('/api/uploads', { name: 'foto.png', type: 'image/png', data: Buffer.from('abc').toString('base64') })).body; await reply(c.id, 'Veja', { attachments: [up] }); assert.deepEqual(fake.sent[0].image, { id: 'midia-1', caption: 'Veja' }); await reply(c.id, 'a'.repeat(5000), { attachments: [up] }); assert.deepEqual(fake.sent.slice(1).map((m) => m.type), ['text', 'text', 'image'])
  assert.equal((await admin.post('/api/uploads', { name: 'a.ogg', type: 'audio/ogg', data: 'YQ==' })).status, 400)
})
test('apagar, editar, trocar de número e reagir', async () => {
  await cloud(); await manual(); await says({ id: 'e1', text: { body: 'errado' } }); const c = last(); await says({ type: 'edit', edit: { original_message_id: 'e1', message: { type: 'text', text: { body: 'certo' } } } }); assert.equal((await comment(c.id, 0)).body, 'certo'); await says({ type: 'reaction', reaction: { emoji: '👍' } }); await says({ type: 'revoke', revoke: { original_message_id: 'e1' } }); const p = await comment(c.id, 0); assert.equal(p.body, ''); assert.equal(p.data.revoked, true)
  await says({ from: '551198887777', type: 'system', system: { type: 'user_changed_number', wa_id: '5511966665555' } }); await says({ from: '5511966665555' }); assert.equal(last().id, c.id); assert.equal((await talk(c.id)).contact.phone, '+55 11 96666-5555')
})
test('conversa fechada há pouco reabre; depois de um dia, começa outra', async () => {
  await cloud(); await manual(); await says({}); const a = last().id; const close = () => admin.post(`/api/conversations/${a}/actions`, { action: 'close' }); await close(); pass(3600_000); await says({}); assert.equal(last().id, a); await close(); pass(25 * 3600_000); await says({}); assert.notEqual(last().id, a)
})
test('remover e conectar de novo mantém as conversas', async () => {
  await cloud(); const a = (await manual()).body.id; await says({}); const c = last(); assert.equal((await admin.del(`/api/whatsapp/${a}`)).status, 200); assert.equal((await talk(c.id)).whatsapp, null); assert.ok(fake.calls.some((x) => x.method === 'DELETE' && x.path === `/${WABA}/subscribed_apps`)); assert.equal(get('SELECT credentials FROM whatsapp_numbers WHERE id=?', a)!.credentials, null)
  await manual(); assert.ok((await talk(c.id)).whatsapp); await says({ text: { body: 'voltei' } }); assert.equal(last().id, c.id)
})

// ── Coexistência ─────────────────────────────────────────────────────────────

const coexist = async (history = true) => { await cloud(); await coex(); fake.numbers[0].is_on_biz_app = true; fake.numbers[0].platform_type = 'CLOUD_API'; return admin.post('/api/whatsapp/signup', { mode: 'coexistence', code: 'codigo-bom', waba_id: WABA, history }) }
test('coexistência: acha o número, não registra de novo e pede agenda e histórico', async () => {
  assert.equal((await coexist()).status, 200); assert.equal((await mine()).numbers[0].mode, 'coexistence'); assert.ok(!fake.calls.some((c) => c.path.endsWith('/register'))); assert.deepEqual(fake.calls.filter((c) => c.path.endsWith('/smb_app_data')).map((c) => c.body.sync_type), ['smb_app_state_sync', 'history'])
})
test('coexistência: o que sai do celular aparece, assume da IA e não é reenviado', async () => {
  await coexist(); await says({}); const c = last(); run("UPDATE conversations SET ai_status='active' WHERE id=?", c.id); await hook('smb_message_echoes', { message_echoes: [{ id: 'eco', from: '551140028922', to: '551198887777', type: 'text', text: { body: 'Respondi daqui' } }] }); const p = await comment(c.id); assert.equal(p.body, 'Respondi daqui'); assert.equal(p.data.from_phone, true); assert.equal(p.author_type, 'user'); await pump(); assert.equal(fake.sent.length, 0); const v = await talk(c.id); assert.equal(v.waiting_since, null); assert.equal(v.ai_status, 'escalated'); assert.equal(v.assignee_id, null)
})
test('coexistência: histórico entra fechado, em ordem, sem automação nem janela; agenda só dá nome', async () => {
  await coexist(); const contacts = () => get('SELECT count(*) n FROM contacts')!.n, before = contacts(); await hook('smb_app_state_sync', { state_sync: [{ type: 'contact', action: 'add', contact: { full_name: 'Tia Lúcia', phone_number: '5511955554444' } }, { type: 'contact', action: 'add', contact: { full_name: 'Ninguém', phone_number: '5511900001111' } }] }); assert.equal(contacts(), before); const bots = () => get("SELECT count(*) n FROM parts WHERE author_type='bot'")!.n, b = bots()
  const thread = (messages: Row[]) => hook('history', { history: [{ metadata: { phase: 0 }, threads: [{ id: '5511955554444', context: { wa_id: '5511955554444' }, messages }] }] }); const msg = (id: string, at: number, mineToo: boolean, body: string): Row => ({ id, timestamp: String(1_780_000_000 + at), from: mineToo ? '551140028922' : '5511955554444', type: 'text', text: { body } })
  await thread([msg('h3', 300, false, 'três'), { ...msg('h4', 400, false, ''), type: 'media_placeholder' }]); await thread([msg('h1', 100, false, 'um'), msg('h2', 200, true, 'dois')]); await thread([msg('h1', 100, false, 'um')]); const c = await talk(last().id); assert.equal(c.state, 'closed'); assert.equal(c.contact.name, 'Tia Lúcia'); assert.deepEqual(c.parts.map((p: Row) => p.body), ['um', 'dois', 'três', '[arquivo]']); assert.equal(c.parts[1].author_type, 'user'); assert.equal(bots(), b); assert.equal(c.whatsapp.window_until, null)
  await hook('history', { messages: [{ id: 'h4', from: '5511955554444', type: 'image', image: { id: 'midia-h', mime_type: 'image/jpeg', caption: 'foto' } }] }); assert.equal((await comment(c.id)).attachments.length, 1); await says({ from: '5511955554444' }); assert.notEqual(last().id, c.id)
})
test('coexistência: desconectar pelo celular aparece no Atende', async () => { await coexist(); await hook('account_update', { event: 'PARTNER_REMOVED', waba_info: { waba_id: WABA } }); const [x] = (await mine()).numbers; assert.equal(x.state, 'attention'); assert.match(x.problem, /desconectado/) })

// ── QR Code ──────────────────────────────────────────────────────────────────

const qr = async () => { await wahaOn(); await until(() => fake.sockets.size); const id = (await admin.post('/api/whatsapp/qr', { name: 'Vendas' })).body.id as number; return { id, session: get('SELECT session FROM whatsapp_numbers WHERE id=?', id)!.session as string } }
const scan = async (q: { id: number; session: string }, phone = '551140029999') => { Object.assign(fake.sessions.get(q.session)!, { status: 'WORKING', me: { id: `${phone}@c.us` } }); emit({ event: 'session.status', session: q.session, me: { id: `${phone}@c.us` }, payload: { status: 'WORKING' } }); await until(() => get('SELECT state FROM whatsapp_numbers WHERE id=?', q.id)!.state === 'connected') }
const any = async (session: string, payload: Row, count = 1) => { const c = () => get('SELECT count(*) n FROM whatsapp_messages')!.n, before = c(); emit({ event: 'message.any', session, timestamp: clock, payload: { hasMedia: false, fromMe: false, id: `false_x@c.us_Q${++n}`, ...payload } }); if (count) await until(() => c() >= before + count); else { await new Promise((o) => setTimeout(o, 80)); await work() } }
test('QR: mostra o código, conecta ao ler e ignora grupos', async () => {
  const q = await qr(); const s = (await admin.get(`/api/whatsapp/${q.id}/qr`)).body; assert.match(s.image, /^data:image\/png;base64,/); assert.equal(s.state, 'connecting'); assert.equal((await other.get(`/api/whatsapp/${q.id}/qr`)).status, 404); await scan(q); assert.equal((await admin.get(`/api/whatsapp/${q.id}/qr`)).body.state, 'connected'); assert.equal((await mine()).numbers[0].phone, '+55 11 4002-9999')
  await any(q.session, { from: '123@g.us', body: 'grupo' }, 0); assert.equal(get('SELECT count(*) n FROM whatsapp_messages')!.n, 0); await any('sessao-de-outro-sistema', { from: '5511@c.us', body: 'x' }, 0); assert.equal(get('SELECT count(*) n FROM whatsapp_events')!.n, 0)
})
test('QR: conversa com ID oculto, responde na mesma e acompanha a leitura', async () => {
  const q = await qr(); await scan(q); await any(q.session, { from: '999888@lid', body: 'Oi', _data: { pushName: 'Davi' } }); const c = last(); const v = await talk(c.id); assert.equal(v.contact.name, 'Davi'); assert.equal(v.contact.phone, '+55 11 98777-6666'); assert.equal(v.whatsapp.official, false)
  pass(30 * 3600_000); await reply(c.id, '**Olá**'); assert.equal(fake.sent[0].chatId, '999888@lid'); assert.equal(fake.sent[0].text, '*Olá*'); emit({ event: 'message.ack', session: q.session, timestamp: clock, payload: { id: `true_999888@lid_${fake.sent[0].id}`, fromMe: true, ack: 3 } }); await until(() => get("SELECT status FROM whatsapp_messages WHERE direction='out'")!.status === 'read')
  const parts = (await talk(c.id)).parts.length; await any(q.session, { id: `true_999888@lid_${fake.sent[0].id}`, fromMe: true, source: 'api', to: '999888@lid', body: 'Olá' }, 0); await any(q.session, { id: 'true_999888@lid_AINDA-SEM-REGISTRO', fromMe: true, source: 'api', to: '999888@lid', body: 'Olá' }, 0); assert.equal((await talk(c.id)).parts.length, parts); await any(q.session, { id: 'true_999888@lid_CEL', fromMe: true, source: 'app', to: '999888@lid', body: 'pelo celular' }); assert.equal((await comment(c.id)).data.from_phone, true)
})
test('QR: conversa nova acha o número certo, e telefone sem WhatsApp é avisado', async () => {
  const q = await qr(); await scan(q); const open = async (phone: string) => { const r = (await admin.post('/api/conversations', { channel: 'whatsapp', whatsapp_number_id: q.id, contact_id: await person(phone), body: 'Oi' })).body.id; await pump(); return r }
  await open('11 98888-1234'); assert.equal(fake.sent[0].chatId, '551188881234@c.us'); assert.match((await comment(await open('11 98888-0000'))).delivery_reason, /não tem WhatsApp/)
})
test('QR: o arquivo é buscado no servidor cadastrado, não no endereço que o aviso traz', async () => {
  const q = await qr(); await scan(q); const m = (url: string) => any(q.session, { from: '5511944443333@c.us', body: 'foto', hasMedia: true, media: { url, mimetype: 'image/jpeg', filename: null } }); await m('http://localhost:3000/api/files/a.jpg'); assert.equal((await comment(last().id)).attachments.length, 1); assert.equal(fake.files, 1); await m('http://169.254.169.254/latest/meta-data'); assert.equal((await comment(last().id)).data.skipped.length, 1); assert.equal(fake.files, 1)
})
test('QR: cai, avisa, segura a fila e recupera o que chegou fora do ar', async () => {
  const q = await qr(); await scan(q); await any(q.session, { from: '5511944443333@c.us', body: 'antes' }); const c = last(); fake.sessions.get(q.session)!.status = 'FAILED'; emit({ event: 'session.status', session: q.session, payload: { status: 'FAILED' } }); await until(() => get('SELECT state FROM whatsapp_numbers WHERE id=?', q.id)!.state === 'attention'); await reply(c.id, 'espera'); assert.equal(fake.sent.length, 0)
  fake.history = [{ id: 'false_5511944443333@c.us_PERDIDA', timestamp: Math.floor(clock / 1000), from: '5511944443333@c.us', fromMe: false, body: 'durante a queda', hasMedia: false }]; fake.sessions.get(q.session)!.status = 'WORKING'; await catchUp(); await catchUp(); await pump(); assert.equal(fake.sent.length, 1); assert.equal((await talk(c.id)).parts.filter((p: Row) => p.body === 'durante a queda').length, 1)
  assert.equal((await admin.post(`/api/whatsapp/${q.id}/restart`)).body.state, 'connecting'); assert.equal((await admin.del(`/api/whatsapp/${q.id}`)).status, 200); assert.equal(fake.sessions.size, 0)
})
test('QR: o mesmo número não conecta duas vezes', async () => { const a = await qr(); await scan(a); const id = (await admin.post('/api/whatsapp/qr', { name: 'B' })).body.id; const session = get('SELECT session FROM whatsapp_numbers WHERE id=?', id)!.session; emit({ event: 'session.status', session, me: { id: '551140029999@c.us' }, payload: { status: 'WORKING' } }); await until(() => get('SELECT state FROM whatsapp_numbers WHERE id=?', id)!.state === 'attention'); assert.match(get('SELECT problem FROM whatsapp_numbers WHERE id=?', id)!.problem, /já está conectado/) })
test('QR: conexão ao vivo caída reconecta sozinha', async () => { await qr(); for (const s of fake.sockets) s.destroy(); await until(() => !fake.sockets.size); await until(() => fake.sockets.size, 5000); await whatsappTick() })

// ── Texto ────────────────────────────────────────────────────────────────────

test('telefones e formatação', () => {
  for (const [a, b] of [['(11) 98888-7777', '5511988887777'], ['+55 11 8888-7777', '5511988887777'], ['551140028922', '551140028922'], ['+1 650 555 1234', '16505551234'], ['123', ''], ['ana', ''], ['11 4002-8922', '551140028922']] as const) assert.equal(phoneDigits(a), b, a)
  assert.equal(toWhatsApp('**a** _b_ [x](https://x.com)\n- c'), '*a* _b_ x: https://x.com\n- c'); assert.equal(fromWhatsApp('*a* 2*3*4 * b *'), '**a** 2*3*4 * b *'); const big = chunks(`${'palavra '.repeat(1200)}fim`); assert.ok(big.length === 3 && big.every((c) => c.length <= 4096) && big.join(' ').split(' ').length === 1201)
})
