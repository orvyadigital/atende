// Canal de e-mail, de ponta a ponta, contra um servidor local que imita a Mail API da Hostinger.
import { after, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'

const GOOD = 'token-bom-da-mail-api-para-teste-A1b2', BAD = 'token-recusado-para-teste-0000000', BOX = 'AC1', BOX2 = 'AC2', HOME = 'ajuda@loja.com.br'
type Row = Record<string, any>
const fake = { boxes: [] as Row[], folders: {} as Record<string, Row[]>, fail: null as null | ((path: string, body: any) => { status: number; code: string; error?: string; params?: any } | 'drop' | 'late' | undefined), calls: [] as string[], noCopy: false }
let uid = 100
const put = (box: string, folder: string, m: Row) => { const x = { uid: ++uid, path: folder, date: new Date().toISOString(), flags: [], unseen: true, size: 1, subject: 'Dúvida', from: { name: 'Ana', address: 'ana@empresa.com.br' }, to: [{ name: '', address: HOME }], cc: [], bcc: [], messageId: `<m${uid}@x>`, inReplyTo: null, attachments: [], text: 'Oi', html: '', headers: '', ...m }; (fake.folders[`${box}/${folder}`] ??= []).push(x); return x }
const server = createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c
  const url = new URL(req.url!, 'http://x'); const path = url.pathname.replace('/api/v1', ''); const body = raw ? JSON.parse(raw) : null; const send = (code: number, b?: any) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(b ? JSON.stringify(b) : undefined) }
  fake.calls.push(`${req.method} ${path}`)
  if (req.headers.authorization !== `Bearer ${GOOD}`) return send(401, { error: 'Unauthenticated.', code: 'ERR_UNAUTHORIZED', params: {} })
  const f = fake.fail?.(path, body); if (f === 'drop') return req.socket.destroy(); if (f && f !== 'late') return send(f.status, { error: f.error ?? 'x', code: f.code, params: f.params ?? {} })
  if (path === '/me') return send(200, { data: { orderResourceId: 'OR1', mailboxes: fake.boxes } })
  const [, , box, kind, folder, , id, what, att] = path.split('/').map(decodeURIComponent); if (!fake.boxes.some((b) => b.resourceId === box)) return send(403, { error: 'Forbidden', code: 'ERR_FORBIDDEN', params: {} })
  if (kind === 'folders' && !folder) return send(200, { data: [{ path: 'INBOX', specialUse: null }, { path: 'INBOX.Sent', specialUse: '\\Sent' }], pagination: { totalPages: 1 } })
  if (kind === 'send') {
    if (body.inReplyTo && !fake.folders[`${box}/${body.inReplyTo.folder}`]?.some((m) => m.uid === body.inReplyTo.uid)) return send(404, { error: 'x', code: 'ERR_NOT_FOUND', params: {} })
    if (!fake.noCopy) put(box, 'INBOX.Sent', { subject: body.subject, to: body.to.map((address: string) => ({ name: '', address })), from: { name: body.displayName, address: HOME }, messageId: `<env${uid + 1}@loja>`, sent: body }); if (f === 'late') return req.socket.destroy(); return send(204)
  }
  const list = fake.folders[`${box}/${folder}`] ?? []; const pub = ({ text, html, headers, sent, ...m }: Row) => m
  if (!id) { const per = Number(url.searchParams.get('perPage') ?? 25), page = Number(url.searchParams.get('page') ?? 1); const all = [...list].sort((a, b) => b.uid - a.uid); return send(200, { data: all.slice((page - 1) * per, page * per).map(pub), pagination: { page, perPage: per, total: all.length, totalPages: Math.ceil(all.length / per) } }) }
  const m = list.find((x) => x.uid === Number(id)); if (!m) return send(404, { error: 'x', code: 'ERR_NOT_FOUND', params: {} })
  if (what === 'text') return send(200, { data: { text: m.text, html: m.html } })
  if (what === 'source') { res.writeHead(200); return res.end(`From: x\r\n${m.headers}\r\n\r\n${m.raw ?? ''}`) }
  if (what === 'attachments') { res.writeHead(200); return res.end('conteudo') }
  send(200, { data: pub(m) })
})
await new Promise<void>((o) => server.listen(0, '127.0.0.1', o)); process.env.HOSTINGER_MAIL_URL = `http://127.0.0.1:${(server.address() as any).port}`
const { client, login, tenant } = await import('./helpers.ts'); const { all, get, run } = await import('../server/db.ts'); const { connectAll, recheckAll } = await import('../server/services/integrations/index.ts')
const { confirmSent, mailTick, pump, receive } = await import('../server/services/email.ts'); const { htmlToText, isAutomatic, mailHtml, parseAddress, parseHeaders, splitQuoted } = await import('../server/lib/mailtext.ts')
after(() => server.close())

const sup = await login('super@atende.example'), admin = await login('beatriz@orvalho.example'), other = await login('juliana@vitta.example'); const t = tenant('orvalho-cafe'), v = tenant('clinica-vitta'); const ADM = '/api/admin/integrations/hostinger'
const save = (api_key = GOOD) => sup.put(ADM, { credentials: { api_key } }); const view = async () => (await sup.get(ADM)).body; const link = (box = BOX, tenant_id: number | null = t.id, as = sup) => as.put(`${ADM}/mailboxes/${box}`, { tenant_id }); const ready = async () => { await save(); await link() }
const mine = async (as = admin) => (await as.get('/api/integrations')).body.find((i: any) => i.key === 'email').mail
// Relógio de mentira, para testar esperas de minutos e horas. Cada teste começa um minuto depois: o limite de tentativas conta por minuto.
let clock = Date.now(), n = 0; mock.timers.enable({ apis: ['Date'], now: clock }); const pass = (ms: number) => { clock += ms; mock.timers.setTime(clock) }
beforeEach(async () => { pass(61_000); Object.assign(fake, { boxes: [{ resourceId: BOX, address: HOME }, { resourceId: BOX2, address: 'contato@loja.com.br' }], folders: {}, fail: null, calls: [], noCopy: false }); run('DELETE FROM emails'); run('DELETE FROM mailboxes'); await sup.del(ADM); await connectAll(); fake.calls = [] })

const contact = async (email: string | null = `cliente${++n}@empresa.com.br`) => ({ email, id: (await admin.post('/api/contacts', { name: 'Ana Prado', ...(email ? { email } : {}) })).body.id as number })
const start = async (c: { id: number }, body = 'Olá, Ana!', subject: string | null = 'Pedido 10') => (await admin.post('/api/conversations', { contact_id: c.id, channel: 'email', subject, body })).body.id as number
const talk = async (id: number, as = admin) => (await as.get(`/api/conversations/${id}`)).body; const comment = async (id: number, k = -1) => (await talk(id)).parts.filter((p: any) => p.type === 'comment').at(k)
const sent = (box = BOX) => (fake.folders[`${box}/INBOX.Sent`] ?? []).map((m) => m.sent as Row); const arrive = (m: Row = {}, box = BOX) => { pass(1000); return put(box, 'INBOX', m) }; const from = (address: string, name = '') => ({ from: { name, address } })
const last = (tenantId = t.id) => get('SELECT * FROM conversations WHERE tenant_id=? ORDER BY id DESC LIMIT 1', tenantId)!; const confirm = async () => { pass(9000); await confirmSent() }

// ── Console ──────────────────────────────────────────────────────────────────

test('conectar: lê as caixas, não envia nada e não mostra o token', async () => {
  const r = (await save()).body; assert.equal(r.saved, true); assert.deepEqual(r.test.checks.map((c: any) => c.ok), [true, true, true]); const i = await view(); assert.equal(i.state, 'connected'); assert.deepEqual(i.usage.mailboxes.map((m: any) => m.address), [HOME, 'contato@loja.com.br'])
  assert.ok(!fake.calls.some((c) => c.startsWith('POST'))); assert.ok(!JSON.stringify([r, i, all('SELECT * FROM platform_integrations'), all('SELECT * FROM audit_logs')]).includes(GOOD)); assert.equal(await mine(), null); assert.ok(!(await sup.get('/api/admin/integrations')).body.some((x: any) => x.key === 'resend'))
})
test('token recusado, sem caixas ou sem permissão de leitura é explicado', async () => {
  const bad = (await save(BAD)).body; assert.equal(bad.saved, false); assert.equal(bad.test.problem.kind, 'credential'); assert.equal((await save('curto')).status, 400)
  fake.fail = (p) => (p.includes('/messages') ? { status: 403, code: 'ERR_FORBIDDEN' } : undefined); const r = (await save()).body; assert.equal(r.state, 'attention'); assert.match(r.test.problem.message, /SMTP\/IMAP/); fake.fail = null; fake.boxes = []; assert.match((await save()).body.test.problem.message, /nenhuma caixa/)
})
test('uma caixa por conta, e só o Super Admin liga', async () => {
  await save(); assert.equal((await link(BOX, t.id, admin)).status, 403); assert.equal((await link('AC9')).status, 404); assert.equal((await link()).status, 200); assert.deepEqual(await mine(), { address: HOME }); assert.equal(await mine(other), null)
  assert.match((await link(BOX2)).body.error, /já usa a caixa/); assert.equal((await link(BOX, v.id)).status, 200); assert.equal(await mine(), null); assert.deepEqual(await mine(other), { address: HOME }); assert.equal((await link(BOX, null)).status, 200); assert.equal(await mine(other), null); assert.equal((await link(BOX, null)).status, 404)
})

// ── Envio ────────────────────────────────────────────────────────────────────

test('a resposta sai pela caixa da conta, com nome, e segue a mesma sequência', async () => {
  await ready(); const c = await contact(); const id = await start(c, '**Oi**, Ana\n\n- um\n- dois <script>'); await pump(); const [m] = sent(); const me = (await admin.get('/api/me')).body.user.name
  assert.equal(m.displayName, `${me} · ${t.name}`); assert.deepEqual(m.to, [c.email]); assert.equal(m.subject, 'Pedido 10'); assert.match(m.html, /<li>dois &lt;script&gt;<\/li>/); assert.ok(m.text.startsWith('Oi, Ana')); assert.equal(m.inReplyTo, undefined); assert.equal((await comment(id)).delivery_status, 'sent')
  await confirm(); await admin.post(`/api/conversations/${id}/parts`, { type: 'note', body: 'segredo interno' }); await admin.post(`/api/conversations/${id}/parts`, { type: 'comment', body: 'Mais uma coisa' }); await pump(); assert.equal(sent().length, 2); assert.equal(sent()[1].subject, 'Re: Pedido 10'); assert.deepEqual(sent()[1].inReplyTo, { folder: 'INBOX.Sent', uid: fake.folders[`${BOX}/INBOX.Sent`][0].uid })
})
test('conta sem caixa e outros canais não enviam nada', async () => {
  await save(); const c = await contact(); const a = await start(c); await pump(); assert.equal(sent().length, 0); assert.equal((await comment(a)).delivery_status, null); await link(); for (const channel of ['chat', 'whatsapp']) await admin.post('/api/conversations', { contact_id: c.id, channel, body: 'Oi' }); await pump(); assert.equal(sent().length, 0)
  await sup.patch(ADM, { enabled: false }); await start(c); await pump(); assert.equal(sent().length, 0); await sup.patch(ADM, { enabled: true })
})
test('envio incerto: se a cópia está nos enviados, não repete; se não está, avisa', async () => {
  await ready(); fake.fail = (p) => (p.endsWith('/send') ? 'late' : undefined); const id = await start(await contact()); await pump(); fake.fail = null; assert.equal((await comment(id)).delivery_status, 'queued'); pass(16_000); await mailTick(); assert.equal(sent().length, 1); assert.equal((await comment(id)).delivery_status, 'sent')
  fake.fail = (p) => (p.endsWith('/send') ? { status: 504, code: 'ERR_GATEWAY_TIMEOUT' } : undefined); const b = await start(await contact()); await pump(); fake.fail = null; for (const ms of [16_000, 61_000, 181_000, 601_000]) { pass(ms); await mailTick() } assert.equal(sent().length, 1); const p = await comment(b); assert.equal(p.delivery_status, 'failed'); assert.match(p.delivery_reason, /não apareceu nos enviados/)
})
test('duas mensagens iguais seguidas não se confundem na conferência', async () => { await ready(); const c = await contact(); await start(c, 'oi', 'Igual'); await start(c, 'oi', 'Igual'); await pump(); await confirm(); const ids = all("SELECT message_id FROM emails WHERE direction='out'").map((e) => e.message_id); assert.equal(new Set(ids).size, 2); assert.ok(ids.every(Boolean)) })
test('limite do plano avisa no Console, segura a fila e volta sozinho', async () => {
  await ready(); fake.fail = (p) => (p.endsWith('/send') ? { status: 403, code: 'ERR_OVER_QUOTA', error: 'Daily limit' } : undefined); const id = await start(await contact()); await start(await contact()); await pump(); assert.equal(fake.calls.filter((c) => c.endsWith('/send')).length, 1); assert.equal((await view()).state, 'attention'); await receive(); await recheckAll(); assert.equal((await view()).state, 'attention')
  fake.fail = null; await pump(); assert.equal(sent().length, 2); assert.equal((await view()).state, 'connected'); assert.equal((await comment(id)).delivery_status, 'sent')
})
test('excesso de pedidos pausa por um minuto em vez de insistir', async () => { await ready(); fake.fail = () => ({ status: 429, code: 'ERR_RATE_LIMITED' }); await start(await contact()); await pump(); const k = fake.calls.length; fake.fail = null; pass(30_000); await mailTick(); assert.equal(fake.calls.length, k); pass(31_000); await mailTick(); assert.equal(sent().length, 1) })
test('token revogado vira aviso, e nada se perde', async () => {
  await ready(); fake.fail = () => ({ status: 401, code: 'ERR_UNAUTHORIZED' }); await start(await contact()); await pump(); assert.equal((await view()).state, 'attention'); fake.calls = []; await recheckAll(); await mailTick(); assert.deepEqual(fake.calls, []); fake.fail = null; await save(); await pump(); assert.equal(sent().length, 1)
})
test('recusa aparece na mensagem, reabre a conversa e pode ser reenviada', async () => {
  await ready(); fake.fail = (p) => (p.endsWith('/send') ? { status: 422, code: 'ERR_VALIDATION_FAILED', error: 'Invalid.', params: { to: ['must be valid'] } } : undefined); const id = await start(await contact()); await admin.post(`/api/conversations/${id}/actions`, { action: 'close' }); await pump(); const c = await talk(id); const p = c.parts.find((x: any) => x.type === 'comment')
  assert.equal(p.delivery_status, 'failed'); assert.match(p.delivery_reason, /must be valid/); assert.equal(c.state, 'open'); assert.equal((await view()).state, 'connected'); const u = `/api/conversations/${id}/parts/${p.id}/resend`; assert.equal((await other.post(u)).status, 404); assert.equal((await client().post(u)).status, 401); fake.fail = null; assert.equal((await admin.post(u)).status, 200); await pump(); assert.equal(sent().length, 1); assert.equal((await admin.post(u)).status, 400)
})
test('bloqueio do destinatário é da mensagem; caixa fora do alcance é do token', async () => {
  await ready(); fake.fail = (p) => (p.endsWith('/send') ? { status: 403, code: 'ERR_FORBIDDEN', error: 'Recipient blocked' } : undefined); const a = await start(await contact()); await pump(); assert.match((await comment(a)).delivery_reason, /lista de bloqueio/); fake.fail = null; const b = await start(await contact()); fake.boxes = [fake.boxes[1]]; await pump(); const p = await comment(b); assert.equal(p.delivery_status, 'queued'); assert.match(p.delivery_reason, /não alcança/)
  await sup.post(`${ADM}/test`); assert.equal((await view()).usage.mailboxes.find((m: any) => m.id === BOX).lost, true)
})
test('sem e-mail ou com endereço de demonstração falha com explicação, sem chamar a Hostinger', async () => {
  await ready(); fake.calls = []; for (const [mail, m] of [[null, /não tem e-mail/], ['ana@padaria.example', /demonstração/]] as const) { const id = await start(await contact(mail)); await pump(); assert.match((await comment(id)).delivery_reason, m) } assert.deepEqual(fake.calls, [])
})
test('fila parada por um dia desiste; mensagem original apagada não impede a resposta; anexo vai junto', async () => {
  await ready(); fake.fail = (p) => (p.endsWith('/send') ? { status: 429, code: 'ERR_RATE_LIMITED' } : undefined); const old = await start(await contact()); await pump(); fake.fail = null; pass(24 * 3600_000); await pump(); assert.equal(sent().length, 0); assert.match((await comment(old)).delivery_reason, /24 horas/)
  arrive(from('bia@empresa.com')); await receive(); const id = last().id; fake.folders[`${BOX}/INBOX`] = []; const up = (await admin.post('/api/uploads', { name: 'nota.txt', type: 'text/plain', data: 'YWJj' })).body; await admin.post(`/api/conversations/${id}/parts`, { type: 'comment', body: 'Segue', attachments: [up] }); await pump(); assert.equal(sent().length, 1); assert.equal(sent()[0].inReplyTo, undefined); assert.deepEqual(sent()[0].attachments, [{ filename: 'nota.txt', contentType: 'text/plain', content: 'YWJj' }])
})

// ── Recebimento ──────────────────────────────────────────────────────────────

test('e-mail novo vira conversa na conta da caixa, uma vez só; o que já estava lá fica de fora', async () => {
  put(BOX, 'INBOX', { subject: 'antigo' }); await ready(); await link(BOX2, v.id); const total = () => get('SELECT count(*) n FROM conversations')!.n, before = total(); arrive({ ...from('carla@cliente.com.br', 'Carla Ávila'), subject: 'Entrega atrasada', text: 'Cadê meu pedido?' }); arrive(from('davi@cliente.com.br'), BOX2); await receive(); await receive(); assert.equal(total(), before + 2); assert.equal(last(v.id).tenant_id, v.id)
  const c = await talk(last().id); assert.equal(c.subject, 'Entrega atrasada'); assert.equal(c.contact.name, 'Carla Ávila'); assert.equal((await comment(c.id, 0)).body, 'Cadê meu pedido?'); await admin.post(`/api/conversations/${c.id}/parts`, { type: 'comment', body: 'Já vou ver' }); await pump(); assert.equal(sent()[0].subject, 'Re: Entrega atrasada'); assert.equal(sent()[0].inReplyTo!.folder, 'INBOX'); assert.ok(!fake.calls.some((x) => /^(DELETE|PATCH)/.test(x)))
})
test('a resposta volta para a conversa, reabre e mostra só o que foi escrito', async () => {
  await ready(); const c = await contact(); const id = await start(c); await pump(); await confirm(); await admin.post(`/api/conversations/${id}/actions`, { action: 'close' }); const ref = fake.folders[`${BOX}/INBOX.Sent`][0].messageId
  arrive({ ...from(c.email!.toUpperCase()), subject: 'outro assunto', inReplyTo: ref, text: 'Ainda falta.\n\nEm qui., 31 de dez. de 2026 às 10:00, Loja\n<x@y.com> escreveu:\n> Olá' }); await receive(); const r = await talk(id); const p = await comment(id); assert.equal(r.state, 'open'); assert.equal(p.body, 'Ainda falta.'); assert.match(p.data.quoted, /escreveu:/)
  arrive({ ...from(c.email!), subject: 'x', headers: `References: <nada@x> ${ref}\r\n <outro@x>`, text: 'pela referência' }); await receive(); assert.equal((await comment(id)).body, 'pela referência'); arrive({ ...from(c.email!), subject: 'RE: pedido 10', text: 'só pelo assunto' }); await receive(); assert.equal((await comment(id)).body, 'só pelo assunto'); arrive({ ...from(c.email!), subject: 'Pedido 10', text: 'assunto novo' }); await receive(); assert.notEqual(last().id, id)
})
test('outra pessoa ou outra conta não entra na conversa, nem com a identificação certa', async () => {
  await ready(); await link(BOX2, v.id); const c = await contact(); const id = await start(c); await pump(); await confirm(); const count = (await talk(id)).parts.length; const inReplyTo = fake.folders[`${BOX}/INBOX.Sent`][0].messageId; arrive({ ...from('intruso@fora.com'), inReplyTo }); arrive({ ...from(c.email!), inReplyTo }, BOX2); await receive(); assert.equal((await talk(id)).parts.length, count); assert.equal(last(v.id).tenant_id, v.id)
})
test('mesclada continua recebendo; aviso de devolução marca a mensagem e não vira conversa', async () => {
  await ready(); const c = await contact(); const a = await start(c); await pump(); await confirm(); const b = await start(c, 'Outra', 'B'); await admin.post(`/api/conversations/${a}/actions`, { action: 'merge', into_id: b }); const ref = fake.folders[`${BOX}/INBOX.Sent`][0].messageId; arrive({ ...from(c.email!), inReplyTo: ref, text: 'Chegou aqui' }); await receive(); assert.equal((await comment(b)).body, 'Chegou aqui')
  const d = await start(await contact()); await pump(); await confirm(); const before = last().id; const mid = fake.folders[`${BOX}/INBOX.Sent`].at(-1)!.messageId; const dsn = (action: string) => arrive({ ...from('MAILER-DAEMON@hostinger.com'), raw: `Action: ${action}\r\nDiagnostic-Code: smtp; 550 5.1.1 user\r\n unknown\r\n\r\nMessage-ID: ${mid}\r\n` }); dsn('delayed'); await receive(); assert.equal((await comment(d)).delivery_status, 'delayed'); dsn('failed'); await receive(); const p = await comment(d); assert.equal(p.delivery_status, 'bounced'); assert.match(p.delivery_reason, /550 5\.1\.1 user unknown/); assert.equal(last().id, before)
})
test('automática não aciona IA; forjada vai para spam; comum é respondida', async () => {
  const settings = get('SELECT settings FROM tenants WHERE id=?', t.id)!.settings; const s = JSON.parse(settings); run('UPDATE tenants SET settings=? WHERE id=?', JSON.stringify({ ...s, ai: { ...s.ai, enabled: true, channels: ['chat', 'email'] } }), t.id); await ready(); await link(BOX2, v.id); const bots = () => get("SELECT count(*) n FROM parts WHERE author_type IN ('bot','system')")!.n, before = bots()
  arrive({ ...from('ferias@empresa.com'), headers: 'Auto-Submitted: auto-replied' }); arrive(from('no-reply@sistema.com')); arrive(from('contato@loja.com.br')); await receive(); const auto = bots(); assert.equal(last().spam, 0); arrive({ ...from('diretor@banco.com'), headers: 'Authentication-Results: mx; spf=pass;\r\n dmarc=fail (p=none)' }); await receive(); assert.equal(last().spam, 1); arrive(from(HOME)); await receive(); assert.equal(get("SELECT reason FROM emails WHERE status='ignored' ORDER BY id DESC")!.reason, 'Enviado pela própria caixa.')
  arrive({ ...from('gente@empresa.com'), text: 'Como pauso minha assinatura?' }); await receive(); await pump(); assert.ok(sent().some((m) => m.to[0] === 'gente@empresa.com')); assert.ok(!sent().some((m) => ['ferias@empresa.com', 'no-reply@sistema.com', 'diretor@banco.com'].includes(m.to[0]))); assert.equal(auto, before); run('UPDATE tenants SET settings=? WHERE id=?', settings, t.id)
})
test('bloqueado é ignorado; anexo aceito entra e o resto é avisado', async () => {
  await ready(); const c = await contact(); run('UPDATE contacts SET blocked=1 WHERE id=?', c.id); arrive(from(c.email!)); await receive(); assert.equal(get("SELECT reason FROM emails WHERE status='ignored'")!.reason, 'O contato está bloqueado.'); const f = (filename: string, contentType: string, sizeBytes = 8) => ({ id: filename, filename, contentType, sizeBytes, inline: false, contentId: null })
  arrive({ text: '', html: '<style>a{}</style><p>Veja&nbsp;a&ccedil;&atilde;o</p>', attachments: [f('nota.txt', 'text/plain'), f('virus.html', 'text/html'), f('grande.pdf', 'application/pdf', 3e7)] }); await receive(); const p = await comment(last().id); assert.equal(p.body, 'Veja ação'); assert.deepEqual(p.attachments.map((a: any) => a.name), ['nota.txt']); assert.deepEqual(p.data.skipped, ['virus.html', 'grande.pdf'])
})
test('queda no meio recomeça de onde parou; caixa cheia é paginada; numeração reiniciada não perde nada', async () => {
  await ready(); const ids = Array.from({ length: 5 }, (_, i) => arrive({ ...from(`p${i}@empresa.com`), text: `msg ${i}` }).uid); fake.fail = (p) => (p.includes(`/${ids[2]}/text`) ? { status: 502, code: 'ERR_UPSTREAM_UNAVAILABLE' } : undefined); const got = () => get("SELECT count(*) n FROM emails WHERE status='received'")!.n; await receive(); assert.equal(got(), 2); fake.fail = null; await receive(); assert.equal(got(), 5)
  for (let i = 0; i < 230; i++) put(BOX, 'INBOX', { ...from('lote@empresa.com'), headers: 'Precedence: bulk' }); await receive(); assert.equal(got(), 235); pass(60_000); uid = 5; fake.folders[`${BOX}/INBOX`] = []; arrive(from('depois@empresa.com')); await receive(); assert.equal(got(), 236); uid = 5000
})

// ── Texto ────────────────────────────────────────────────────────────────────

test('separa a citação sem esconder resposta', () => {
  const cut = (s: string, subject = '') => splitQuoted(s, subject).body
  assert.equal(cut('Sim\n\nOn Thu, Dec 31, 2026 at 10:00 AM X <x@y.com> wrote:\n> oi'), 'Sim'); assert.equal(cut('Sim\r\n\r\n________________________________\r\nDe: Loja <a@b.c>\r\nEnviado: quinta, 31\r\nPara: Ana\r\nAssunto: x\r\n\r\nOi'), 'Sim'); assert.equal(cut('Sim\n\n-----Mensagem original-----\nDe: x'), 'Sim'); assert.equal(cut('Sim\n> oi\n> tudo'), 'Sim')
  for (const s of ['Em 2024 comprei e paguei.\nDe: casa', '> só citação', 'Em 1 de maio, X escreveu:\n> pergunta?\nresposta embaixo', 'De: São Paulo\nPara: Recife']) assert.equal(cut(s), s)
  assert.match(cut('Veja\n\nDe: a\nEnviado: b\nPara: c\n\nimportante', 'ENC: fatura'), /importante/)
})
test('HTML recebido vira texto, rápido mesmo quando é malicioso', () => {
  assert.equal(htmlToText('<head><title>x</title></head><div>Oi<br>tudo <b>bem</b>?</div><script>alert(1)</script><ul><li>a</li><li>b</li></ul><a href="https://x.com/p">link</a>'), 'Oi\ntudo bem?\n\n- a\n- b\n\nlink (https://x.com/p)')
  const start = performance.now(); for (const s of ['<script', '<', '<a href=', '<!--', '&#', '> ', 'De: ', 'Em 1 ', '_____\n', '=?a?b?', '<a href="x">']) { const big = s.repeat(400_000 / s.length); htmlToText(big); splitQuoted(big); splitQuoted(`${s}\n`.repeat(50_000)); mailHtml(big.slice(0, 20_000)); parseAddress(big) } assert.ok(performance.now() - start < 4000, `${performance.now() - start} ms`)
  assert.ok(!mailHtml('[x](javascript:alert(1)) <img onerror=1>').match(/<img|href="java/)); assert.ok(isAutomatic({ Precedence: 'bulk' }, 'a@b.c') && !isAutomatic({ 'auto-submitted': 'no' }, 'noronha@b.c'))
  assert.deepEqual(parseHeaders('A: 1\r\n 2\r\nb: 3\r\nA: 4\r\n\r\nC: 5'), { a: '1 2 4', b: '3' })
})
