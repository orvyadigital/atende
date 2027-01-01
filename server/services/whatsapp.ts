// Canal do WhatsApp: números das contas, fila de envio e mensagens recebidas.
// Os três modos só diferem em como o número conecta e em quem entrega. Daqui para dentro, tudo é igual.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { all, get, insert, json, now, run, tx, update, type Row } from '../db.ts'
import { bad, notFound } from '../lib/http.ts'
import { publish } from '../lib/realtime.ts'
import { seal, unseal } from '../lib/secrets.ts'
import { chunks, fromWhatsApp, phoneDigits, phoneLabel, toWhatsApp } from '../lib/whatsapptext.ts'
import { createContact } from '../routes/crm.ts'
import { saveUpload, UPLOAD_DIR } from '../routes/uploads.ts'
import { addEvent, addPart, createConversation, getConversation, setSender, setState, SYSTEM, touch } from './conversations.ts'
import { networkError, ProviderError } from './integrations/errors.ts'
import { explain, graph, meta, whileAccepting, type Access } from './integrations/meta.ts'
import { waha } from './integrations/waha.ts'

const HOUR = 3600_000
const later = (ms: number) => new Date(Date.now() + ms).toISOString()
type Secrets = { token?: string; app_secret?: string }

// ── Números ──────────────────────────────────────────────────────────────────

const secretsOf = (n: Row): Secrets => { try { return n.credentials ? JSON.parse(unseal(n.credentials, `whatsapp:${n.id}`)) : {} } catch { return {} } }
const accessOf = (n: Row): Access => { const s = secretsOf(n); return meta.access(s.token ?? '', s.app_secret) }
const official = (n: Row) => n.mode !== 'qr'
/** O que o servidor precisa ter conectado no Console para este número funcionar. */
const online = (n: Row) => (official(n) ? meta.ready() : waha.ready())
export const shape = (n: Row) => ({ id: n.id, mode: n.mode, name: n.name, phone: n.phone ? phoneLabel(n.phone) : null, state: n.state === 'connected' && !online(n) ? 'attention' : n.state, problem: n.problem ?? (n.state === 'connected' && !online(n) ? 'A integração está parada no Console. Fale com o suporte do Atende.' : null), token_expires_at: n.token_expires_at, checked_at: n.checked_at, phone_number_id: n.phone_number_id, waba_id: n.waba_id })
export const numbersOf = (tenantId: number) => all("SELECT * FROM whatsapp_numbers WHERE tenant_id=? AND state<>'removed' ORDER BY id", tenantId)
export function numberOf(tenantId: number, id: number): Row {
  const n = get("SELECT * FROM whatsapp_numbers WHERE id=? AND tenant_id=? AND state<>'removed'", id, tenantId)
  if (!n) throw notFound('Número não encontrado')
  return n
}
const notify = (n: Row) => publish(`t:${n.tenant_id}`, { type: 'whatsapp', id: n.id })
function setNumber(n: Row, patch: Row) {
  update('whatsapp_numbers', { id: n.id }, patch); notify(n)
  if (patch.state === 'connected') setImmediate(() => void pump())
}
/** Número que volta depois de removido retoma as conversas antigas. */
function adopt(n: Row, phone: string) {
  for (const old of all("SELECT id FROM whatsapp_numbers WHERE tenant_id=? AND phone=? AND state='removed' AND id<>?", n.tenant_id, phone, n.id)) tx(() => {
    run('UPDATE conversations SET whatsapp_number_id=? WHERE whatsapp_number_id=?', n.id, old.id)
    run('UPDATE OR IGNORE whatsapp_messages SET number_id=? WHERE number_id=?', n.id, old.id)
    run('DELETE FROM whatsapp_numbers WHERE id=?', old.id)
  })
}
const activeElsewhere = (phone: string, id: number) => get("SELECT tenant_id FROM whatsapp_numbers WHERE phone=? AND state IN ('connected','attention') AND id<>?", phone, id)
function problemText(e: unknown): string {
  if (!(e instanceof ProviderError)) { console.error('whatsapp', e); return 'Algo deu errado ao falar com o WhatsApp. Tente de novo.' }
  return e.problem.detail && ['request', 'permission', 'credential'].includes(e.problem.kind) ? `${e.problem.message} Resposta recebida: “${e.problem.detail}”` : e.problem.message
}
/** Erro do fornecedor vira resposta legível na tela. */
async function asked<T>(fn: () => Promise<T>): Promise<T> { try { return await fn() } catch (e) { if (e instanceof ProviderError) throw bad(problemText(e)); throw e } }

type Official = { mode: 'cloud' | 'coexistence'; token: string; waba_id: string; phone_number_id: string; app_secret?: string; pin?: string; expires_at?: string | null; name?: string | null; foreign?: boolean }
/** Caminho comum do manual e da janela da Meta: confere o número, registra se preciso, liga o recebimento e salva. */
async function connectOfficial(tenantId: number, userId: number, o: Official): Promise<Row> {
  const a = meta.access(o.token, o.app_secret)
  const taken = get("SELECT * FROM whatsapp_numbers WHERE phone_number_id=? AND state<>'removed'", o.phone_number_id)
  if (taken && taken.tenant_id !== tenantId) throw bad('Este número já está conectado em outra conta do Atende')
  const list = await graph('GET', `${o.waba_id}/phone_numbers`, a, { query: { fields: 'id,display_phone_number,verified_name,platform_type,is_on_biz_app', limit: '100' } })
  const info = list.data?.find((x: Row) => x.id === o.phone_number_id)
  if (!info) throw bad('Este ID de número não pertence à conta do WhatsApp informada. Confira os dois em WhatsApp > Configuração da API.')
  const phone = phoneDigits(`+${info.display_phone_number}`)
  const other = phone && activeElsewhere(phone, taken?.id ?? 0); if (other) throw bad(other.tenant_id === tenantId ? 'Este número já está conectado aqui de outra forma. Remova a conexão atual antes.' : 'Este número já está conectado em outra conta do Atende')
  if (o.mode === 'cloud' && info.platform_type !== 'CLOUD_API') {
    if (!o.pin) throw bad('Este número ainda não está registrado na Cloud API. Informe um PIN de 6 dígitos para registrar.')
    await graph('POST', `${o.phone_number_id}/register`, a, { body: { messaging_product: 'whatsapp', pin: o.pin } })
  }
  // App de outra empresa: as mensagens iriam para o endereço dela. Pede para esta conta do WhatsApp avisar o Atende.
  if (o.foreign) await whileAccepting((verify_token) => graph('POST', `${o.waba_id}/subscribed_apps`, a, { body: { override_callback_uri: meta.callback(), verify_token } }))
  else await graph('POST', `${o.waba_id}/subscribed_apps`, a)
  const n = tx(() => {
    const row = { mode: o.mode, phone, phone_number_id: o.phone_number_id, waba_id: o.waba_id, token_expires_at: o.expires_at ?? null, state: 'connected', problem: null, checked_at: now() }
    const id = taken?.id ?? insert('whatsapp_numbers', { tenant_id: tenantId, name: o.name || info.verified_name || phoneLabel(phone), created_by: userId, created_at: now(), ...row })
    update('whatsapp_numbers', { id }, { ...row, ...(o.name ? { name: o.name } : {}), credentials: seal(JSON.stringify({ token: o.token, ...(o.app_secret ? { app_secret: o.app_secret } : {}) }), `whatsapp:${id}`) })
    return get('SELECT * FROM whatsapp_numbers WHERE id=?', id)!
  })
  adopt(n, phone); setNumber(n, { state: 'connected' })
  return n
}
const SCOPES = ['whatsapp_business_messaging', 'whatsapp_business_management']
/** De qual app é o token, o que ele permite e até quando vale. */
async function inspect(token: string, ownSecret?: string): Promise<{ app_id: string; expires_at: string | null }> {
  const app = meta.app()!
  const ask = async (a: Access) => (await graph('GET', 'debug_token', a, { query: { input_token: token } })).data
  let d: Row
  // Um app só pode examinar os próprios tokens. Se for de outro, o token examina a si mesmo.
  try { d = await ask({ token: `${app.app_id}|${app.app_secret}` }) } catch (e) { if (e instanceof ProviderError && ['network', 'busy'].includes(e.problem.kind)) throw e; d = await ask(ownSecret ? { token, secret: ownSecret } : { token }) }
  if (!d?.is_valid) throw bad('A Meta diz que este token não é válido. Gere outro e copie por inteiro.')
  const missing = SCOPES.filter((s) => Array.isArray(d.scopes) && !d.scopes.includes(s)); if (missing.length) throw bad(`O token não tem a permissão ${missing.join(' nem ')}. Gere outro marcando as duas.`)
  return { app_id: String(d.app_id), expires_at: d.expires_at ? new Date(d.expires_at * 1000).toISOString() : null }
}
export async function connectManual(tenantId: number, userId: number, o: { token: string; waba_id: string; phone_number_id: string; app_secret?: string | null; pin?: string | null; name?: string | null }) {
  const app = meta.app(); if (!app || !meta.ready()) throw bad('A WhatsApp Cloud API não está conectada no Console')
  return asked(async () => {
    const t = await inspect(o.token, o.app_secret ?? undefined); const foreign = t.app_id !== app.app_id
    // Sem a chave secreta do outro app, não há como confirmar que as mensagens vêm da Meta.
    if (foreign && !o.app_secret) throw bad('Este token foi gerado em outro app da Meta. Informe também a chave secreta desse app.')
    return connectOfficial(tenantId, userId, { mode: 'cloud', token: o.token, waba_id: o.waba_id, phone_number_id: o.phone_number_id, pin: o.pin ?? undefined, name: o.name, expires_at: t.expires_at, foreign, app_secret: foreign ? o.app_secret! : undefined })
  })
}
/** Fim da janela da Meta: troca o código, que vale 5 minutos, pelo token da conta. */
export async function connectSignup(tenantId: number, userId: number, o: { mode: 'cloud' | 'coexistence'; code: string; waba_id: string; phone_number_id?: string | null; pin?: string | null; history?: boolean }) {
  const app = meta.app(); if (!app || !meta.signup(o.mode)) throw bad('Esta forma de conexão não está ativa no Console')
  return asked(async () => {
    const r = await graph('GET', 'oauth/access_token', null, { query: { client_id: app.app_id, client_secret: app.app_secret, code: o.code } })
    const a = meta.access(r.access_token); let phone_number_id = o.phone_number_id ?? ''
    // Na Coexistência, a janela devolve só a conta do WhatsApp.
    if (!phone_number_id) {
      const list = (await graph('GET', `${o.waba_id}/phone_numbers`, a, { query: { fields: 'id,is_on_biz_app', limit: '100' } })).data ?? []
      const fit = o.mode === 'coexistence' ? list.filter((x: Row) => x.is_on_biz_app) : list
      const free = fit.filter((x: Row) => !get("SELECT 1 FROM whatsapp_numbers WHERE phone_number_id=? AND state<>'removed'", x.id)); phone_number_id = (free[0] ?? fit[0])?.id ?? ''
      if (!phone_number_id) throw bad('A Meta não informou nenhum número nesta conta do WhatsApp. Abra a janela e conclua todas as etapas.')
    }
    const n = await connectOfficial(tenantId, userId, { mode: o.mode, token: r.access_token, waba_id: o.waba_id, phone_number_id, pin: o.pin ?? undefined, expires_at: r.expires_in ? later(Number(r.expires_in) * 1000) : null })
    if (o.mode === 'coexistence') for (const sync_type of ['smb_app_state_sync', ...(o.history ? ['history'] : [])])
      // Só pode ser pedido uma vez, nas primeiras 24 horas. Falhar aqui não desfaz a conexão.
      await graph('POST', `${phone_number_id}/smb_app_data`, a, { body: { messaging_product: 'whatsapp', sync_type } }).catch((e) => console.error('whatsapp sincronização', sync_type, (e as Error).message))
    return n
  })
}
/** Confere um número oficial agora. Também roda de hora em hora. */
async function checkOfficial(n: Row) {
  try {
    await graph('GET', n.phone_number_id, accessOf(n), { query: { fields: 'id,display_phone_number' } })
    const soon = n.token_expires_at && Date.parse(n.token_expires_at) - Date.now() < 7 * 24 * HOUR
    setNumber(n, { state: 'connected', checked_at: now(), problem: soon ? `O token vence em ${new Date(n.token_expires_at).toLocaleDateString('pt-BR')}. Conecte de novo antes disso para não parar.` : null })
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e
    // Instabilidade da Meta não é problema do número.
    if (e.retry) return
    setNumber(n, { state: 'attention', checked_at: now(), problem: problemText(e) })
  }
}

// QR Code
const sessionConfig = (n: Row) => ({ metadata: { 'atende.number': String(n.id) }, ignore: { status: true, groups: true, channels: true, broadcast: true }, noweb: { markOnline: false, store: { enabled: true, fullSync: false } } })
export async function connectQr(tenantId: number, userId: number, name: string): Promise<Row> {
  if (!waha.ready()) throw bad('O WhatsApp por QR Code não está conectado no Console')
  const id = insert('whatsapp_numbers', { tenant_id: tenantId, mode: 'qr', name, session: `atende-${tenantId}-${randomUUID().slice(0, 8)}`, state: 'connecting', created_by: userId, created_at: now() }); const n = get('SELECT * FROM whatsapp_numbers WHERE id=?', id)!
  try { await asked(() => waha.send('POST', '/api/sessions', { name: n.session, start: true, config: sessionConfig(n) })) } catch (e) { run('DELETE FROM whatsapp_numbers WHERE id=?', id); throw e }
  return n
}
/** Situação e imagem do QR Code. A tela pergunta a cada poucos segundos, porque ele muda. */
export async function qrOf(n: Row): Promise<{ state: string; problem: string | null; image: string | null }> {
  if (n.mode !== 'qr') throw bad('Este número não usa QR Code')
  return asked(async () => {
    const s = await waha.get(`/api/sessions/${n.session}`); sessionStatus(n, s.status, s.me)
    const cur = get('SELECT state,problem FROM whatsapp_numbers WHERE id=?', n.id)!; if (s.status !== 'SCAN_QR_CODE') return { state: cur.state, problem: cur.problem, image: null }
    const q = await waha.get(`/api/${n.session}/auth/qr`).catch((e) => { if (e instanceof ProviderError && e.code === '422') return null; throw e })
    return { state: 'connecting', problem: null, image: q?.data && /^image\/(png|jpeg|svg\+xml)$/.test(q.mimetype) ? `data:${q.mimetype};base64,${q.data}` : null }
  })
}
export async function restart(n: Row) {
  if (n.mode !== 'qr') return checkOfficial(n)
  await asked(async () => {
    try { await waha.send('POST', `/api/sessions/${n.session}/restart`) } catch (e) {
      if (!(e instanceof ProviderError) || e.code !== '404') throw e
      await waha.send('POST', '/api/sessions', { name: n.session, start: true, config: sessionConfig(n) })
    }
  })
  setNumber(n, { state: 'connecting', problem: null })
}
function sessionStatus(n: Row, status: string, me: Row | null) {
  if (status === 'WORKING') {
    const phone = phoneDigits(`+${String(me?.id ?? '').split('@')[0].split(':')[0]}`) || n.phone
    if (n.state === 'connected' && n.phone === phone && !n.problem) return
    if (phone && activeElsewhere(phone, n.id)) { setNumber(n, { state: 'attention', problem: 'Este número já está conectado de outra forma no Atende. Remova uma das conexões.' }); void waha.send('POST', `/api/sessions/${n.session}/stop`).catch(() => {}); return }
    // Outro celular leu o código: seria outro número com as conversas do antigo.
    if (n.phone && phone && phone !== n.phone) run('UPDATE conversations SET whatsapp_number_id=NULL WHERE whatsapp_number_id=?', n.id)
    if (phone) adopt(n, phone)
    setNumber(n, { state: 'connected', phone, problem: null, checked_at: now(), synced_at: n.synced_at ?? now() })
  } else if (status === 'SCAN_QR_CODE' || status === 'STARTING') { if (status === 'SCAN_QR_CODE' && n.state === 'connected') setNumber(n, { state: 'attention', problem: 'O celular desconectou este número. Leia o QR Code de novo.' }) }
  else if (status === 'FAILED' || status === 'STOPPED') {
    const problem = n.phone ? 'A conexão com o celular caiu. Gere um novo QR Code.' : 'O QR Code venceu. Gere outro.'
    if (n.state !== 'attention' || !n.problem) setNumber(n, { state: 'attention', problem })
  } else if (status?.startsWith('PASSKEY')) setNumber(n, { state: 'attention', problem: 'O WhatsApp pediu uma chave de acesso (passkey) para conectar este número. Conclua a conexão no painel do WAHA.' })
}
export async function removeNumber(n: Row) {
  if (n.mode === 'qr') await asked(() => waha.send('DELETE', `/api/sessions/${n.session}`).catch((e) => { if (!(e instanceof ProviderError) || e.code !== '404') throw e }))
  // Outro número da mesma conta do WhatsApp continua precisando dos avisos.
  else if (!get("SELECT 1 FROM whatsapp_numbers WHERE waba_id=? AND id<>? AND state<>'removed'", n.waba_id, n.id)) await graph('DELETE', `${n.waba_id}/subscribed_apps`, accessOf(n)).catch(() => {})
  tx(() => {
    for (const m of all("SELECT * FROM whatsapp_messages WHERE number_id=? AND status='queued'", n.id)) settle(m, 'O número foi removido antes do envio.')
    update('whatsapp_numbers', { id: n.id }, { state: 'removed', credentials: null, session: null, problem: null })
  })
  notify(n)
}

// ── Modelos ──────────────────────────────────────────────────────────────────

const FIELD = /\{\{\s*([\w]+)\s*\}\}/g
/** Modelos aprovados que dá para preencher só com texto no corpo. Os outros pedem arquivo ou link, que esta tela não oferece. */
export async function templatesOf(n: Row): Promise<Row[]> {
  if (!official(n)) return []
  const r = await asked(() => graph('GET', `${n.waba_id}/message_templates`, accessOf(n), { query: { fields: 'name,language,status,category,components,parameter_format', limit: '200', status: 'APPROVED' } }))
  return (r.data ?? []).filter((t: Row) => t.status === 'APPROVED' && t.category !== 'AUTHENTICATION').flatMap((t: Row) => {
    const part = (k: string) => t.components?.find((c: Row) => c.type === k); const header = part('HEADER'); const body = part('BODY')?.text ?? ''
    if (!body || (header && (header.format !== 'TEXT' || header.text.includes('{{'))) || part('BUTTONS')?.buttons?.some((b: Row) => b.url?.includes('{{') || ['COPY_CODE', 'FLOW', 'CATALOG', 'MPM', 'SPM', 'OTP'].includes(b.type)) || part('CAROUSEL') || part('LIMITED_TIME_OFFER')) return []
    return [{ name: t.name, language: t.language, category: t.category, header: header?.text ?? null, body, footer: part('FOOTER')?.text ?? null, named: t.parameter_format === 'NAMED', fields: [...new Set([...body.matchAll(FIELD)].map((m) => m[1]))] }]
  })
}
export type Template = { name: string; language: string; values: string[] }
/** Confere na Meta o modelo escolhido e devolve o texto pronto, para a conversa mostrar o que foi enviado. */
export async function fillTemplate(n: Row, t: Template): Promise<{ text: string; data: Row }> {
  const m = (await templatesOf(n)).find((x) => x.name === t.name && x.language === t.language); if (!m) throw bad('Este modelo não está mais disponível')
  const values = m.fields.map((_: string, i: number) => String(t.values?.[i] ?? '').replace(/\s+/g, ' ').trim().slice(0, 500)); if (values.some((v: string) => !v)) throw bad('Preencha todos os campos do modelo')
  const text = m.body.replace(FIELD, (_: string, k: string) => values[m.fields.indexOf(k)])
  return { text: fromWhatsApp([m.header && `*${m.header}*`, text, m.footer].filter(Boolean).join('\n\n')), data: { template: { name: m.name, language: m.language, named: m.named, fields: m.fields, values } } }
}

// ── Conversas ────────────────────────────────────────────────────────────────

/** Para a tela: por onde a resposta sai e até quando dá para escrever livremente. */
export function channelOf(conv: Row): Row | null {
  const n = conv.whatsapp_number_id && get("SELECT * FROM whatsapp_numbers WHERE id=? AND state<>'removed'", conv.whatsapp_number_id); if (!n) return null
  return { number: shape(n), to: destination(conv), official: official(n), window_until: official(n) ? windowOf(conv, n) : null }
}
function windowOf(conv: Row, n: Row): string | null {
  const last = get("SELECT max(m.created_at) at FROM whatsapp_messages m JOIN conversations c ON c.id=m.conversation_id WHERE m.number_id=? AND c.contact_id=? AND m.direction='in' AND m.status='received'", n.id, conv.contact_id)?.at
  return last ? new Date(Date.parse(last) + 24 * HOUR).toISOString() : null
}
const destination = (conv: Row) => { const to: string = conv.whatsapp_to ?? ''; if (to.startsWith('tel:')) return phoneLabel(phoneDigits(`+${to.slice(4)}`)); const p = phoneDigits(get('SELECT phone FROM contacts WHERE id=?', conv.contact_id)?.phone); return p ? phoneLabel(p) : get('SELECT name FROM contacts WHERE id=?', conv.contact_id)?.name ?? null }
/** Barra na hora o que a Meta recusaria depois. */
export function assertCanWrite(conv: Row) {
  if (conv.channel !== 'whatsapp' || !conv.whatsapp_number_id) return
  const c = channelOf(conv); if (c?.official && !(c.window_until && c.window_until > now())) throw bad('Passaram mais de 24 horas desde a última mensagem do cliente. Envie um modelo aprovado.')
}
/** Liga uma conversa nova a um número, com o telefone do contato. */
export function attach(tenantId: number, convId: number, numberId: number) {
  const n = numberOf(tenantId, numberId); const conv = getConversation(tenantId, convId)
  const known = get("SELECT address FROM whatsapp_identities WHERE tenant_id=? AND contact_id=? AND address LIKE ?", tenantId, conv.contact_id, official(n) ? 'bsuid:%' : 'chat:%')?.address
  const phone = phoneDigits(get('SELECT phone FROM contacts WHERE id=?', conv.contact_id)?.phone); const to = phone ? `tel:${phone}` : known
  if (!to) throw bad('O contato não tem um telefone com DDD. Preencha no cadastro dele.')
  update('conversations', { id: convId }, { whatsapp_number_id: n.id, whatsapp_to: to })
}

// ── Envio ────────────────────────────────────────────────────────────────────

setSender('whatsapp', (conv, partId) => {
  const n = conv.whatsapp_number_id && get("SELECT * FROM whatsapp_numbers WHERE id=? AND state<>'removed'", conv.whatsapp_number_id); if (!n || !conv.whatsapp_to) return
  const p = get('SELECT * FROM parts WHERE id=?', partId)!; const files: Row[] = json(p.attachments, []); const template = json(p.data, {} as Row).template; const text = toWhatsApp(p.body)
  const caption = files.length === 1 && text.length <= 1000 && !/^audio\//.test(files[0].type) ? text : null
  const items: Row[] = template ? [{ kind: 'template', template }] : [...(caption === null ? chunks(text).map((t) => ({ kind: 'text', text: t })) : []), ...files.map((file) => ({ kind: 'file', file, caption }))]
  for (const payload of items) insert('whatsapp_messages', { tenant_id: conv.tenant_id, number_id: n.id, part_id: partId, conversation_id: conv.id, direction: 'out', address: conv.whatsapp_to, status: 'queued', payload, send_key: randomUUID(), next_at: now(), created_at: now() })
  setImmediate(() => void pump())
})

let pumping: Promise<void> | null = null; let again = false
export function pump(): Promise<void> {
  again = true
  return pumping ??= (async () => { while (again) { again = false; await drain() } })().catch((e) => console.error('whatsapp', e)).finally(() => { pumping = null })
}
async function drain() {
  for (const m of all("SELECT * FROM whatsapp_messages WHERE status='queued' AND created_at<?", later(-23 * HOUR))) settle(m, m.reason ? `Não saiu em 24 horas. ${m.reason}` : 'Não saiu em 24 horas: o número ficou desconectado.')
  // Um número lento não atrasa os outros.
  await Promise.all(all("SELECT DISTINCT n.* FROM whatsapp_numbers n JOIN whatsapp_messages m ON m.number_id=n.id WHERE m.status='queued' AND n.state='connected'").filter(online).map((n) => drainNumber(n.id)))
}
async function drainNumber(numberId: number) {
  for (;;) {
    const n = get("SELECT * FROM whatsapp_numbers WHERE id=? AND state='connected'", numberId); if (!n || !online(n)) return
    // Respeita a ordem de cada conversa: se uma mensagem está esperando, a seguinte não passa na frente.
    const m = get("SELECT * FROM whatsapp_messages m WHERE number_id=? AND status='queued' AND next_at<=? AND NOT EXISTS (SELECT 1 FROM whatsapp_messages x WHERE x.number_id=m.number_id AND x.address=m.address AND x.status='queued' AND x.id<m.id) ORDER BY id LIMIT 1", numberId, now()); if (!m) return
    try {
      const external = official(n) ? await sendOfficial(n, m) : await sendQr(n, m)
      const done = (id: string | null) => run("UPDATE OR IGNORE whatsapp_messages SET status='sent',external_id=?,reason=NULL,next_at=NULL WHERE id=? AND status='queued'", id, m.id).changes
      // Identificação repetida não pode deixar a mensagem na fila: ela sairia de novo, sem parar.
      if (!done(external)) done(null)
      announce(m)
    } catch (e) {
      if (!(e instanceof ProviderError)) { if (!(e instanceof Unsendable)) console.error('whatsapp envio', m.id, e); settle(m, e instanceof Unsendable ? e.message : 'O Atende não conseguiu montar esta mensagem.'); continue }
      if (e.unsure) { settle(m, 'A conexão caiu durante o envio, e não deu para confirmar se a mensagem saiu. Confira no WhatsApp antes de tentar de novo.'); continue }
      if (e.retry) { update('whatsapp_messages', { id: m.id }, { attempts: m.attempts + 1, reason: e.problem.message, next_at: later(Math.min(5000 * 2 ** m.attempts, 10 * 60_000)) }); if (e.code !== '131056') return; continue }
      // O problema é do número, não da mensagem: ela espera o conserto na fila.
      if (['credential', 'permission', 'missing'].includes(e.problem.kind)) { update('whatsapp_messages', { id: m.id }, { reason: e.problem.message }); setNumber(n, { state: 'attention', problem: problemText(e) }); return }
      settle(m, problemText(e))
    }
  }
}
class Unsendable extends Error {}
const contentOf = (f: Row) => readFileSync(join(UPLOAD_DIR, f.url.replace('/uploads/', '')))
const kindOf = (mime: string) => (mime.startsWith('image/') ? 'image' : mime.startsWith('audio/') ? 'audio' : mime.startsWith('video/') ? 'video' : 'document')
async function sendOfficial(n: Row, m: Row): Promise<string> {
  const a = accessOf(n); const p = json(m.payload, {} as Row); let content: Row
  if (p.kind === 'text') content = { type: 'text', text: { body: p.text, preview_url: true } }
  else if (p.kind === 'template') {
    const t = p.template
    content = { type: 'template', template: { name: t.name, language: { code: t.language }, ...(t.values.length ? { components: [{ type: 'body', parameters: t.values.map((text: string, i: number) => ({ type: 'text', text, ...(t.named ? { parameter_name: t.fields[i] } : {}) })) }] } : {}) } }
  } else {
    const f = p.file; if (['image/gif', 'image/webp'].includes(f.type)) throw new Unsendable('A API oficial do WhatsApp não aceita GIF nem WebP. Envie como PNG ou JPG.')
    const form = new FormData(); form.set('messaging_product', 'whatsapp'); form.set('file', new Blob([contentOf(f)], { type: f.type === 'text/csv' ? 'text/plain' : f.type }), f.name)
    const media = await graph('POST', `${n.phone_number_id}/media`, a, { form }).catch((e) => { if (e instanceof ProviderError && e.unsure) { e.unsure = false; e.retry = true } throw e }) // subir de novo não duplica nada
    const type = kindOf(f.type); content = { type, [type]: { id: media.id, ...(p.caption ? { caption: p.caption } : {}), ...(type === 'document' ? { filename: f.name } : {}) } }
  }
  const to: string = m.address; const who = to.startsWith('bsuid:') ? { recipient: to.slice(6) } : { to: to.slice(4) }
  const r = await graph('POST', `${n.phone_number_id}/messages`, a, { body: { messaging_product: 'whatsapp', recipient_type: 'individual', ...who, ...content, biz_opaque_callback_data: m.send_key } })
  return r.messages?.[0]?.id ?? m.send_key
}
/** O mesmo envio aparece com identificações diferentes conforme o motor do WAHA. O trecho final é o que se repete. */
const wahaId = (v: any): string => { const s = typeof v === 'string' ? v : v?._serialized ?? v?.id ?? ''; return String(s).split('_').find((x, i) => i >= 2 || (i === 0 && !String(s).includes('_'))) ?? String(s) }
async function sendQr(n: Row, m: Row): Promise<string> {
  const p = json(m.payload, {} as Row); let chatId: string
  if (m.address.startsWith('tel:')) {
    // O número certo no WhatsApp pode não ter o nono dígito: pergunta antes de enviar.
    const r = await waha.get(`/api/contacts/check-exists?phone=${m.address.slice(4)}&session=${n.session}`); if (!r.numberExists || !r.chatId) throw new Unsendable('Este telefone não tem WhatsApp. Confira o número do contato.')
    chatId = r.chatId; const to = `chat:${chatId}`
    run("UPDATE whatsapp_messages SET address=? WHERE number_id=? AND address=? AND status='queued'", to, n.id, m.address); const conv = get('SELECT contact_id FROM conversations WHERE id=?', m.conversation_id)
    update('conversations', { id: m.conversation_id }, { whatsapp_to: to }); if (conv) remember(n.tenant_id, conv.contact_id, [to])
  } else chatId = m.address.slice(5)
  await waha.send('POST', '/api/sendSeen', { session: n.session, chatId }).catch(() => {})
  const r = p.kind === 'text' ? await waha.send('POST', '/api/sendText', { session: n.session, chatId, text: p.text })
    : await waha.send('POST', ['image/png', 'image/jpeg'].includes(p.file.type) ? '/api/sendImage' : '/api/sendFile', { session: n.session, chatId, caption: p.caption ?? undefined, file: { mimetype: p.file.type, filename: p.file.name, data: contentOf(p.file).toString('base64') } })
  return wahaId(r?.id ?? r?.key?.id ?? r?._data?.id) || m.send_key
}

const announce = (m: Row) => { const c = m.conversation_id && get('SELECT * FROM conversations WHERE id=?', m.conversation_id); if (c) touch(c, 'message') }
function settle(m: Row, reason: string) {
  tx(() => {
    update('whatsapp_messages', { id: m.id }, { status: 'failed', reason, next_at: null }); const p = get('SELECT conversation_id FROM parts WHERE id=?', m.part_id); const c = p && get('SELECT * FROM conversations WHERE id=?', p.conversation_id); if (!c) return
    addEvent(c, SYSTEM, 'whatsapp_failed'); if (c.state === 'closed') setState(c.tenant_id, c.id, 'open', SYSTEM)
  })
  announce(m)
}
export function resendPart(conv: Row, partId: number) {
  const list = all("SELECT * FROM whatsapp_messages WHERE part_id=? AND conversation_id=? AND direction='out' AND status='failed'", partId, conv.id); if (!list.length) throw bad('Esta mensagem não precisa ser reenviada')
  if (!json(get('SELECT data FROM parts WHERE id=?', partId)?.data, {} as Row).template) assertCanWrite(conv)
  const phone = phoneDigits(get('SELECT phone FROM contacts WHERE id=?', conv.contact_id)?.phone)
  // O telefone do contato pode ter sido corrigido depois da falha.
  for (const m of list) update('whatsapp_messages', { id: m.id }, { status: 'queued', reason: null, attempts: 0, send_key: randomUUID(), external_id: null, next_at: now(), created_at: now(), ...(m.address.startsWith('tel:') && phone ? { address: `tel:${phone}` } : {}) })
  touch(conv, 'message'); setImmediate(() => void pump())
}
const RANK: Record<string, number> = { queued: 0, sent: 1, delivered: 2, read: 3 }
function progress(n: Row, external: string, key: string | undefined, status: string, failure?: string): boolean {
  const m = get("SELECT * FROM whatsapp_messages WHERE number_id=? AND direction='out' AND external_id=?", n.id, external) ?? (key ? get('SELECT * FROM whatsapp_messages WHERE number_id=? AND send_key=?', n.id, key) : undefined)
  if (!m) return false
  // Falha confirmada não volta atrás por um aviso atrasado. Só a que ficou em dúvida, sem identificação.
  if (m.status === 'failed' && m.external_id) return true
  if (status === 'failed') { if (m.status !== 'failed' && RANK[m.status] < 2) settle(m, failure ?? 'O WhatsApp não conseguiu entregar.'); return true }
  if (!(status in RANK) || (m.status !== 'failed' && RANK[status] <= RANK[m.status])) return true
  run('UPDATE OR IGNORE whatsapp_messages SET status=?,external_id=?,reason=NULL,next_at=NULL WHERE id=?', status, external, m.id); announce(m)
  return true
}
/** Situação de cada resposta na conversa. Com várias mensagens, vale a pior. */
export function deliveries(convId: number): Map<number, { status: string; reason: string | null }> {
  const out = new Map<number, { status: string; reason: string | null }>(); const worst = (s: string) => (s === 'failed' ? -1 : RANK[s])
  for (const m of all("SELECT m.part_id,m.status,m.reason FROM whatsapp_messages m JOIN parts p ON p.id=m.part_id WHERE p.conversation_id=? AND m.direction='out'", convId)) { const c = out.get(m.part_id); if (!c || worst(m.status) < worst(c.status)) out.set(m.part_id, { status: m.status, reason: m.reason }) }
  return out
}

// ── Recebimento ──────────────────────────────────────────────────────────────

type File = { name: string; type: string; load: () => Promise<Response> }
type Incoming = { id: string; addresses: string[]; to: string; phone: string; name: string | null; text: string; files: File[]; echo: boolean }

function remember(tenantId: number, contactId: number, addresses: string[]) { for (const a of addresses) run('INSERT INTO whatsapp_identities (tenant_id,address,contact_id) VALUES (?,?,?) ON CONFLICT DO UPDATE SET contact_id=excluded.contact_id', tenantId, a, contactId) }
function contactFor(tenantId: number, m: Pick<Incoming, 'addresses' | 'phone' | 'name'>): Row {
  const marks = m.addresses.map(() => '?').join(','); const known = all(`SELECT * FROM whatsapp_identities WHERE tenant_id=? AND address IN (${marks})`, tenantId, ...m.addresses); let id = known.find((k) => k.contact_id)?.contact_id as number | undefined
  if (!id && m.phone) id = all("SELECT id,phone FROM contacts WHERE tenant_id=? AND phone IS NOT NULL AND phone<>'' ORDER BY id", tenantId).find((c) => phoneDigits(c.phone) === m.phone)?.id
  const name = known.find((k) => k.name)?.name ?? m.name
  id ??= createContact(tenantId, { name: (name ?? (m.phone ? phoneLabel(m.phone) : 'Contato do WhatsApp')).slice(0, 200), ...(m.phone ? { phone: phoneLabel(m.phone) } : {}) })
  const c = get('SELECT * FROM contacts WHERE id=?', id)!
  // Contato que só tinha o número como nome, ou que revelou o telefone agora.
  const patch: Row = {}; if (name && (!c.name || phoneDigits(c.name) === m.phone || c.name === 'Contato do WhatsApp') && m.phone) patch.name = name.slice(0, 200); if (!c.phone && m.phone) patch.phone = phoneLabel(m.phone); update('contacts', { id }, patch)
  remember(tenantId, id, m.addresses)
  return { ...c, ...patch }
}
/** Conversa aberta com a pessoa neste número, ou fechada há menos de um dia. Depois disso, é assunto novo. */
const currentConversation = (n: Row, contactId: number) => get("SELECT * FROM conversations WHERE whatsapp_number_id=? AND contact_id=? AND merged_into IS NULL AND (state<>'closed' OR closed_at>?) AND json_extract(attributes,'$.whatsapp_history') IS NULL ORDER BY state='closed',updated_at DESC LIMIT 1", n.id, contactId, later(-24 * HOUR))

async function take(n: Row, m: Incoming) {
  if (!m.id || get('SELECT 1 FROM whatsapp_messages WHERE number_id=? AND external_id=?', n.id, m.id)) return
  const saved: Row[] = []; const skipped: string[] = []
  for (const f of m.files.slice(0, 10)) {
    let done = false
    for (let i = 0; i < 3 && !done; i++) try { const r = await f.load(); const data = Buffer.from(await r.arrayBuffer()); saved.push(saveUpload(n.tenant_id, { name: f.name, type: f.type, data: data.toString('base64') }, true)); done = true } catch (e) { if ((e as any).statusCode === 400 || i === 2) break; await new Promise((o) => setTimeout(o, 500 * (i + 1))) }
    if (!done) skipped.push(f.name)
  }
  tx(() => {
    if (get('SELECT 1 FROM whatsapp_messages WHERE number_id=? AND external_id=?', n.id, m.id)) return
    const log = (status: string, x: Row) => insert('whatsapp_messages', { tenant_id: n.tenant_id, number_id: n.id, direction: m.echo ? 'out' : 'in', address: m.to, status, external_id: m.id, created_at: now(), ...x })
    const contact = contactFor(n.tenant_id, m); if (contact.blocked && !m.echo) { log('ignored', { reason: 'O contato está bloqueado.' }); return }
    const conv = currentConversation(n, contact.id) ?? createConversation(n.tenant_id, { contactId: contact.id, channel: 'whatsapp' })
    if (conv.whatsapp_to !== m.to || conv.whatsapp_number_id !== n.id) update('conversations', { id: conv.id }, { whatsapp_number_id: n.id, whatsapp_to: m.to })
    const suspended = get('SELECT status FROM tenants WHERE id=?', n.tenant_id)!.status === 'suspended'
    const partId = addPart(n.tenant_id, conv.id, { type: 'comment', actor: m.echo ? { type: 'user', id: null } : { type: 'contact', id: contact.id }, body: fromWhatsApp(m.text).slice(0, 20_000) || (saved.length ? '' : skipped.length ? '[arquivo]' : '[mensagem vazia]'), attachments: saved, data: { ...(skipped.length ? { skipped } : {}), ...(m.echo ? { from_phone: true } : {}) }, quiet: m.echo || suspended, outside: m.echo })
    log(m.echo ? 'sent' : 'received', { part_id: partId, conversation_id: conv.id })
  })
}
function amend(n: Row, external: string, patch: (p: Row) => Row) {
  const m = get('SELECT * FROM whatsapp_messages WHERE number_id=? AND external_id=?', n.id, external); const p = m?.part_id && get('SELECT * FROM parts WHERE id=?', m.part_id); if (!p) return
  update('parts', { id: p.id }, patch(p)); announce(m)
}
const edited = (text: string) => (p: Row) => ({ body: fromWhatsApp(text).slice(0, 20_000), data: { ...json(p.data, {}), edited: true } })
const revoked = (p: Row) => ({ body: '', attachments: [], data: { ...json(p.data, {}), revoked: true } })

/** Guarda o aviso e responde logo. O processamento vem depois, em ordem. */
export function accept(source: 'meta' | 'waha', payload: unknown) { insert('whatsapp_events', { source, payload: JSON.stringify(payload), next_at: now() }); setImmediate(() => void work()) }
let working: Promise<void> | null = null; let more = false
export function work(): Promise<void> {
  more = true
  return working ??= (async () => {
    while (more) {
      more = false
      for (const e of all('SELECT * FROM whatsapp_events WHERE next_at<=? ORDER BY id LIMIT 200', now())) {
        more = true
        try { await (e.source === 'meta' ? fromMeta(JSON.parse(e.payload)) : fromWaha(JSON.parse(e.payload))); run('DELETE FROM whatsapp_events WHERE id=?', e.id) } catch (err) {
          const wait = err instanceof TooEarly; if (!wait) console.error('whatsapp aviso', e.id, err)
          if (e.attempts >= (wait ? 3 : 4)) run('DELETE FROM whatsapp_events WHERE id=?', e.id); else update('whatsapp_events', { id: e.id }, { attempts: e.attempts + 1, next_at: later(wait ? 2000 : 30_000 * (e.attempts + 1)) })
          if (wait) setTimeout(() => void work(), 2100).unref()
        }
      }
    }
  })().catch((e) => console.error('whatsapp', e)).finally(() => { working = null })
}
/** A confirmação chegou antes de o envio terminar de ser gravado. */
class TooEarly extends Error {}

// Meta
export const secretsFor = (payload: Row): (string | undefined)[] => { const ids = new Set<string>((payload.entry ?? []).map((e: Row) => String(e.id))); return [...ids].slice(0, 50).flatMap((id) => all("SELECT * FROM whatsapp_numbers WHERE waba_id=? AND state<>'removed'", id).map((n) => secretsOf(n).app_secret)) }
async function fromMeta(payload: Row) {
  for (const entry of payload.entry ?? []) for (const c of entry.changes ?? []) {
    const v = c.value ?? {}
    if (c.field === 'account_update') {
      if (v.event === 'PARTNER_REMOVED' || v.event === 'ACCOUNT_DELETED') for (const n of all("SELECT * FROM whatsapp_numbers WHERE waba_id=? AND state<>'removed'", String(v.waba_info?.waba_id ?? entry.id))) setNumber(n, { state: 'attention', problem: 'Este número foi desconectado do Atende pelo celular ou pelo painel da Meta. Conecte de novo.' })
      continue
    }
    const n = get("SELECT * FROM whatsapp_numbers WHERE phone_number_id=? AND state<>'removed'", String(v.metadata?.phone_number_id ?? '')); if (!n) continue
    if (c.field === 'messages') {
      for (const m of v.messages ?? []) await metaMessage(n, m, v.contacts ?? [], false)
      for (const s of v.statuses ?? []) { const e = s.errors?.[0]; progress(n, s.id, s.biz_opaque_callback_data, s.status === 'played' ? 'read' : s.status, e ? problemText(explain(e)) : undefined) }
    } else if (c.field === 'smb_message_echoes') for (const m of v.message_echoes ?? []) await metaMessage(n, m, v.contacts ?? [], true)
    else if (c.field === 'smb_app_state_sync') for (const s of v.state_sync ?? []) phonebook(n, s)
    else if (c.field === 'history') { for (const h of v.history ?? []) for (const t of h.threads ?? []) importThread(n, t); for (const m of v.messages ?? []) await historyMedia(n, m) }
  }
}
const metaPerson = (phone: string | undefined, user: string | undefined) => { const digits = phoneDigits(phone ? `+${phone}` : ''); return { phone: digits, addresses: [...(digits ? [`tel:${digits}`] : []), ...(user ? [`bsuid:${user}`] : [])], to: phone ? `tel:${String(phone).replace(/\D/g, '')}` : `bsuid:${user}` } }
async function metaMessage(n: Row, m: Row, contacts: Row[], echo: boolean) {
  if (m.type === 'system') {
    // A pessoa trocou de número: a conversa continua com ela.
    const s = m.system ?? {}; const old = metaPerson(m.from, s.previous_user_id); const known = all(`SELECT contact_id FROM whatsapp_identities WHERE tenant_id=? AND contact_id IS NOT NULL AND address IN (${old.addresses.map(() => '?').join(',') || 'NULL'})`, n.tenant_id, ...old.addresses)[0]; const next = metaPerson(s.wa_id, s.user_id)
    if (known) { remember(n.tenant_id, known.contact_id, next.addresses); if (next.phone) update('contacts', { id: known.contact_id }, { phone: phoneLabel(next.phone) }); run("UPDATE conversations SET whatsapp_to=? WHERE whatsapp_number_id=? AND contact_id=? AND state<>'closed'", next.to, n.id, known.contact_id) }
    return
  }
  if (m.type === 'reaction') return
  if (m.type === 'revoke') return amend(n, m.revoke?.original_message_id, revoked)
  if (m.type === 'edit') { const x = m.edit?.message ?? {}; return amend(n, m.edit?.original_message_id, edited(x.text?.body ?? x[x.type]?.caption ?? '')) }
  const who = echo ? metaPerson(m.to, m.to_user_id) : metaPerson(m.from, m.from_user_id); if (!who.addresses.length) return
  const c = contacts.find((x) => (m.from_user_id ?? m.to_user_id) && x.user_id === (m.from_user_id ?? m.to_user_id)) ?? contacts.find((x) => x.wa_id === (echo ? m.to : m.from)) ?? contacts[0]
  await take(n, { id: m.id, ...who, name: echo ? null : c?.profile?.name ?? c?.profile?.username ?? null, echo, ...metaContent(n, m) })
}
function metaContent(n: Row, m: Row): { text: string; files: File[] } {
  const x = m[m.type] ?? {}
  switch (m.type) {
    case 'text': return { text: x.body ?? '', files: [] }
    case 'image': case 'video': case 'audio': case 'document': case 'sticker': return { text: x.caption ?? '', files: [{ name: x.filename ?? mediaName(m.type, x.mime_type), type: x.mime_type ?? '', load: () => metaFile(n, x.id) }] }
    case 'button': return { text: x.text ?? '', files: [] }
    case 'interactive': return { text: x.button_reply?.title ?? x.list_reply?.title ?? x.nfm_reply?.body ?? '[resposta interativa]', files: [] }
    case 'location': return { text: place(x.name, x.address, x.latitude, x.longitude), files: [] }
    case 'contacts': return { text: (Array.isArray(m.contacts) ? m.contacts : []).map((c: Row) => `Contato: ${c.name?.formatted_name ?? ''} ${c.phones?.map((p: Row) => p.phone).join(', ') ?? ''}`.trim()).join('\n'), files: [] }
    default: return { text: '[O cliente enviou algo que o Atende ainda não mostra. Veja no WhatsApp.]', files: [] }
  }
}
const place = (name: string, address: string, lat: unknown, lng: unknown) => ['Localização', name, address, `https://www.google.com/maps?q=${Number(lat)},${Number(lng)}`].filter(Boolean).join('\n')
const mediaName = (type: string, mime = '') => `${{ image: 'imagem', video: 'vídeo', audio: 'áudio', document: 'documento', sticker: 'figurinha' }[type] ?? 'arquivo'}.${{ 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'image/jpeg': 'jpg', 'video/mp4': 'mp4' }[mime.split(';')[0]] ?? (mime.split(';')[0].split('/')[1] || 'bin')}`
async function metaFile(n: Row, id: string): Promise<Response> {
  const a = accessOf(n); const { url } = await graph('GET', String(id), a, { query: { phone_number_id: n.phone_number_id } }); const u = new URL(url)
  // O token só vai para endereços da Meta.
  if (!process.env.META_GRAPH_URL && !(u.protocol === 'https:' && /(^|\.)(fbsbx|facebook|fbcdn|whatsapp)\.(com|net)$/.test(u.hostname))) throw new Error('endereço de arquivo inesperado')
  let r: Response; try { r = await fetch(u, { headers: { authorization: `Bearer ${a.token}`, 'user-agent': 'atende/1.0' }, signal: AbortSignal.timeout(60_000) }) } catch (e) { throw networkError(e, 'a Meta') }
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return r
}

// Coexistência: agenda e histórico do celular
function phonebook(n: Row, s: Row) {
  if (s.type !== 'contact' || s.action === 'remove') return
  const c = s.contact ?? {}; const who = metaPerson(c.phone_number, c.user_id); const name = String(c.full_name ?? c.first_name ?? '').slice(0, 200)
  // Guarda só o nome. A agenda do celular não vira contato: a pessoa entra no Atende quando conversar.
  if (name) for (const a of who.addresses) run('INSERT INTO whatsapp_identities (tenant_id,address,name) VALUES (?,?,?) ON CONFLICT DO UPDATE SET name=excluded.name', n.tenant_id, a, name)
}
function importThread(n: Row, t: Row) {
  const who = metaPerson(t.context?.wa_id ?? t.id, t.context?.user_id); const list = (t.messages ?? []).filter((m: Row) => m.id && Number(m.timestamp)); if (!who.addresses.length || !list.length) return
  tx(() => {
    const contact = contactFor(n.tenant_id, { ...who, name: t.context?.username ?? null }); const at = (m: Row) => new Date(Number(m.timestamp) * 1000).toISOString(); const times = list.map(at).sort()
    let conv = get("SELECT * FROM conversations WHERE whatsapp_number_id=? AND contact_id=? AND json_extract(attributes,'$.whatsapp_history')=1", n.id, contact.id)
    if (!conv) { conv = createConversation(n.tenant_id, { contactId: contact.id, channel: 'whatsapp', subject: 'Histórico do WhatsApp', createdAt: times[0] }); update('conversations', { id: conv.id }, { whatsapp_number_id: n.id, whatsapp_to: who.to, attributes: { whatsapp_history: 1 }, state: 'closed' }) }
    for (const m of list) {
      if (get('SELECT 1 FROM whatsapp_messages WHERE number_id=? AND external_id=?', n.id, m.id)) continue
      const mine = !m.from_user_id && phoneDigits(`+${m.from}`) === n.phone; const { text } = m.type === 'media_placeholder' ? { text: '[arquivo]' } : metaContent(n, m)
      const part = insert('parts', { tenant_id: n.tenant_id, conversation_id: conv.id, type: 'comment', author_type: mine ? 'user' : 'contact', author_id: mine ? null : contact.id, body: fromWhatsApp(text).slice(0, 20_000) || '[arquivo]', data: mine ? { from_phone: true } : {}, created_at: at(m) })
      // `ignored`: não conta como mensagem recebida agora, então não abre a janela de 24 horas nem entra no uso do mês.
      insert('whatsapp_messages', { tenant_id: n.tenant_id, number_id: n.id, part_id: part, conversation_id: conv.id, direction: mine ? 'out' : 'in', address: who.to, status: 'ignored', reason: 'Histórico', external_id: m.id, created_at: at(m) })
    }
    const span = get('SELECT min(created_at) a,max(created_at) b FROM parts WHERE conversation_id=?', conv.id)!; update('conversations', { id: conv.id }, { created_at: span.a, updated_at: span.b, closed_at: span.b })
  })
}
async function historyMedia(n: Row, m: Row) {
  const known = get('SELECT * FROM whatsapp_messages WHERE number_id=? AND external_id=?', n.id, m.id); if (!known?.part_id) return
  const { text, files } = metaContent(n, m)
  for (const f of files) try { const r = await f.load(); const up = saveUpload(n.tenant_id, { name: f.name, type: f.type, data: Buffer.from(await r.arrayBuffer()).toString('base64') }, true); amend(n, m.id, () => ({ body: fromWhatsApp(text), attachments: [up] })) } catch { /* continua como [arquivo] */ }
}

// WAHA
waha.onEvent = (e) => { if (get('SELECT 1 FROM whatsapp_numbers WHERE session=?', String(e.session ?? ''))) accept('waha', e) }
waha.onOpen = () => void catchUp()
const ACK: Record<number, string> = { [-1]: 'failed', 1: 'sent', 2: 'delivered', 3: 'read', 4: 'read' }
async function fromWaha(e: Row) {
  const n = get("SELECT * FROM whatsapp_numbers WHERE session=? AND state<>'removed'", e.session); const p = e.payload ?? {}; if (!n) return
  if (e.event === 'session.status') return sessionStatus(n, p.status, e.me)
  if (e.event === 'message.ack') { if (p.fromMe && ACK[p.ack] && !progress(n, wahaId(p.id), undefined, ACK[p.ack]) && Date.now() - Number(e.timestamp) < 60_000) throw new TooEarly(); return }
  if (e.event === 'message.edited') return amend(n, String(p.editedMessageId ?? ''), edited(String(p.body ?? '')))
  if (e.event === 'message.revoked') return amend(n, wahaId(p.before?.id ?? p.revokedMessageId ?? ''), revoked)
  if (e.event === 'message.any' || e.event === 'message') await wahaMessage(n, p)
}
async function wahaMessage(n: Row, p: Row) {
  // O que o próprio Atende enviou volta como aviso. Só interessa o que foi escrito no celular.
  if (p.fromMe && p.source === 'api') return
  const chat = String((p.fromMe ? p.to : p.from) ?? '').replace('@s.whatsapp.net', '@c.us'); const id = wahaId(p.id)
  if (!/@(c\.us|lid)$/.test(chat) || (p.fromMe && get("SELECT 1 FROM whatsapp_messages WHERE number_id=? AND external_id=?", n.id, id))) return
  let phone = chat.endsWith('@c.us') ? phoneDigits(`+${chat.split('@')[0]}`) : ''
  if (!phone) phone = phoneDigits(`+${String((await waha.get(`/api/${n.session}/lids/${encodeURIComponent(chat)}`).catch(() => null))?.pn ?? '').split('@')[0]}`)
  const d = p._data ?? {}; const name = p.fromMe ? null : d.notifyName ?? d.pushName ?? d.Info?.PushName ?? null; const media = p.media; const type = String(media?.mimetype ?? '').split(';')[0]
  const files: File[] = p.hasMedia && media ? [{ name: media.filename || mediaName(kindOf(type), type), type: media.mimetype ?? '', load: async () => { if (!media.url) throw new Error('sem arquivo'); return waha.file(media.url) } }] : []
  const text = p.location ? place(p.location.name ?? '', p.location.address ?? p.location.description ?? '', p.location.latitude, p.location.longitude) : p.vCards?.length ? p.vCards.map((v: string) => `Contato: ${/^FN[^:]*:(.+)$/m.exec(v)?.[1]?.trim() ?? ''} ${/^TEL[^:]*:(.+)$/m.exec(v)?.[1]?.trim() ?? ''}`.trim()).join('\n') : String(p.body ?? '')
  // Aviso interno do WhatsApp, sem nada para mostrar.
  if (!text && !files.length && !p.hasMedia) return
  await take(n, { id, addresses: [`chat:${chat}`, ...(phone ? [`tel:${phone}`] : [])], to: `chat:${chat}`, phone, name, text: text || (p.hasMedia && !files.length ? '[arquivo]' : ''), files, echo: !!p.fromMe })
}
let catching = false
/** Depois de uma queda, busca o que chegou enquanto o Atende estava fora. */
export async function catchUp() {
  if (catching || !waha.ready()) return
  catching = true
  try {
    const sessions: Row[] = await waha.get('/api/sessions?all=true')
    for (const n of all("SELECT * FROM whatsapp_numbers WHERE mode='qr' AND state<>'removed'")) {
      const s = sessions.find((x) => x.name === n.session); if (!s) { if (n.state !== 'attention') setNumber(n, { state: 'attention', problem: 'O WAHA não tem mais esta conexão. Gere um novo QR Code.' }); continue }
      sessionStatus(n, s.status, s.me); if (s.status !== 'WORKING' || !n.synced_at) continue
      const since = Math.floor(Date.parse(n.synced_at) / 1000) - 60; const start = now()
      try {
        for (const c of await waha.get(`/api/${n.session}/chats/overview?limit=50`)) {
          if (!/@(c\.us|lid)$/.test(c.id) || !(Number(c.lastMessage?.timestamp) >= since)) continue
          for (const m of (await waha.get(`/api/${n.session}/chats/${encodeURIComponent(c.id)}/messages?limit=100&downloadMedia=true&filter.timestamp.gte=${since}`)).sort((a: Row, b: Row) => a.timestamp - b.timestamp)) {
            // Aqui não vem a origem. Se é um envio do Atende, a identificação já está gravada.
            if (!get('SELECT 1 FROM whatsapp_messages WHERE number_id=? AND external_id=?', n.id, wahaId(m.id)) && !(m.fromMe && get("SELECT 1 FROM whatsapp_messages WHERE number_id=? AND direction='out' AND status IN ('queued','failed') AND created_at>?", n.id, new Date((since - 60) * 1000).toISOString()))) await wahaMessage(n, { ...m, source: 'app' })
          }
        }
        update('whatsapp_numbers', { id: n.id }, { synced_at: start })
      } catch (e) { if (!(e instanceof ProviderError)) throw e } // motor sem histórico: fica só o que vier ao vivo
    }
  } catch (e) { if (!(e instanceof ProviderError)) console.error('waha', e) } finally { catching = false }
}

let ticks = 0
/** A cada 20 segundos. */
export async function whatsappTick() {
  await Promise.all([pump(), work()])
  if (ticks % 15 === 0) await catchUp()
  if (ticks++ % 180 === 0 && meta.ready()) for (const n of all("SELECT * FROM whatsapp_numbers WHERE mode<>'qr' AND state<>'removed'")) await checkOfficial(n).catch((e) => console.error('whatsapp', e))
}
