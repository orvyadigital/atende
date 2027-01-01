// Canal de e-mail pela Mail API da Hostinger. Um token alcança as caixas de um domínio, e cada conta do Atende usa uma delas.
import { all, get, now } from '../../db.ts'
import { networkError, ProviderError } from './errors.ts'
import { stored } from './store.ts'
import type { Check, Credentials, Integration, Problem, Status, TestResult } from './types.ts'

const KEY = 'hostinger'
const base = () => process.env.HOSTINGER_MAIL_URL ?? 'https://api.mail.hostinger.com'
type Row = Record<string, any>

// ── Chamadas à API ───────────────────────────────────────────────────────────

async function request(token: string, method: 'GET' | 'POST', path: string, body?: unknown, timeout = 30_000): Promise<Response> {
  let r: Response
  try { r = await fetch(`${base()}/api/v1${path}`, { method, signal: AbortSignal.timeout(timeout), headers: { authorization: `Bearer ${token}`, 'user-agent': 'atende/1.0', accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }) } catch (e) { throw networkError(e, 'a Hostinger') }
  if (r.ok) return r
  const data: any = await r.json().catch(() => null); const code = String(data?.code ?? r.status)
  const fields = data?.params && typeof data.params === 'object' ? Object.values(data.params).flat().filter((x) => typeof x === 'string').join(' ') : ''
  const detail = [data?.error, fields].filter(Boolean).join(' ').slice(0, 300) || null
  const e = (kind: Problem['kind'], message: string, o: { retry?: boolean; unsure?: boolean } = {}) => new ProviderError({ kind, message, detail }, { ...o, code })
  if (r.status === 401) throw e('credential', 'A Hostinger não aceitou este token. Ele pode estar incompleto ou ter sido revogado.')
  if (code === 'ERR_OVER_QUOTA' || code === 'ERR_PAYWALL' || r.status === 402) throw e('billing', 'O plano de e-mail na Hostinger chegou ao limite.', { retry: true })
  if (r.status === 429) throw e('busy', 'A Hostinger recebeu pedidos demais. O Atende tenta de novo em instantes.', { retry: true })
  if (r.status === 403) throw e('permission', 'O token não tem acesso a esta caixa ou a esta ação.')
  // Num envio, erro interno pode acontecer depois de a mensagem ter sido aceita.
  if (r.status >= 500) throw e('busy', 'A Hostinger está instável. Tente de novo em alguns minutos.', { retry: true, unsure: true })
  throw e('request', 'A Hostinger recusou o pedido.')
}
const json = async (token: string, method: 'GET' | 'POST', path: string, body?: unknown, timeout?: number): Promise<any> => (await request(token, method, path, body, timeout)).json()

// ── Estado da conexão ────────────────────────────────────────────────────────

export type Mailbox = { id: string; address: string }
const live = { token: null as string | null, mailboxes: [] as Mailbox[], ready: false, problem: null as Problem | null, checked_at: null as string | null, failures: 0, quiet_until: 0 }
let turn = 0
const boxesOf = new WeakMap<TestResult, Mailbox[]>()

async function connect(known?: TestResult) {
  const mine = ++turn; const s = stored(KEY)
  if (!s.enabled || !s.credentials) { Object.assign(live, { token: null, mailboxes: [], ready: false, problem: null }); return }
  const r = known ?? await verify(s.credentials)
  // Se o token mudou enquanto este era conferido, o resultado já não vale.
  if (mine !== turn) return
  const keep = !boxesOf.has(r) && live.token === s.credentials.api_key
  Object.assign(live, { token: s.credentials.api_key, mailboxes: keep ? live.mailboxes : boxesOf.get(r) ?? [], ready: r.ok, problem: r.problem, checked_at: now(), failures: 0 })
}
async function recheck() {
  const kind = live.problem?.kind
  if (!live.token || (live.ready && !kind) || kind === 'credential') return
  // Limite do plano só o uso real confirma. Libera nova tentativa e mantém o aviso até uma dar certo.
  if (kind === 'billing') { live.ready = true; return }
  return connect()
}
/** O uso real também informa o estado. Recusa de uma mensagem específica não é problema da conexão. */
async function use<T>(fn: (token: string) => Promise<T>, sending = false): Promise<T> {
  const token = live.token; if (!token) throw new ProviderError({ kind: 'missing', message: 'O e-mail não está conectado no Console.', detail: null }, { retry: true })
  try {
    const r = await fn(token)
    // Ler uma caixa não prova que o envio voltou: só um envio apaga aviso de limite.
    if (token === live.token && (sending || live.problem?.kind !== 'billing')) { live.failures = 0; if (live.ready) live.problem = null }
    return r
  } catch (e) {
    if (e instanceof ProviderError && token === live.token) {
      if (e.code === 'ERR_RATE_LIMITED' || e.code === '429') live.quiet_until = Date.now() + 60_000
      if (e.problem.kind === 'credential' || (e.problem.kind === 'billing' && sending)) { live.ready = false; live.problem = e.problem }
      // Uma instabilidade pode ser caso isolado. Três seguidas já não são.
      else if (['busy', 'network'].includes(e.problem.kind) && ++live.failures >= 3) live.problem = e.problem
    }
    throw e
  }
}
const at = (mailbox: string, rest: string) => `/mailboxes/${encodeURIComponent(mailbox)}${rest}`
const inFolder = (mailbox: string, folder: string, rest: string) => at(mailbox, `/folders/${encodeURIComponent(folder)}/messages${rest}`)

export type Outgoing = { to: string[]; displayName: string; subject: string; text: string; html: string; attachments?: { filename: string; content: string; contentType: string }[]; inReplyTo?: { uid: number; folder: string } }

/** Porta de entrada para o resto do servidor. */
export const mail = {
  connected: () => !!live.token,
  /** Vale tentar agora. Depois de um aviso de excesso de pedidos, espera um minuto: insistir bloqueia o servidor inteiro. */
  ready: () => !!live.token && live.ready && Date.now() >= live.quiet_until,
  mailboxes: () => live.mailboxes,
  send: (mailbox: string, m: Outgoing): Promise<void> => use(async (t) => { await request(t, 'POST', at(mailbox, '/send'), m, 60_000) }, true),
  /** Do mais novo para o mais antigo. */
  list: (mailbox: string, folder: string, page = 1, perPage = 100): Promise<{ data: Row[]; pagination: { totalPages: number } }> => use((t) => json(t, 'GET', inFolder(mailbox, folder, `?sort=-uid&page=${page}&perPage=${perPage}`))),
  text: (mailbox: string, folder: string, uid: number): Promise<{ text: string; html: string }> => use(async (t) => (await json(t, 'GET', inFolder(mailbox, folder, `/${uid}/text`))).data),
  attachment: (mailbox: string, folder: string, uid: number, id: string): Promise<Response> => use((t) => request(t, 'GET', inFolder(mailbox, folder, `/${uid}/attachments/${encodeURIComponent(id)}`), undefined, 60_000)),
  /** Começo da mensagem original. Os cabeçalhos ficam no início, então não é preciso baixar os anexos. */
  source: (mailbox: string, folder: string, uid: number, limit: number, done: (s: string) => boolean): Promise<string> => use(async (t) => {
    const r = await request(t, 'GET', inFolder(mailbox, folder, `/${uid}/source`)); const reader = r.body!.getReader(); const parts: Uint8Array[] = []; let size = 0
    while (size < limit) { const { value, done: end } = await reader.read(); if (end) break; parts.push(value); size += value.length; if (done(Buffer.concat(parts).toString('latin1'))) break }
    await reader.cancel().catch(() => {}); return Buffer.concat(parts).toString('latin1').slice(0, limit)
  }),
  async sentFolder(mailbox: string): Promise<string> { const r = await use((t) => json(t, 'GET', at(mailbox, '/folders?perPage=100'))); return r.data.find((f: Row) => /sent/i.test(f.specialUse ?? ''))?.path ?? 'INBOX.Sent' },
}

// ── Teste ────────────────────────────────────────────────────────────────────

/** Só consulta: nenhum e-mail é enviado. */
async function verify(c: Credentials): Promise<TestResult> {
  const token: Check = { label: 'Token', ok: null, note: 'não testado' }, boxes: Check = { label: 'Caixas de e-mail', ok: null, note: 'não testadas' }, reading: Check = { label: 'Leitura das mensagens', ok: null, note: 'não testada' }; const checks = [token, boxes, reading]
  const fail = (x: Check, problem: Problem, note: string, list?: Mailbox[]): TestResult => { x.ok = false; x.note = note; const r = { ok: false, checks, problem }; if (list) boxesOf.set(r, list); return r }
  let list: Mailbox[] = []
  try { list = ((await json(c.api_key, 'GET', '/me')).data?.mailboxes ?? []).map((m: Row) => ({ id: String(m.resourceId), address: String(m.address).toLowerCase() })) } catch (e) { if (!(e instanceof ProviderError)) throw e; return fail(token, e.problem, e.problem.kind === 'credential' ? 'recusado' : 'não verificado') }
  token.ok = true; token.note = 'aceito'
  if (!list.length) return fail(boxes, { kind: 'permission', message: 'O token não alcança nenhuma caixa. Crie a caixa na Hostinger ou gere um token com acesso a ela.', detail: null }, 'nenhuma', list)
  boxes.ok = true; boxes.note = list.length === 1 ? list[0].address : `${list.length} encontradas`
  try { await json(c.api_key, 'GET', inFolder(list[0].id, 'INBOX', '?perPage=1')) } catch (e) {
    if (!(e instanceof ProviderError)) throw e
    return fail(reading, e.problem.kind === 'permission' ? { kind: 'permission', message: 'O token não pode ler nem enviar mensagens. Gere outro com a permissão de ações SMTP/IMAP.', detail: e.problem.detail } : e.problem, 'falhou', list)
  }
  reading.ok = true; reading.note = 'permitida'
  const r = { ok: true, checks, problem: null }; boxesOf.set(r, list); return r
}

// ── Catálogo ─────────────────────────────────────────────────────────────────

function status(): Status {
  const s = stored(KEY); const at = (state: Status['state'], message: string | null = null, detail: string | null = null): Status => ({ state, message, detail, source: s.credentials ? 'console' : null, server_credential: null, checked_at: live.checked_at, locked: false })
  if (s.unreadable) return at('attention', 'O token salvo não abre neste servidor: o arquivo secret.key ou a variável ATENDE_SECRET_KEY mudou. Cole o token de novo.')
  if (!s.enabled) return at('paused', 'Pausada para todas as contas.')
  if (!s.credentials) return at('disconnected')
  if (live.problem) return at('attention', live.problem.message, live.problem.detail)
  return live.ready ? at('connected') : at('attention', 'A conexão ainda não foi verificada.')
}
function usage() {
  const since = `${now().slice(0, 7)}-01`; const sums = "coalesce(sum(e.direction='out' AND e.status NOT IN ('queued','failed')),0) sent, coalesce(sum(e.status IN ('bounced','complained','failed')),0) failed, coalesce(sum(e.status='received'),0) received"
  const linked = all(`SELECT b.mailbox_id id,b.address,t.id tenant_id,t.name tenant,${sums} FROM mailboxes b JOIN tenants t ON t.id=b.tenant_id LEFT JOIN emails e ON e.tenant_id=t.id AND e.created_at>=? GROUP BY t.id`, since)
  return {
    month: get(`SELECT ${sums} FROM emails e WHERE e.created_at>=?`, since)!, queued: get("SELECT count(*) n FROM emails WHERE status='queued'")!.n,
    // `lost`: caixa ligada a uma conta que o token atual não alcança.
    mailboxes: [...live.mailboxes.map((m) => ({ ...m, ...linked.find((l) => l.id === m.id), lost: false })), ...linked.filter((l) => !live.mailboxes.some((m) => m.id === l.id)).map((l) => ({ ...l, lost: live.ready }))],
    tenants: all("SELECT id,name FROM tenants WHERE status<>'suspended' ORDER BY name"),
    last_failure: get("SELECT e.created_at at,e.reason message,t.name tenant FROM emails e JOIN tenants t ON t.id=e.tenant_id WHERE e.status IN ('bounced','complained','failed') AND e.reason IS NOT NULL AND e.created_at>=? ORDER BY e.id DESC LIMIT 1", since) ?? null,
  }
}

export const hostinger: Integration = {
  key: KEY, name: 'Hostinger Mail', category: 'Canais',
  description: 'Envia e recebe os e-mails do atendimento por caixas da Hostinger.',
  used_by: [
    { name: 'Respostas da equipe', detail: 'Saem da caixa da conta e aparecem na pasta Enviados dela.' },
    { name: 'Inbox', detail: 'O que chega na caixa vira conversa.' },
    { name: 'Automações e Agente IA', detail: 'O que eles respondem nesse canal também é enviado.' },
  ],
  fallback: 'Sem ela, as respostas no canal E-mail ficam só no Atende e não chegam ao cliente.',
  data_notice: 'O token dá acesso de leitura e envio às caixas escolhidas. O Atende lê só a caixa de entrada e os enviados das caixas ligadas a uma conta, e não apaga nem marca mensagens.',
  facts: () => (live.token ? [{ label: 'Caixas ao alcance', value: String(live.mailboxes.length) }] : []),
  fields: [{
    name: 'api_key', label: 'Token da Mail API', placeholder: 'Cole o token', secret: true,
    hint: 'No hPanel, abra E-mails, o seu domínio e Agentic Mail > API access. Marque as ações SMTP/IMAP. O token da API geral da Hostinger não funciona aqui.',
    link: { label: 'Ver passo a passo', url: 'https://docs.hostinger.com/emails/agentic-mail' },
    check: (v) => (v.length < 20 ? 'O token parece incompleto. Copie de novo.' : null),
  }],
  test_note: 'O teste lê a lista de caixas e confere o acesso. Nenhum e-mail é enviado.',
  async test(c) { if (c) return verify(c); const s = stored(KEY); if (!s.credentials) return { ok: false, checks: [], problem: { kind: 'missing', message: 'Nenhum token da Hostinger configurado.', detail: null } }; const r = await verify(s.credentials); await connect(r); return r },
  connect, recheck, status, usage,
}
