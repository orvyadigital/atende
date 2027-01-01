// Canal de e-mail. Cada conta usa uma caixa de verdade. Enviar: toda resposta entra numa fila no banco e sai logo depois.
// Receber: o servidor olha a caixa de entrada de tempos em tempos, o que funciona também sem endereço público.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { all, get, insert, json, now, run, tx, update, type Row } from '../db.ts'
import { bad, notFound } from '../lib/http.ts'
import { htmlToText, isAutomatic, mailHtml, mailText, parseHeaders, splitQuoted } from '../lib/mailtext.ts'
import { createContact } from '../routes/crm.ts'
import { saveUpload, UPLOAD_DIR } from '../routes/uploads.ts'
import { addEvent, addPart, createConversation, getConversation, setSender, setState, SYSTEM, touch } from './conversations.ts'
import { ProviderError } from './integrations/errors.ts'
import { mail, type Outgoing } from './integrations/hostinger.ts'

const HOUR = 3600_000
const later = (ms: number) => new Date(Date.now() + ms).toISOString()
const boxOf = (tenantId: number) => get('SELECT * FROM mailboxes WHERE tenant_id=?', tenantId)

/** Endereço da conta, ou null se ela não tem caixa ligada ou o e-mail não está conectado. */
export const emailOf = (tenant: Row) => { const b = mail.connected() ? boxOf(tenant.id) : undefined; return b ? { address: b.address as string } : null }

/** Liga uma caixa a uma conta. O que já estava na caixa fica de fora: só entra o que chegar depois. */
export async function linkMailbox(mailboxId: string, tenantId: number | null) {
  const box = mail.mailboxes().find((m) => m.id === mailboxId)
  if (!tenantId) { if (!run('DELETE FROM mailboxes WHERE mailbox_id=?', mailboxId).changes) throw notFound('Esta caixa não está ligada a nenhuma conta'); return box?.address ?? mailboxId }
  if (!box) throw notFound('Caixa não encontrada')
  if (!get('SELECT 1 FROM tenants WHERE id=?', tenantId)) throw notFound('Conta não encontrada')
  const other = get('SELECT tenant_id,address FROM mailboxes WHERE tenant_id=? AND mailbox_id<>?', tenantId, mailboxId); if (other) throw bad(`Esta conta já usa a caixa ${other.address}. Desligue-a antes.`)
  if (get('SELECT 1 FROM mailboxes WHERE tenant_id=? AND mailbox_id=?', tenantId, mailboxId)) return box.address
  let last: Row | undefined; let sent: string
  try { last = (await mail.list(mailboxId, 'INBOX', 1, 1)).data[0]; sent = await mail.sentFolder(mailboxId) } catch (e) { if (e instanceof ProviderError) throw bad(e.problem.message); throw e }
  tx(() => { run('DELETE FROM mailboxes WHERE mailbox_id=?', mailboxId); insert('mailboxes', { tenant_id: tenantId, mailbox_id: mailboxId, address: box.address, last_uid: last?.uid ?? 0, last_date: last?.date ?? null, sent_folder: sent, created_at: now() }) })
  return box.address
}

// ── Envio ────────────────────────────────────────────────────────────────────

/** Chamado dentro da mesma transação que grava a mensagem: ou as duas coisas ficam, ou nenhuma. */
setSender('email', (conv, partId) => {
  const box = mail.connected() && boxOf(conv.tenant_id); if (!box) return
  insert('emails', { tenant_id: conv.tenant_id, part_id: partId, direction: 'out', mailbox_id: box.mailbox_id, address: get('SELECT email FROM contacts WHERE id=?', conv.contact_id)?.email ?? '', status: 'queued', next_at: now(), created_at: now() })
  setImmediate(() => void pump())
})

let pumping: Promise<void> | null = null; let again = false
/** Esvazia a fila. Uma chamada por vez; quem chega no meio faz a fila ser olhada de novo. */
export function pump(): Promise<void> {
  again = true
  return pumping ??= (async () => { while (again) { again = false; await drain() } })().catch((e) => console.error('e-mail', e)).finally(() => { pumping = null })
}
async function drain() {
  for (const e of all("SELECT * FROM emails WHERE status='queued' AND unsure=0 AND created_at<?", later(-23 * HOUR))) settle(e, 'failed', e.reason ? `Não saiu em 24 horas. ${e.reason}` : 'Não saiu em 24 horas: o envio ficou parado.')
  while (mail.ready()) {
    const e = get("SELECT * FROM emails WHERE status='queued' AND unsure=0 AND next_at<=? ORDER BY next_at,id LIMIT 1", now())
    if (!e) return
    const box = boxOf(e.tenant_id); if (!box) { settle(e, 'failed', 'A conta ficou sem caixa de e-mail antes do envio.'); continue }
    // A caixa da conta pode ter mudado enquanto a mensagem esperava.
    const to = { ...e, mailbox_id: box.mailbox_id as string }
    try {
      const m = compose(to); update('emails', { id: e.id }, { mailbox_id: box.mailbox_id, subject: m.subject, sent_at: now() })
      try { await mail.send(box.mailbox_id, m) } catch (err) {
        // A mensagem original foi apagada da caixa: a resposta ainda vale, só perde a ligação com ela.
        if (!m.inReplyTo || !(err instanceof ProviderError) || err.code !== 'ERR_NOT_FOUND') throw err
        await mail.send(box.mailbox_id, { ...m, inReplyTo: undefined })
      }
      update('emails', { id: e.id }, { status: 'sent', reason: null, next_at: later(8_000) }); announce(e)
    } catch (err) {
      if (err instanceof Unsendable) { settle(e, 'failed', err.message); continue }
      if (!(err instanceof ProviderError)) { console.error('e-mail', e.id, err); settle(e, 'failed', 'O Atende não conseguiu montar este e-mail.'); continue }
      if (err.unsure) { update('emails', { id: e.id }, { unsure: 1, attempts: 0, reason: err.problem.message, next_at: later(15_000) }); return }
      const kind = err.problem.kind
      // Acesso negado pode ser da caixa inteira ou só deste destinatário, pelas listas de bloqueio da Hostinger.
      const refused = kind === 'permission' && await reaches(box.mailbox_id)
      if (kind === 'request' || refused) { settle(e, 'failed', `${refused ? 'A Hostinger não permitiu este envio. O destinatário pode estar na lista de bloqueio da conta.' : err.problem.message}${err.problem.detail ? ` Resposta recebida: “${err.problem.detail}”` : ''}`); continue }
      // Problema geral: a mensagem continua na fila e espera a conexão voltar.
      update('emails', { id: e.id }, { attempts: e.attempts + 1, reason: kind === 'permission' ? 'O token do Console não alcança a caixa desta conta.' : err.problem.message, next_at: later(mail.ready() ? Math.min(15_000 * 2 ** e.attempts, 10 * 60_000) : 0) })
      if (kind !== 'permission') return
    }
  }
}
const reaches = (mailboxId: string) => mail.list(mailboxId, 'INBOX', 1, 1).then(() => true, () => false)
class Unsendable extends Error {}

const DEMO = /(\.|@)(example|test|invalid|localhost)$|@example\.(com|net|org)$/
const clean = (s: string) => s.replace(/[\x00-\x1f<>"\\,;:@()[\]]+/g, ' ').replace(/\s+/g, ' ').trim()
function compose(e: Row): Outgoing {
  const p = get('SELECT * FROM parts WHERE id=?', e.part_id)!; const conv = getConversation(e.tenant_id, p.conversation_id); const tenant = get('SELECT * FROM tenants WHERE id=?', e.tenant_id)!
  if (!e.address) throw new Unsendable('O contato não tem e-mail. Preencha no painel de detalhes e tente de novo.')
  if (DEMO.test(e.address)) throw new Unsendable('Este é um endereço de demonstração, que não existe de verdade. Troque o e-mail do contato para enviar.')
  const files: Row[] = json(p.attachments, [])
  if (files.reduce((n, f) => n + f.size, 0) > 18 * 1024 * 1024) throw new Unsendable('Os anexos passam de 18 MB, o máximo por e-mail. Envie em mais de uma mensagem.')
  const person = p.author_type === 'user' ? get('SELECT name FROM users WHERE id=?', p.author_id)?.name : null
  const before = get("SELECT 1 FROM emails e JOIN parts p ON p.id=e.part_id WHERE p.conversation_id=? AND e.id<? AND e.status<>'failed'", conv.id, e.id)
  // Responder à última mensagem da conversa nesta caixa faz o programa do cliente juntar tudo na mesma sequência.
  const last = get('SELECT e.uid,e.folder FROM emails e JOIN parts p ON p.id=e.part_id WHERE p.conversation_id=? AND e.mailbox_id=? AND e.uid IS NOT NULL ORDER BY e.id DESC LIMIT 1', conv.id, e.mailbox_id)
  const subject = (conv.subject ?? `Sua conversa com ${tenant.name}`).replace(/[\r\n]+/g, ' ')
  return {
    to: [e.address], displayName: clean(person ? `${person} · ${tenant.name}` : tenant.name), subject: before && !/^re:/i.test(subject) ? `Re: ${subject}` : subject, text: mailText(p.body), html: mailHtml(p.body),
    ...(last ? { inReplyTo: { uid: last.uid, folder: last.folder } } : {}),
    ...(files.length ? { attachments: files.map((f) => ({ filename: f.name, contentType: f.type, content: readFileSync(join(UPLOAD_DIR, f.url.replace('/uploads/', ''))).toString('base64') })) } : {}),
  }
}

const conversationOf = (e: Row) => get('SELECT c.* FROM conversations c JOIN parts p ON p.conversation_id=c.id WHERE p.id=?', e.part_id)
const announce = (e: Row) => { const c = conversationOf(e); if (c) touch(c, 'message') }
/** Fim ruim: marca a mensagem e traz a conversa de volta, porque o cliente ficou sem resposta. */
function settle(e: Row, status: 'failed' | 'bounced', reason: string) {
  tx(() => {
    update('emails', { id: e.id }, { status, reason, next_at: null, unsure: 0 })
    const c = conversationOf(e); if (!c) return
    addEvent(c, SYSTEM, 'email_failed', { status })
    if (c.state === 'closed') setState(c.tenant_id, c.id, 'open', SYSTEM)
  })
  announce(e)
}
export function resendPart(tenantId: number, convId: number, partId: number) {
  const c = getConversation(tenantId, convId)
  const e = get("SELECT e.* FROM emails e JOIN parts p ON p.id=e.part_id WHERE p.id=? AND p.conversation_id=? AND e.direction='out'", partId, convId)
  if (!e) throw notFound('Mensagem não encontrada')
  if (!['failed', 'bounced'].includes(e.status)) throw bad('Esta mensagem não precisa ser reenviada')
  if (!emailOf({ id: tenantId })) throw bad('O envio de e-mails não está conectado nesta conta')
  update('emails', { id: e.id }, { status: 'queued', reason: null, attempts: 0, unsure: 0, provider_id: null, message_id: null, uid: null, folder: null, address: get('SELECT email FROM contacts WHERE id=?', c.contact_id)?.email ?? '', next_at: now(), created_at: now() })
  touch(c, 'message'); setImmediate(() => void pump())
}

// ── Cópia enviada ────────────────────────────────────────────────────────────

const WAITS = [60_000, 3 * 60_000, 10 * 60_000]
/**
 * A Hostinger aceita o envio sem devolver identificação. A cópia na pasta de enviados resolve duas coisas:
 * dá a identificação que liga a resposta do cliente a esta conversa e diz se um envio incerto chegou a sair.
 */
export async function confirmSent() {
  if (!mail.ready()) return
  const due = all("SELECT * FROM emails WHERE direction='out' AND uid IS NULL AND next_at<=? AND (status='sent' OR (status='queued' AND unsure=1)) ORDER BY id LIMIT 100", now())
  for (const box of new Set(due.map((e) => e.mailbox_id as string))) {
    const folder = get('SELECT sent_folder FROM mailboxes WHERE mailbox_id=?', box)?.sent_folder ?? 'INBOX.Sent'; let list: Row[]
    try { list = (await mail.list(box, folder)).data } catch (e) { if (e instanceof ProviderError) continue; throw e }
    // Do mais antigo para o mais novo, cada cópia serve a uma mensagem só: assim, dois textos iguais seguidos não se confundem.
    const copies = list.reverse().filter((m) => !get("SELECT 1 FROM emails WHERE mailbox_id=? AND folder=? AND uid=?", box, folder, m.uid))
    for (const e of due.filter((x) => x.mailbox_id === box)) {
      const i = copies.findIndex((m) => m.subject === e.subject && Date.parse(m.date) >= Date.parse(e.sent_at) - 2 * 60_000 && m.to.some((t: Row) => String(t.address).toLowerCase() === e.address.toLowerCase()))
      if (i >= 0) { const [m] = copies.splice(i, 1); update('emails', { id: e.id }, { status: 'sent', unsure: 0, reason: null, uid: m.uid, folder, message_id: m.messageId, next_at: null }); if (e.unsure) announce(e); continue }
      if (e.attempts < WAITS.length) { update('emails', { id: e.id }, { attempts: e.attempts + 1, next_at: later(WAITS[e.attempts]) }); continue }
      if (e.unsure) settle(e, 'failed', 'A conexão caiu durante o envio, e a mensagem não apareceu nos enviados. Confira com o cliente antes de tentar de novo.')
      else update('emails', { id: e.id }, { next_at: null })
    }
  }
}

// ── Recebimento ──────────────────────────────────────────────────────────────

export async function receive() {
  for (const box of all('SELECT b.*,t.status tenant_status FROM mailboxes b JOIN tenants t ON t.id=b.tenant_id')) {
    if (!mail.ready()) return
    if (!mail.mailboxes().some((m) => m.id === box.mailbox_id)) continue
    try { await readBox(box) } catch (e) { if (!(e instanceof ProviderError)) console.error('e-mail', box.address, e) } // a caixa de outra conta não espera por esta
  }
}
async function readBox(box: Row) {
  const fresh: Row[] = []
  for (let page = 1; page <= 20; page++) {
    const r = await mail.list(box.mailbox_id, 'INBOX', page)
    // A numeração recomeçou, como numa caixa restaurada: a mais nova tem número menor e data maior.
    if (page === 1 && r.data[0] && r.data[0].uid < box.last_uid && box.last_date && Date.parse(r.data[0].date) > Date.parse(box.last_date)) { box.last_uid = r.data.find((m) => Date.parse(m.date) <= Date.parse(box.last_date))?.uid ?? 0; update('mailboxes', { tenant_id: box.tenant_id }, { last_uid: box.last_uid }) }
    const mine = r.data.filter((m) => m.uid > box.last_uid); fresh.push(...mine)
    if (mine.length < r.data.length || page >= r.pagination.totalPages) break
  }
  for (const m of fresh.reverse()) {
    await take(box, m)
    update('mailboxes', { tenant_id: box.tenant_id }, { last_uid: m.uid, last_date: m.date })
  }
}
const subjectKey = (s: unknown) => String(s ?? '').replace(/^(\s*(re|res|fw|fwd|enc)\s*:)+/i, '').replace(/\s+/g, ' ').trim().toLowerCase()

async function take(box: Row, m: Row) {
  const tenant = { id: box.tenant_id as number }; const key = `${box.mailbox_id}:${m.uid}`; const from = { name: m.from?.name ? String(m.from.name).slice(0, 120) : null, email: String(m.from?.address ?? '').trim().toLowerCase() }
  if (get("SELECT 1 FROM emails WHERE tenant_id=? AND direction='in' AND (provider_id=? OR (message_id IS NOT NULL AND message_id=?))", tenant.id, key, m.messageId ?? '')) return
  const log = (status: 'received' | 'ignored', x: Row) => insert('emails', { tenant_id: tenant.id, direction: 'in', address: from.email.slice(0, 200), status, provider_id: key, mailbox_id: box.mailbox_id, folder: 'INBOX', uid: m.uid, message_id: m.messageId || null, created_at: now(), ...x })
  if (from.email === box.address.toLowerCase()) { log('ignored', { reason: 'Enviado pela própria caixa.' }); return }
  const robot = /^(mailer-daemon|postmaster)@/.test(from.email); const end = (s: string) => /\r?\n\r?\n/.test(s)
  let source: string, content: { text: string; html: string }
  // Aviso de devolução: a mensagem original vem no corpo, e é por ela que se descobre qual voltou.
  try { source = await mail.source(box.mailbox_id, 'INBOX', m.uid, robot ? 300_000 : 64_000, robot ? () => false : end); if (robot && bounced(tenant.id, source)) { log('ignored', { reason: 'Aviso de devolução.' }); return } content = await mail.text(box.mailbox_id, 'INBOX', m.uid) } catch (e) {
    if (e instanceof ProviderError && ['ERR_NOT_FOUND', '404'].includes(e.code)) { log('ignored', { reason: 'O e-mail foi apagado da caixa antes de entrar no Atende.' }); return }
    throw e
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from.email) || from.email.length > 200) { log('ignored', { reason: 'O remetente não tem um endereço válido.' }); return }
  const headers = parseHeaders(source); const files = await attachments(tenant.id, box, m)
  try {
    tx(() => {
      let contact = get('SELECT * FROM contacts WHERE tenant_id=? AND email=?', tenant.id, from.email)
      if (contact?.blocked) { log('ignored', { reason: 'O contato está bloqueado.' }); return }
      contact ??= { id: createContact(tenant.id, { name: from.name ?? from.email, email: from.email }) }
      let conv = threadOf(tenant.id, contact.id, m, headers)
      const forged = !conv?.exact && /\bdmarc=fail\b/i.test(headers['authentication-results'] ?? '')
      if (forged) conv = undefined
      const quiet = forged || box.tenant_status === 'suspended' || isAutomatic(headers, from.email) || !!get('SELECT 1 FROM mailboxes WHERE address=?', from.email)
      let target = conv?.row
      if (!target) {
        target = createConversation(tenant.id, { contactId: contact.id, channel: 'email', subject: String(m.subject ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || null })
        if (forged) update('conversations', { id: target.id }, { spam: 1 })
      } else if (quiet && target.ai_status === 'active') update('conversations', { id: target.id }, { ai_status: 'escalated' })
      const { body, quoted } = splitQuoted(content.text?.trim() ? content.text : htmlToText(String(content.html ?? '')), m.subject ?? ''); const text = body || (files.saved.length ? '' : 'E-mail sem texto.')
      const partId = addPart(tenant.id, target.id, {
        type: 'comment', actor: { type: 'contact', id: contact.id }, body: text.length > 20_000 ? `${text.slice(0, 20_000)}…` : text, attachments: files.saved, quiet,
        data: { ...(quoted ? { quoted: quoted.slice(0, 20_000) } : {}), ...(files.skipped.length ? { skipped: files.skipped } : {}) },
      })
      log('received', { part_id: partId })
    })
  } catch (e) {
    // Um e-mail que o Atende não sabe tratar não pode travar os seguintes.
    console.error('e-mail recebido', key, e)
    log('ignored', { reason: 'O Atende não conseguiu importar este e-mail. Ele continua na caixa.' })
  }
}
/**
 * A que conversa uma mensagem responde. Primeiro pela identificação da mensagem respondida; sem ela, pelo mesmo assunto
 * em conversa recente. Nos dois casos, só vale para a própria pessoa: alguém em cópia abre a conversa dele.
 */
function threadOf(tenantId: number, contactId: number, m: Row, headers: Record<string, string>): { row: Row; exact: boolean } | undefined {
  const follow = (c?: Row) => { while (c?.merged_into) c = get('SELECT * FROM conversations WHERE id=?', c.merged_into); return c?.contact_id === contactId ? c : undefined }
  const ids = [...new Set([m.inReplyTo, ...(headers['in-reply-to'] ?? '').match(/<[^<>\s]+>/g) ?? [], ...((headers.references ?? '').match(/<[^<>\s]+>/g) ?? []).reverse()].filter(Boolean))].slice(0, 30)
  for (const id of ids) { const row = follow(get('SELECT c.* FROM emails e JOIN parts p ON p.id=e.part_id JOIN conversations c ON c.id=p.conversation_id WHERE e.tenant_id=? AND e.message_id=?', tenantId, id)); if (row) return { row, exact: true } }
  if (!ids.length && !/^\s*(re|res)\s*:/i.test(m.subject ?? '')) return
  const key = subjectKey(m.subject); if (!key) return
  const row = all("SELECT * FROM conversations WHERE tenant_id=? AND contact_id=? AND channel='email' AND merged_into IS NULL AND updated_at>? ORDER BY updated_at DESC LIMIT 20", tenantId, contactId, later(-30 * 24 * HOUR)).find((c) => subjectKey(c.subject ?? `Sua conversa com ${get('SELECT name FROM tenants WHERE id=?', tenantId)!.name}`) === key)
  return row && { row, exact: false }
}
function bounced(tenantId: number, source: string): boolean {
  for (const id of new Set([...source.matchAll(/^(?:message-id|in-reply-to|references|x-original-message-id):\s*(.+(?:\r?\n[ \t].+)*)/gim)].flatMap((m) => m[1].match(/<[^<>\s]+>/g) ?? []))) {
    const e = get("SELECT * FROM emails WHERE tenant_id=? AND direction='out' AND message_id=?", tenantId, id); if (!e) continue
    // Aviso de atraso não é falha: o servidor ainda vai tentar.
    if (/^action:\s*delayed/im.test(source)) { if (e.status === 'sent') { update('emails', { id: e.id }, { status: 'delayed' }); announce(e) } return true }
    const why = /^diagnostic-code:\s*(?:smtp;)?\s*(.+(?:\r?\n[ \t].+)*)/im.exec(source)?.[1].replace(/\s+/g, ' ').slice(0, 200)
    if (!['bounced', 'failed'].includes(e.status)) settle(e, 'bounced', `O servidor do destinatário devolveu a mensagem. Confira se o endereço está certo.${why ? ` Resposta recebida: “${why}”` : ''}`)
    return true
  }
  return false
}
async function attachments(tenantId: number, box: Row, m: Row): Promise<{ saved: Row[]; skipped: string[] }> {
  const saved: Row[] = []; const skipped: string[] = []
  for (const a of (m.attachments ?? []) as Row[]) {
    const name = String(a.filename || 'anexo').replace(/[\x00-\x1f/\\]+/g, ' ').slice(0, 200)
    if (saved.length >= 10 || a.sizeBytes > 25 * 1024 * 1024) { skipped.push(name); continue }
    try { const r = await mail.attachment(box.mailbox_id, 'INBOX', m.uid, a.id); saved.push(saveUpload(tenantId, { name, type: a.contentType, data: Buffer.from(await r.arrayBuffer()).toString('base64') }, true)) } catch (e) {
      // Queda da Hostinger: a mensagem inteira fica para a próxima busca, com o anexo junto.
      if (e instanceof ProviderError && e.retry) throw e
      skipped.push(name)
    }
  }
  return { saved, skipped: skipped.slice(0, 20) }
}

let ticking = false
/** Chamado de tempos em tempos pelo servidor. */
export async function mailTick() {
  if (ticking) return
  ticking = true
  try { await pump(); await confirmSent(); await receive() } finally { ticking = false }
}
