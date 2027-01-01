// WhatsApp por QR Code, com um servidor WAHA próprio. Os eventos chegam por WebSocket, aberto daqui para lá:
// assim funciona sem endereço público, e o WAHA nem precisa saber onde o Atende está.
import { now } from '../../db.ts'
import { networkError, ProviderError } from './errors.ts'
import { usageOf, WHATSAPP } from './meta.ts'
import { stored } from './store.ts'
import type { Check, Credentials, Integration, Problem, Status, TestResult } from './types.ts'

const KEY = 'waha'
type Server = { url: string; key: string }
const serverOf = (c: Credentials): Server => ({ url: c.url.replace(/\/+$/, ''), key: c.api_key })
const live = { server: null as Server | null, ready: false, problem: null as Problem | null, checked_at: null as string | null, version: '', socket: null as WebSocket | null, open: false, since: 0 }
let turn = 0
const versionOf = new WeakMap<TestResult, string>()

async function call(s: Server, method: string, path: string, body?: unknown, timeout = 30_000): Promise<Response> {
  let r: Response
  try { r = await fetch(s.url + path, { method, redirect: 'manual', signal: AbortSignal.timeout(timeout), headers: { 'x-api-key': s.key, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }) } catch (e) { throw networkError(e, 'o servidor WAHA') }
  if (r.ok) return r
  const data: any = await r.json().catch(() => null); const detail = String(data?.exception?.message ?? data?.message ?? data?.error ?? '').slice(0, 300) || null
  const e = (kind: Problem['kind'], message: string, retry = false) => new ProviderError({ kind, message, detail }, { retry, code: String(r.status) })
  if (r.status === 401 || r.status === 403) throw e('credential', 'O WAHA não aceitou a chave da API.')
  if (r.status >= 300 && r.status < 400) throw e('request', 'O endereço do WAHA redireciona para outro lugar. Informe o endereço final.')
  if (/\b463\b/.test(detail ?? '')) throw e('request', 'O WhatsApp limitou este número por falar com muitos contatos novos. Conversas já abertas continuam funcionando.')
  if (/\b475\b/.test(detail ?? '')) throw e('request', 'O número atingiu o limite do WhatsApp para contatos novos neste período.')
  if (r.status === 429 || r.status === 503) throw e('busy', 'O WAHA está ocupado. Tente de novo em instantes.', true)
  // Erro interno pode acontecer depois do envio: não insiste sozinho.
  if (r.status >= 500) throw new ProviderError({ kind: 'busy', message: 'O WAHA não conseguiu concluir o pedido.', detail }, { code: String(r.status), retry: method === 'GET' })
  throw e('request', 'O WAHA recusou o pedido.')
}
const must = () => { if (!live.server) throw new ProviderError({ kind: 'missing', message: 'O WhatsApp por QR Code não está conectado no Console.', detail: null }, { retry: true }); return live.server }

export const waha = {
  ready: () => !!live.server && live.ready,
  configured: () => !!live.server,
  get: async (path: string): Promise<any> => (await call(must(), 'GET', path)).json(),
  send: async (method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<any> => (await call(must(), method, path, body ?? (method === 'DELETE' ? undefined : {}), 60_000)).json().catch(() => null),
  /** O WAHA informa o endereço que ele acha que tem. O caminho é o que vale: o servidor é sempre o cadastrado, e a chave não vai para outro lugar. */
  async file(url: string): Promise<Response> { const u = new URL(url, 'http://waha'); if (!u.pathname.startsWith('/api/')) throw new Error('arquivo fora do WAHA'); return call(must(), 'GET', u.pathname + u.search, undefined, 60_000) },
  /** Registrados por services/whatsapp.ts. */
  onEvent: (_e: any) => {}, onOpen: () => {},
}

const EVENTS = ['message.any', 'message.ack', 'message.edited', 'message.revoked', 'session.status']
function listen(server: Server, mine: number, wait = 1000) {
  if (mine !== turn) return
  const q = new URLSearchParams([['x-api-key', server.key], ['session', '*'], ...EVENTS.map((e) => ['events', e])])
  const ws = new WebSocket(`${server.url.replace(/^http/, 'ws')}/ws?${q}`); live.socket = ws
  ws.onopen = () => { if (mine !== turn) return ws.close(); live.open = true; wait = 1000; waha.onOpen() }
  ws.onmessage = (m) => { if (mine === turn) try { waha.onEvent(JSON.parse(String(m.data))) } catch (e) { console.error('waha', (e as Error).message) } }
  ws.onclose = () => { if (mine !== turn) return; if (live.open) live.since = Date.now(); live.open = false; setTimeout(listen, wait, server, mine, Math.min(wait * 2, 30_000)).unref() }
  ws.onerror = () => {}
}
async function connect(known?: TestResult) {
  const mine = ++turn; live.socket?.close(); live.socket = null; live.open = false; live.since = Date.now(); const s = stored(KEY)
  if (!s.enabled || !s.credentials) { Object.assign(live, { server: null, ready: false, problem: null, version: '' }); return }
  const r = known ?? await verify(s.credentials); if (mine !== turn) return
  const server = serverOf(s.credentials); Object.assign(live, { server, ready: r.ok, problem: r.problem, checked_at: now(), version: versionOf.get(r) ?? live.version })
  if (r.problem?.kind !== 'credential') listen(server, mine)
}
async function verify(c: Credentials): Promise<TestResult> {
  const s = serverOf(c); const a: Check = { label: 'Servidor WAHA', ok: null, note: 'não testado' }, k: Check = { label: 'Chave da API', ok: null, note: 'não testada' }, e: Check = { label: 'Eventos ao vivo', ok: null, note: 'não testados' }; const checks = [a, k, e]; let version = ''
  const fail = (x: Check, problem: Problem, note: string): TestResult => { x.ok = false; x.note = note; return { ok: false, checks, problem } }
  try {
    const v: any = await (await call(s, 'GET', '/api/server/version', undefined, 10_000)).json()
    if (!v?.version || !v?.engine) return fail(a, { kind: 'domain', message: 'Este endereço responde, mas não parece ser um servidor WAHA.', detail: null }, 'não é um WAHA')
    a.ok = true; a.note = `versão ${v.version}`; version = `${v.version} (${v.engine})`; await call(s, 'GET', '/api/sessions?all=true', undefined, 10_000); k.ok = true; k.note = 'aceita'
  } catch (err) {
    // Erro comum: informar o endereço do próprio Atende, que também usa a porta 3000.
    if (!(err instanceof ProviderError) || err.problem.kind === 'request') return fail(a, { kind: 'domain', message: 'Este endereço responde, mas não parece ser um servidor WAHA.', detail: null }, 'não é um WAHA')
    if (err.problem.kind === 'credential') { a.ok = true; a.note = a.note === 'não testado' ? 'responde' : a.note; return fail(k, err.problem, 'recusada') }
    return fail(a, err.problem.kind === 'network' ? { ...err.problem, message: 'O servidor WAHA não respondeu. Confira se ele está ligado e se o endereço e a porta estão certos.' } : err.problem, 'não respondeu')
  }
  // Um proxy na frente costuma deixar passar as páginas e barrar o WebSocket: sem ele, nada chega.
  const opened = await new Promise<boolean>((done) => {
    const ws = new WebSocket(`${s.url.replace(/^http/, 'ws')}/ws?${new URLSearchParams({ 'x-api-key': s.key, session: '*', events: 'session.status' })}`); const end = (v: boolean) => { clearTimeout(t); ws.onclose = ws.onerror = null; try { ws.close() } catch { /* já fechado */ } done(v) }
    const t = setTimeout(end, 8000, false); ws.onopen = () => end(true); ws.onerror = ws.onclose = () => end(false)
  })
  if (!opened) return fail(e, { kind: 'pending', message: 'O WAHA responde, mas não abriu a conexão ao vivo (WebSocket). Se houver um proxy na frente, libere o caminho /ws.', detail: null }, 'não abriram')
  e.ok = true; e.note = 'funcionando'
  const r = { ok: true, checks, problem: null }; versionOf.set(r, version); return r
}
const OFFLINE: Problem = { kind: 'network', message: 'A conexão ao vivo com o WAHA caiu. O Atende está tentando reconectar e busca o que faltou quando voltar.', detail: null }

export const whatsappQr: Integration = {
  key: KEY, name: 'WhatsApp QR Code', short: 'QR Code', category: 'Canais', group: WHATSAPP,
  description: 'Conecta lendo um QR Code, como no WhatsApp Web, por um servidor WAHA seu.',
  used_by: [
    { name: 'Inbox', detail: 'Cada conta conecta o número pelo QR Code. O celular continua funcionando.' },
    { name: 'Automações e Agente IA', detail: 'O que eles respondem nesse canal é enviado.' },
    { name: 'Sem modelos nem janela de 24 horas', detail: 'A equipe pode iniciar conversas com qualquer texto.' },
  ],
  fallback: 'Sem ela, as contas não conectam números por QR Code, e os já conectados param.',
  data_notice: 'Não é uma API oficial do WhatsApp, e ele pode bloquear números que a usam, principalmente em envios em massa. As mensagens passam pelo seu servidor WAHA.',
  facts: () => (live.server ? [{ label: 'Versão do WAHA', value: live.version || '—' }, { label: 'Eventos', value: live.open ? 'Ao vivo' : 'Reconectando' }] : []),
  fields: [
    { name: 'url', label: 'Endereço do servidor WAHA', placeholder: 'http://localhost:3010', secret: false, hint: 'O Atende usa a porta 3000, que também é a padrão do WAHA. Na mesma máquina, rode o WAHA em outra.', link: { label: 'Como instalar', url: 'https://waha.devlike.pro/docs/overview/quick-start/' }, check: (v) => { try { const u = new URL(v); return !/^https?:$/.test(u.protocol) || u.username || u.search ? 'Informe só o endereço, como http://localhost:3010.' : /\/(dashboard|api)\/?$/.test(u.pathname) ? 'Informe só o endereço do servidor, sem /dashboard ou /api.' : null } catch { return 'Endereço inválido. Exemplo: http://localhost:3010' } } },
    { name: 'api_key', label: 'Chave da API', placeholder: 'WAHA_API_KEY', secret: true, hint: 'É o valor de WAHA_API_KEY no arquivo .env do WAHA.', link: { label: 'Sobre a chave', url: 'https://waha.devlike.pro/docs/how-to/security/' } },
  ],
  test_note: 'O teste confere o servidor e a chave. Nenhuma mensagem é enviada.',
  async test(c) { if (c) return verify(c); const s = stored(KEY); if (!s.credentials) return { ok: false, checks: [], problem: { kind: 'missing', message: 'Nenhum servidor WAHA configurado.', detail: null } }; const r = await verify(s.credentials); await connect(r); return r },
  connect,
  async recheck() { if (live.server && live.problem && live.problem.kind !== 'credential') await connect() },
  status(): Status {
    const s = stored(KEY); const problem = live.problem ?? (live.server && !live.open && Date.now() - live.since > 30_000 ? OFFLINE : null)
    const at = (state: Status['state'], message: string | null = null, detail: string | null = null): Status => ({ state, message, detail, source: s.credentials ? 'console' : null, server_credential: null, checked_at: live.checked_at, locked: false })
    if (s.unreadable) return at('attention', 'A chave salva não abre neste servidor: o arquivo secret.key ou a variável ATENDE_SECRET_KEY mudou. Cole a chave de novo.')
    if (!s.enabled) return at('paused', 'Pausada para todas as contas.')
    if (!s.credentials) return at('disconnected')
    return problem ? at('attention', problem.message, problem.detail) : live.ready ? at('connected') : at('attention', 'A conexão ainda não foi verificada.')
  },
  usage: () => usageOf(['qr']),
}
