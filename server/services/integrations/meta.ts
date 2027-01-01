// WhatsApp oficial. Um app da Meta atende todas as contas: o Super Admin cadastra o app aqui, e cada conta conecta o próprio número.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { all, get, now } from '../../db.ts'
import { networkError, ProviderError } from './errors.ts'
import { stored } from './store.ts'
import type { Check, Credentials, Group, Integration, Problem, Status, TestResult } from './types.ts'

export const CLOUD = 'whatsapp-cloud', COEXISTENCE = 'whatsapp-coexistence'
export const WHATSAPP: Group = { key: 'whatsapp', name: 'WhatsApp', description: 'Recebe e envia mensagens pela API oficial da Meta ou por QR Code.', intro: 'Ative uma ou mais formas de conexão. Cada conta escolhe entre as ativas ao conectar um número.' }
export const GRAPH_VERSION = 'v27.0'
const base = () => process.env.META_GRAPH_URL ?? 'https://graph.facebook.com'
const WEBHOOK = '/api/meta/webhook'

// ── Graph API ────────────────────────────────────────────────────────────────

const hmac = (key: string, text: string | Buffer) => createHmac('sha256', key).update(text).digest('hex')
export type Access = { token: string; secret?: string }
export async function graph(method: 'GET' | 'POST' | 'DELETE', path: string, a: Access | null, o: { query?: Record<string, string>; body?: unknown; form?: FormData } = {}): Promise<any> {
  const url = new URL(`${base()}/${GRAPH_VERSION}/${path}`)
  for (const [k, v] of Object.entries(o.query ?? {})) url.searchParams.set(k, v)
  // Prova de que quem usa o token é o dono do app: um token vazado sozinho não serve, quando o app exige isso.
  if (a?.secret && !a.token.includes('|')) url.searchParams.set('appsecret_proof', hmac(a.secret, a.token))
  let res: Response
  try {
    res = await fetch(url, {
      method, signal: AbortSignal.timeout(o.form ? 60_000 : 20_000), body: o.form ?? (o.body ? JSON.stringify(o.body) : undefined),
      headers: { ...(a ? { authorization: `Bearer ${a.token}` } : {}), ...(o.body ? { 'content-type': 'application/json' } : {}) },
    })
  } catch (e) { throw networkError(e, 'a Meta') }
  const body: any = await res.json().catch(() => null)
  if (!res.ok || body?.error) throw explain(body?.error ?? {}, res.status)
  return body
}

/** Códigos que têm uma explicação própria. O terceiro item diz se vale insistir. */
const CODES: Record<number, [Problem['kind'], string, boolean?]> = {
  10: ['permission', 'O token não tem permissão para isso. Ele precisa de whatsapp_business_messaging e whatsapp_business_management.'],
  131005: ['permission', 'O token não tem permissão para enviar por este número.'],
  368: ['billing', 'A Meta bloqueou temporariamente este número por violar as políticas do WhatsApp.', true],
  131031: ['billing', 'A Meta bloqueou esta conta do WhatsApp. Veja o motivo no Gerenciador do WhatsApp.', true],
  131042: ['billing', 'Há um problema com a forma de pagamento desta conta no Gerenciador do WhatsApp.', true],
  133010: ['permission', 'Este número ainda não está registrado na Cloud API. Conecte de novo informando o PIN.'],
  133005: ['request', 'O PIN não confere. Use o PIN de verificação em duas etapas deste número.'],
  133016: ['request', 'Houve tentativas demais de registrar este número. A Meta só libera outra em até 72 horas.'],
  4: ['busy', 'A Meta recebeu pedidos demais. O envio continua em instantes.', true], 80007: ['busy', 'Esta conta do WhatsApp atingiu o limite de pedidos. O envio continua em instantes.', true],
  130429: ['busy', 'O número atingiu o limite de velocidade de envio.', true], 131056: ['busy', 'Muitas mensagens seguidas para a mesma pessoa. O envio continua em instantes.', true],
  131048: ['request', 'O WhatsApp limitou este número porque muitas mensagens foram bloqueadas ou marcadas como spam.'],
  131026: ['request', 'O WhatsApp não conseguiu entregar. O número pode não ter WhatsApp ou usar uma versão antiga.'],
  131030: ['request', 'O número do app ainda está em modo de teste, e este destinatário não está na lista permitida da Meta.'],
  131047: ['request', 'Passaram mais de 24 horas desde a última mensagem do cliente. Envie um modelo aprovado.'],
  131049: ['request', 'O WhatsApp não entregou para não enviar mensagens de marketing demais a esta pessoa. Tente outro dia.'],
  131051: ['request', 'O WhatsApp não aceita este tipo de mensagem.'], 131053: ['request', 'O WhatsApp não aceitou o arquivo.'],
  132000: ['request', 'O modelo pede uma quantidade diferente de campos.'], 132001: ['request', 'O modelo não existe neste idioma ou ainda não foi aprovado.'], 132015: ['request', 'O modelo está pausado pela Meta por baixa qualidade.'],
}
export function explain(e: any, status = 400): ProviderError {
  const code = Number(e.code) || 0; const detail = e.error_user_msg ?? e.error_data?.details ?? e.message ?? null; const c = CODES[code]
  const make = (kind: Problem['kind'], message: string, retry = false) => new ProviderError({ kind, message, detail }, { retry, code: String(code) })
  if (c) return make(c[0], c[1], c[2])
  if (code === 190 || code === 102 || status === 401) return make('credential', 'A Meta não aceitou a credencial. Ela pode estar errada, vencida ou ter sido revogada.')
  if (code === 200 || (code > 200 && code < 300)) return make('permission', 'A credencial não tem permissão para isso na Meta.')
  if (status === 429) return make('busy', 'A Meta recebeu pedidos demais. Tente de novo em instantes.', true)
  if (status >= 500 || e.is_transient || code === 1 || code === 2 || code === 131000 || code === 131016) return make('busy', 'A Meta está instável. Tente de novo em alguns minutos.', status >= 500 || !!e.is_transient)
  return make('request', 'A Meta recusou o pedido.')
}

// ── App da Meta ──────────────────────────────────────────────────────────────

type App = { app_id: string; app_secret: string; public_url: string; config_id: string }
const appOf = (c: Credentials): App => ({ app_id: c.app_id, app_secret: c.app_secret, public_url: c.public_url.replace(/\/+$/, ''), config_id: c.config_id ?? '' })
const appToken = (a: App): Access => ({ token: `${a.app_id}|${a.app_secret}` })
const verifyToken = (a: App) => hmac(a.app_secret, 'atende:webhook').slice(0, 40)

const live = { app: null as App | null, ready: false, problem: null as Problem | null, checked_at: null as string | null, name: '', webhook: false }
const coex = { config_id: '', on: false }
let turn = 0
/** Códigos aceitos por pouco tempo, enquanto o próprio servidor ou a Meta confere o endereço. */
const probes = new Set<string>()
export async function whileAccepting<T>(fn: (token: string) => Promise<T>): Promise<T> { const t = randomBytes(20).toString('hex'); probes.add(t); try { return await fn(t) } finally { probes.delete(t) } }

export const meta = {
  app: () => live.app,
  ready: () => !!live.app && live.ready,
  /** O endereço público funciona: a Meta consegue avisar das mensagens. */
  receives: () => live.webhook,
  callback: () => (live.app ? live.app.public_url + WEBHOOK : ''),
  signup: (mode: 'cloud' | 'coexistence') => (!live.app || !live.ready ? null : mode === 'cloud' ? live.app.config_id || null : coex.on ? coex.config_id : null),
  coexistence: () => coex.on,
  access: (token: string, ownSecret?: string): Access => ({ token, secret: ownSecret || live.app?.app_secret }),
  acceptsToken: (t: string) => probes.has(t) || (!!live.app && safeEqual(t, verifyToken(live.app))),
  /** Confere a assinatura com a chave do app. `ownSecret`: número ligado por um app da própria conta. */
  signed: (raw: Buffer, header: string, secrets: (string | undefined)[]) => [live.app?.app_secret, ...secrets].some((s) => s && safeEqual(header, `sha256=${hmac(s, raw)}`)),
}
const safeEqual = (a: string, b: string) => { const [x, y] = [Buffer.from(a), Buffer.from(b)]; return x.length === y.length && timingSafeEqual(x, y) }

async function connect(known?: TestResult) {
  const mine = ++turn; const s = stored(CLOUD)
  if (!s.enabled || !s.credentials) { Object.assign(live, { app: null, ready: false, problem: null, webhook: false, name: '' }); return }
  const app = appOf(s.credentials); const r = known ?? await verify(s.credentials)
  if (mine !== turn) return
  // O app vale mesmo sem o endereço público: dá para enviar. `app` precisa existir antes de assinar, porque a Meta chama de volta na hora.
  const usable = !['credential', 'network', 'busy'].includes(r.problem?.kind ?? '')
  Object.assign(live, { app, ready: usable, problem: r.problem, checked_at: now(), webhook: false, name: r.checks[0]?.ok ? r.checks[0].note : live.name })
  if (!r.ok) return
  const problem = await subscribe(app)
  if (mine !== turn) return
  live.problem = problem; live.webhook = !problem
}
/** Diz à Meta para onde mandar as mensagens. Evita configurar isso à mão no painel dela. */
async function subscribe(app: App): Promise<Problem | null> {
  const fields = ['messages', 'account_update', ...(coex.on ? ['history', 'smb_app_state_sync', 'smb_message_echoes'] : [])]
  try {
    await graph('POST', `${app.app_id}/subscriptions`, appToken(app), { body: { object: 'whatsapp_business_account', callback_url: app.public_url + WEBHOOK, verify_token: verifyToken(app), fields: fields.join(','), include_values: true } })
    return null
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e
    return { kind: 'pending', message: 'A Meta não conseguiu confirmar o endereço público. Enquanto isso, as mensagens dos clientes não chegam.', detail: e.problem.detail ?? e.problem.message }
  }
}

async function verify(c: Credentials): Promise<TestResult> {
  const app = appOf(c)
  const key: Check = { label: 'App da Meta', ok: null, note: 'não testado' }, address: Check = { label: 'Endereço público', ok: null, note: 'não testado' }, signup: Check = { label: 'Conexão interativa', ok: app.config_id ? true : null, note: app.config_id ? 'configurada' : 'sem ID da configuração' }
  const checks = [key, address, signup]; const fail = (x: Check, problem: Problem, note: string): TestResult => { x.ok = false; x.note = note; return { ok: false, checks, problem } }
  try { const r = await graph('GET', app.app_id, appToken(app), { query: { fields: 'id,name' } }); key.ok = true; key.note = r.name ?? 'aceito' } catch (e) {
    if (!(e instanceof ProviderError)) throw e
    const p = e.problem; const wrong = !['network', 'busy'].includes(p.kind)
    return fail(key, wrong ? { kind: 'credential', message: 'A Meta não aceitou o ID e a chave secreta do app. Confira os dois em Configurações do app > Básico.', detail: p.detail } : p, wrong ? 'recusado' : 'não verificado')
  }
  const seen = await whileAccepting(async (t) => {
    const challenge = randomBytes(8).toString('hex')
    try { const r = await fetch(`${app.public_url}${WEBHOOK}?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=${challenge}`, { signal: AbortSignal.timeout(10_000), redirect: 'manual' }); return r.ok && (await r.text()) === challenge } catch { return false }
  })
  if (!seen) return fail(address, { kind: 'pending', message: `${app.public_url} não chega a este servidor. Confira o domínio, o HTTPS e o proxy. Sem isso, dá para enviar, mas as mensagens dos clientes não chegam.`, detail: null }, 'não respondeu')
  address.ok = true; address.note = 'responde'
  return { ok: true, checks, problem: null }
}

async function recheck() {
  if (!live.app || live.problem?.kind === 'credential' || (live.ready && !live.problem)) return
  await connect()
}
const statusOf = (key: string, problem: Problem | null, ready: boolean, checked_at: string | null): Status => {
  const s = stored(key); const at = (state: Status['state'], message: string | null = null, detail: string | null = null): Status => ({ state, message, detail, source: s.credentials ? 'console' : null, server_credential: null, checked_at, locked: false })
  if (s.unreadable) return at('attention', 'A credencial salva não abre neste servidor: o arquivo secret.key ou a variável ATENDE_SECRET_KEY mudou. Informe de novo.')
  if (!s.enabled) return at('paused', 'Pausada para todas as contas.')
  if (!s.credentials) return at('disconnected')
  if (problem) return at('attention', problem.message, problem.detail)
  return ready ? at('connected') : at('attention', 'A conexão ainda não foi verificada.')
}
export function usageOf(modes: string[]) {
  const since = `${now().slice(0, 7)}-01`; const list = modes.map(() => '?').join(',')
  const sums = "coalesce(sum(m.direction='out' AND m.status NOT IN ('queued','failed')),0) sent, coalesce(sum(m.status='failed'),0) failed, coalesce(sum(m.status='received'),0) received"
  return {
    month: get(`SELECT ${sums} FROM whatsapp_messages m JOIN whatsapp_numbers n ON n.id=m.number_id WHERE n.mode IN (${list}) AND m.created_at>=?`, ...modes, since)!,
    numbers: all(`SELECT n.id,n.name,n.phone,n.state,n.problem,t.id tenant_id,t.name tenant,${sums} FROM whatsapp_numbers n JOIN tenants t ON t.id=n.tenant_id LEFT JOIN whatsapp_messages m ON m.number_id=n.id AND m.created_at>=? WHERE n.mode IN (${list}) AND n.state<>'removed' GROUP BY n.id ORDER BY count(m.id) DESC,n.id LIMIT 50`, since, ...modes),
  }
}

const numeric = (what: string) => (v: string) => (/^\d{5,25}$/.test(v) ? null : `${what} tem só números. Copie de novo.`)
export const whatsappCloud: Integration = {
  key: CLOUD, name: 'WhatsApp Cloud API', short: 'Cloud API', category: 'Canais', group: WHATSAPP,
  description: 'API oficial da Meta. O número fica só no Atende, sem app no celular.',
  used_by: [
    { name: 'Inbox', detail: 'Cada conta conecta os próprios números, pela janela da Meta ou com token.' },
    { name: 'Automações e Agente IA', detail: 'O que eles respondem nesse canal é enviado.' },
    { name: 'Coexistência', detail: 'Usa este mesmo app da Meta.' },
  ],
  fallback: 'Sem ela, as contas não conectam números oficiais, e os já conectados param.',
  data_notice: 'As mensagens e os arquivos passam pela Meta. Ela cobra do dono do número as mensagens enviadas com modelo.',
  facts: () => (live.app ? [...(live.name ? [{ label: 'Nome do app', value: live.name }] : []), { label: 'Recebimento', value: live.webhook ? 'Ativo' : 'Parado' }] : []),
  fields: [
    { name: 'app_id', label: 'ID do app', placeholder: '21202248997039', secret: false, hint: 'Fica no topo do painel do app. O app precisa ter o produto WhatsApp.', link: { label: 'Abrir meus apps', url: 'https://developers.facebook.com/apps' }, check: numeric('O ID do app') },
    { name: 'app_secret', label: 'Chave secreta do app', placeholder: '32 letras e números', secret: true, hint: 'Em Configurações do app > Básico. Confirma que as mensagens vêm mesmo da Meta.', link: { label: 'Como encontrar', url: 'https://developers.facebook.com/docs/development/create-an-app/app-dashboard/basic-settings/' }, check: (v) => (/^[0-9a-f]{32}$/i.test(v) ? null : 'A chave secreta tem 32 letras e números. Ela é diferente do token de acesso.') },
    { name: 'public_url', label: 'Endereço público do Atende', placeholder: 'https://atende.suaempresa.com.br', secret: false, hint: 'É por ele que a Meta entrega as mensagens. Precisa de HTTPS: localhost não funciona.', check: (v) => checkUrl(v) },
    { name: 'config_id', label: 'ID da configuração de login', placeholder: 'Opcional', secret: false, optional: true, hint: 'Libera a conexão interativa. Crie em Login do Facebook para Empresas > Configurações, com a variação Cadastro Incorporado do WhatsApp.', link: { label: 'Ver passo a passo', url: 'https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation/' }, check: numeric('O ID da configuração') },
  ],
  test_note: 'O teste confere o app e o endereço. Nenhuma mensagem é enviada.',
  async test(c) {
    if (c) return verify(c)
    const s = stored(CLOUD); if (!s.credentials) return { ok: false, checks: [], problem: { kind: 'missing', message: 'Nenhum app da Meta configurado.', detail: null } }
    const r = await verify(s.credentials); await connect(r)
    return r.ok && live.problem ? { ...r, ok: false, problem: live.problem } : r
  },
  connect, recheck, status: () => statusOf(CLOUD, live.problem, live.ready, live.checked_at),
  usage: () => ({ ...usageOf(['cloud']), webhook: live.app ? { url: live.app.public_url + WEBHOOK, token: verifyToken(live.app) } : null }),
}
function checkUrl(v: string): string | null {
  let u: URL; try { u = new URL(v) } catch { return 'Endereço inválido. Exemplo: https://atende.suaempresa.com.br' }
  if (process.env.META_GRAPH_URL) return null // servidor de testes
  if (u.protocol !== 'https:' || /^(localhost|127\.|10\.|192\.168\.)|\.local$/.test(u.hostname)) return 'A Meta só entrega em um endereço público com HTTPS. Para testar no seu computador, use um túnel, como o Cloudflare Tunnel.'
  return u.pathname !== '/' || u.search ? 'Informe só o endereço, sem nada depois do domínio.' : null
}

// ── Coexistência ─────────────────────────────────────────────────────────────

const NEEDS_CLOUD: Problem = { kind: 'pending', message: 'A Coexistência usa o app da Meta da WhatsApp Cloud API. Conecte a Cloud API primeiro.', detail: null }
const checkCoex = (): TestResult => { const ok = !!live.app && live.ready; return { ok: ok && live.webhook, checks: [{ label: 'App da Meta', ok, note: ok ? live.name || 'conectado' : 'Cloud API não conectada' }, { label: 'Recebimento de mensagens', ok: ok ? live.webhook : null, note: live.webhook ? 'ativo' : 'parado' }], problem: !ok ? NEEDS_CLOUD : live.webhook ? null : { kind: 'pending', message: 'O recebimento da Cloud API está parado, e a Coexistência depende dele. Veja o motivo na página da WhatsApp Cloud API.', detail: null } } }
export const whatsappCoexistence: Integration = {
  key: COEXISTENCE, name: 'WhatsApp Coexistência', short: 'Coexistência', category: 'Canais', group: WHATSAPP,
  description: 'API oficial com o app WhatsApp Business: o mesmo número no celular e no Atende.',
  used_by: [
    { name: 'Inbox', detail: 'Cada conta conecta pelo celular, lendo o código que a janela da Meta mostra.' },
    { name: 'Mensagens do celular', detail: 'O que a equipe responde no app aparece na conversa do Atende.' },
    { name: 'Histórico', detail: 'A conta pode trazer as conversas dos últimos 6 meses.' },
  ],
  fallback: 'Sem ela, as contas não conectam números que continuam no celular pela API oficial.',
  data_notice: 'As mensagens passam pela Meta, que cobra as enviadas pelo Atende com modelo. As do celular continuam gratuitas.',
  facts: () => [],
  fields: [{ name: 'config_id', label: 'ID da configuração de login', placeholder: '1234567890', secret: false, hint: 'Pode ser a mesma da Cloud API. A Meta só libera a Coexistência para apps aprovados como Provedor de Tecnologia.', link: { label: 'Ver requisitos', url: 'https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/' }, check: numeric('O ID da configuração') }],
  test_note: 'O teste confere a Cloud API. A configuração de login só é validada pela Meta quando alguém abre a janela de conexão.',
  async test() { return checkCoex() },
  async connect() {
    const s = stored(COEXISTENCE); const before = coex.on
    coex.on = s.enabled && !!s.credentials; coex.config_id = s.credentials?.config_id ?? ''
    if (coex.on !== before && live.app && live.ready && live.webhook) { live.problem = await subscribe(live.app); live.webhook = !live.problem }
  },
  async recheck() {},
  status: () => statusOf(COEXISTENCE, coex.on ? checkCoex().problem : null, coex.on, null),
  usage: () => usageOf(['coexistence']),
}
