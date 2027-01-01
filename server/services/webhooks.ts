import { createHmac } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { all, json, now, run } from '../db.ts'

export const TOPICS = ['conversation.created', 'conversation.closed', 'conversation.reopened', 'message.created', 'contact.created'] as const

function isPrivate(ip: string) {
  const v = ip.toLowerCase().replace(/^::ffff:/, '')
  if (isIP(v) === 4) {
    const [a, b] = v.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
  }
  return v === '::' || v === '::1' || /^f[cdef]/.test(v)
}
/** Impede que um tenant use webhooks para alcançar a rede interna do servidor. */
export async function assertPublicUrl(url: string) {
  const u = new URL(url)
  if (!/^https?:$/.test(u.protocol)) throw new Error('Use uma URL http ou https')
  if (process.env.ALLOW_PRIVATE_WEBHOOKS === '1') return
  const host = u.hostname.replace(/^\[|\]$/g, '')
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true })
  if (addrs.some((a) => isPrivate(a.address))) throw new Error('Endereços internos não são permitidos')
}

export function dispatch(tenantId: number, topic: (typeof TOPICS)[number], data: Record<string, any>) {
  for (const h of all('SELECT * FROM webhooks WHERE tenant_id=? AND active=1', tenantId)) {
    if (!json<string[]>(h.topics, []).includes(topic)) continue
    const payload = JSON.stringify({ topic, created_at: now(), data })
    const signature = createHmac('sha256', h.secret).update(payload).digest('hex')
    void (async () => {
      let status = 0
      try {
        await assertPublicUrl(h.url)
        const r = await fetch(h.url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(5000), headers: { 'content-type': 'application/json', 'x-atende-signature': `sha256=${signature}` }, body: payload })
        status = r.status
      } catch { /* status 0 = falha de rede */ }
      run('UPDATE webhooks SET last_status=?, last_at=? WHERE id=?', status, now(), h.id)
    })()
  }
}
