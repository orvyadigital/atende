// Imita a Graph API da Meta e um servidor WAHA, com WebSocket. Usado pelos testes e na conferência visual.
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { Socket } from 'node:net'

type Row = Record<string, any>
export const APP = { id: '21202248997039', secret: 'a'.repeat(32) }, WAHA_KEY = 'chave-do-waha-de-teste'
export const fake = {
  calls: [] as { method: string; path: string; body: any; query: Row; auth: string }[], sent: [] as Row[], fail: null as null | ((path: string, body: any) => Row | 'drop' | undefined),
  numbers: [] as Row[], templates: [] as Row[], tokens: {} as Record<string, Row>, sessions: new Map<string, Row>(), history: [] as Row[], sockets: new Set<Socket>(), noSocket: false, files: 0,
}
export const reset = () => { Object.assign(fake, { calls: [], sent: [], fail: null, templates: [], history: [], noSocket: false, files: 0, numbers: [{ id: '106540352242922', display_phone_number: '+55 11 4002-8922', verified_name: 'Loja Teste', platform_type: 'CLOUD_API', waba: '102290129340398' }], tokens: { 'EAA-bom': { app_id: APP.id, is_valid: true, expires_at: 0, scopes: ['whatsapp_business_messaging', 'whatsapp_business_management'] } } }); fake.sessions.clear() }
reset()
const server = createServer(async (req, res) => {
  const parts: Buffer[] = []; for await (const c of req) parts.push(c as Buffer)
  const url = new URL(req.url!, 'http://x'); const raw = Buffer.concat(parts); const isJson = String(req.headers['content-type']).includes('json'); const body = raw.length ? (isJson ? JSON.parse(raw.toString()) : raw.toString('latin1')) : null
  const send = (code: number, b: any) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)) }
  const path = url.pathname.replace(/^\/v\d+\.0\//, '/'); const auth = String(req.headers.authorization ?? '').replace('Bearer ', ''); fake.calls.push({ method: req.method!, path, body, query: Object.fromEntries(url.searchParams), auth })
  const f = fake.fail?.(path, body); if (f === 'drop') return req.socket.destroy(); if (f) return send(f.status ?? 400, f.body ?? { error: f })
  if (path === '/arquivo' || path.startsWith('/api/files/')) { fake.files++; res.writeHead(200); return res.end('conteudo') }
  if (path.startsWith('/api/')) return wahaApi(req.method!, url, body, String(req.headers['x-api-key'] ?? ''), send)
  const app = auth === `${APP.id}|${APP.secret}`; const bad = () => send(400, { error: { code: 190, message: 'Invalid OAuth access token.' } })
  if (path === '/oauth/access_token') { if (url.searchParams.get('client_secret') !== APP.secret || url.searchParams.get('code') !== 'codigo-bom') return bad(); fake.tokens['EAA-janela'] = { ...fake.tokens['EAA-bom'] }; return send(200, { access_token: 'EAA-janela', token_type: 'bearer', expires_in: 60 * 86400 }) }
  if (path === `/${APP.id}`) return app ? send(200, { id: APP.id, name: 'Atende Teste' }) : bad()
  if (path === `/${APP.id}/subscriptions`) {
    if (!app) return bad()
    const r = await fetch(`${body.callback_url}?hub.mode=subscribe&hub.verify_token=${body.verify_token}&hub.challenge=123`).then((x) => x.text(), () => ''); return r === '123' ? send(200, { success: true }) : send(400, { error: { code: 2200, message: 'Callback verification failed' } })
  }
  if (path === '/debug_token') { const t = fake.tokens[url.searchParams.get('input_token')!]; if (app ? t?.app_id !== APP.id : auth !== url.searchParams.get('input_token')) return bad(); return send(200, { data: t ?? { is_valid: false } }) }
  if (!fake.tokens[auth]) return bad()
  const [, id, what] = path.split('/')
  if (what === 'phone_numbers') return send(200, { data: fake.numbers.filter((x) => x.waba === id) })
  if (what === 'subscribed_apps') { if (body?.override_callback_uri) { const r = await fetch(`${body.override_callback_uri}?hub.mode=subscribe&hub.verify_token=${body.verify_token}&hub.challenge=9`).then((x) => x.text(), () => ''); if (r !== '9') return send(400, { error: { code: 100, message: 'callback' } }) } return send(200, { success: true }) }
  if (what === 'register') { const n = fake.numbers.find((x) => x.id === id)!; if (body.pin !== '123456') return send(400, { error: { code: 133005, message: 'Two step verification PIN Mismatch' } }); n.platform_type = 'CLOUD_API'; return send(200, { success: true }) }
  if (what === 'message_templates') return send(200, { data: fake.templates })
  if (what === 'smb_app_data') return send(200, { request_id: 'x' })
  if (what === 'media') return send(200, { id: 'midia-1' })
  if (what === 'messages') { const wamid = `wamid.${fake.sent.length + 1}`; fake.sent.push({ via: id, id: wamid, ...body }); return send(200, { messages: [{ id: wamid }] }) }
  if (/^midia/.test(id)) return send(200, { url: `http://${req.headers.host}/arquivo`, mime_type: 'image/jpeg' })
  if (fake.numbers.some((x) => x.id === id)) return send(200, { id })
  send(404, { error: { code: 100, message: 'Unsupported get request' } })
})
function wahaApi(method: string, url: URL, body: any, key: string, send: (c: number, b: any) => void) {
  const p = url.pathname
  if (p === '/api/server/version') return key === WAHA_KEY ? send(200, { version: '2026.12.1', engine: 'NOWEB', tier: 'CORE' }) : send(401, { message: 'Unauthorized' })
  if (key !== WAHA_KEY) return send(401, { message: 'Unauthorized' })
  if (p === '/api/sessions' && method === 'GET') return send(200, [...fake.sessions.values()])
  if (p === '/api/sessions') { const s = { name: body.name, status: 'SCAN_QR_CODE', config: body.config, me: null }; fake.sessions.set(body.name, s); return send(201, s) }
  const s = /^\/api\/sessions\/([^/]+)(?:\/(\w+))?$/.exec(p)
  if (s) { const x = fake.sessions.get(s[1]); if (!x) return send(404, { message: 'Session not found' }); if (method === 'DELETE') fake.sessions.delete(s[1]); if (s[2] === 'restart') Object.assign(x, { status: 'SCAN_QR_CODE', me: null }); if (s[2] === 'stop') x.status = 'STOPPED'; return send(200, x) }
  if (p.endsWith('/auth/qr')) return send(200, { mimetype: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' })
  if (p === '/api/contacts/check-exists') { const n = url.searchParams.get('phone')!; return n.endsWith('0000') ? send(200, { numberExists: false }) : send(200, { numberExists: true, chatId: `${n.replace(/^55(\d\d)9/, '55$1')}@c.us` }) }
  if (p.includes('/lids/')) return send(200, { lid: 'x', pn: '551187776666@c.us' })
  if (/^\/api\/send(Text|Image|File)$/.test(p)) { const id = `ABC${fake.sent.length + 1}`; fake.sent.push({ path: p, id, ...body }); return send(201, { id: `true_${body.chatId}_${id}` }) }
  if (p === '/api/sendSeen') return send(201, {})
  if (p.endsWith('/chats/overview')) return send(200, [...new Set(fake.history.map((m) => m.from))].map((id) => ({ id, lastMessage: fake.history.findLast((m) => m.from === id) })))
  if (p.endsWith('/messages')) return send(200, fake.history.filter((m) => m.from === decodeURIComponent(p.split('/')[4]) && m.timestamp >= Number(url.searchParams.get('filter.timestamp.gte'))))
  send(404, { message: 'x' })
}
server.on('upgrade', (req, socket: Socket) => {
  if (fake.noSocket || !req.url!.includes(WAHA_KEY)) return socket.destroy()
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')}\r\n\r\n`)
  fake.sockets.add(socket); socket.on('close', () => fake.sockets.delete(socket)); socket.on('error', () => {}); socket.on('data', (d: Buffer) => { if ((d[0] & 15) === 8) socket.end() })
})
/** Envia um evento como o WAHA envia. */
export function emit(e: Row) { const d = Buffer.from(JSON.stringify(e)); const h = d.length < 126 ? Buffer.from([0x81, d.length]) : Buffer.from([0x81, 126, d.length >> 8, d.length & 255]); for (const s of fake.sockets) s.write(Buffer.concat([h, d])) }
export const start = (port = 0) => new Promise<string>((ok) => server.listen(port, '127.0.0.1', () => ok(`http://127.0.0.1:${(server.address() as any).port}`)))
export const stop = () => { for (const s of fake.sockets) s.destroy(); server.closeAllConnections(); server.close() }
