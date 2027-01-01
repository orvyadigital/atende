import type { FastifyInstance } from 'fastify'
import { update } from '../db.ts'
import { admin, agent, audit } from '../lib/auth.ts'
import { bad, body, HttpError, id, oneOf, optStr, params, query, rateLimit, str } from '../lib/http.ts'
import { GRAPH_VERSION, meta } from '../services/integrations/meta.ts'
import { waha } from '../services/integrations/waha.ts'
import { accept, connectManual, connectQr, connectSignup, numberOf, numbersOf, qrOf, removeNumber, restart, secretsFor, shape, templatesOf } from '../services/whatsapp.ts'

const digits = (v: any, label: string) => { const s = str(v, label, 30).replace(/\s/g, ''); if (!/^\d{5,25}$/.test(s)) throw bad(`${label}: só números`); return s }
const pinOf = (v: any) => { const s = optStr(v, 'PIN', 10); if (s && !/^\d{6}$/.test(s)) throw bad('O PIN tem 6 números'); return s }

export default async function (app: FastifyInstance) {
  app.get('/api/whatsapp', async (req) => {
    const c = admin(req)
    return {
      numbers: numbersOf(c.tenantId).map(shape),
      // ID do app e da configuração são públicos: a janela da Meta precisa deles no navegador.
      modes: { qr: waha.ready(), cloud: meta.ready(), cloud_signup: meta.signup('cloud'), coexistence: meta.signup('coexistence') },
      meta: meta.app() ? { app_id: meta.app()!.app_id, version: GRAPH_VERSION, receives: meta.receives(), public_url: meta.app()!.public_url } : null,
    }
  })
  const connecting = (c: ReturnType<typeof admin>) => rateLimit(`whatsapp:${c.tenantId}`, 10, 60_000)
  app.post('/api/whatsapp/cloud', async (req) => {
    const c = admin(req); connecting(c); const b = body(req); const token = str(b.token, 'token de acesso', 1000)
    if (!/^[\x21-\x7e]+$/.test(token)) throw bad('Token de acesso: há espaço ou caractere inválido. Copie de novo.')
    const secret = optStr(b.app_secret, 'chave secreta do app', 100); if (secret && !/^[0-9a-f]{32}$/i.test(secret)) throw bad('A chave secreta do app tem 32 letras e números')
    const n = await connectManual(c.tenantId, c.userId, { token, phone_number_id: digits(b.phone_number_id, 'ID do número'), waba_id: digits(b.waba_id, 'ID da conta do WhatsApp'), app_secret: secret, pin: pinOf(b.pin), name: optStr(b.name, 'nome', 60) })
    audit(c, 'whatsapp.connected', n.name, { mode: n.mode }, req.ip); return { id: n.id }
  })
  app.post('/api/whatsapp/signup', async (req) => {
    const c = admin(req); connecting(c); const b = body(req); const mode = oneOf(b.mode, ['cloud', 'coexistence'] as const, 'Modo')
    const n = await connectSignup(c.tenantId, c.userId, { mode, code: str(b.code, 'código da Meta', 2000), waba_id: digits(b.waba_id, 'ID da conta do WhatsApp'), phone_number_id: b.phone_number_id ? digits(b.phone_number_id, 'ID do número') : null, pin: pinOf(b.pin), history: b.history === true })
    audit(c, 'whatsapp.connected', n.name, { mode }, req.ip); return { id: n.id }
  })
  app.post('/api/whatsapp/qr', async (req) => { const c = admin(req); connecting(c); const n = await connectQr(c.tenantId, c.userId, str(body(req).name, 'nome', 60)); audit(c, 'whatsapp.connected', n.name, { mode: 'qr' }, req.ip); return { id: n.id } })
  app.get('/api/whatsapp/:id/qr', async (req) => qrOf(numberOf(admin(req).tenantId, id(params(req).id))))
  app.post('/api/whatsapp/:id/restart', async (req) => { const c = admin(req); connecting(c); const n = numberOf(c.tenantId, id(params(req).id)); await restart(n); return shape(numberOf(c.tenantId, n.id)) })
  app.patch('/api/whatsapp/:id', async (req) => { const c = admin(req); const n = numberOf(c.tenantId, id(params(req).id)); update('whatsapp_numbers', { id: n.id }, { name: str(body(req).name, 'nome', 60) }); return { ok: true } })
  app.delete('/api/whatsapp/:id', async (req) => { const c = admin(req); const n = numberOf(c.tenantId, id(params(req).id)); await removeNumber(n); audit(c, 'whatsapp.removed', n.name, { mode: n.mode }, req.ip); return { ok: true } })
  app.get('/api/whatsapp/:id/templates', async (req) => templatesOf(numberOf(agent(req).tenantId, id(params(req).id))))

  // ── Avisos da Meta ─────────────────────────────────────────────────────────
  app.get('/api/meta/webhook', async (req, reply) => {
    const q = query(req); if (q['hub.mode'] !== 'subscribe' || !meta.acceptsToken(String(q['hub.verify_token'] ?? ''))) throw new HttpError(403, 'Código de verificação inválido')
    return reply.type('text/plain').send(String(q['hub.challenge'] ?? '').slice(0, 200))
  })
  await app.register(async (raw) => {
    // A assinatura cobre os bytes exatos: o corpo só vira objeto depois de conferido.
    raw.removeContentTypeParser('application/json')
    raw.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, b, done) => done(null, b))
    raw.post('/api/meta/webhook', { bodyLimit: 10 * 1024 * 1024 }, async (req) => {
      const bytes = req.body as Buffer; let payload: any = null
      try { payload = JSON.parse(bytes.toString('utf8')) } catch { /* recusado abaixo */ }
      if (!payload || payload.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry) || !meta.signed(bytes, String(req.headers['x-hub-signature-256'] ?? ''), secretsFor(payload))) throw new HttpError(401, 'Assinatura inválida')
      accept('meta', payload); return { ok: true }
    })
  })
}
