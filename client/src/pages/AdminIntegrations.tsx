import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { AlertTriangle, ArrowLeft, CheckCircle2, Circle, CirclePause, ExternalLink, XCircle } from 'lucide-react'
import { api, del, patch, post, useApi, type Row } from '../lib/api.ts'
import { dateTime, num, plural } from '../lib/format.ts'
import type { useToasts } from '../lib/store.tsx'
import { BrandIcon } from '../components/BrandIcon.tsx'
import { WHATSAPP_KIND, WhatsAppIcon } from '../components/WhatsAppIcon.tsx'
import { Kpis } from '../components/charts.tsx'
import { NumberState } from './WhatsApp.tsx'
import { Badge, Confirm, Empty, Field, PageBody, PanelHead, SecretField, Table } from '../components/ui.tsx'

type Toasts = Pick<ReturnType<typeof useToasts>, 'toast' | 'run'>

const STATE: Record<string, [string, string]> = { connected: ['Conectada', 'green'], attention: ['Requer atenção', 'red'], paused: ['Pausada', 'yellow'], disconnected: ['Não conectada', ''] }
const StateBadge = ({ s }: { s: string }) => <Badge color={STATE[s][1]}>{STATE[s][0]}</Badge>

// ── Catálogo ─────────────────────────────────────────────────────────────────

export function Integrations() {
  const r = useApi<Row[]>('/api/admin/integrations')
  return <>
    <PanelHead title="Integrações" />
    <PageBody r={r}>{() => <>
      <p className="muted">O que você conecta aqui vale para todas as contas.</p>
      {[...new Set(r.data!.map((i) => i.category))].map((category) => <section key={category} className="stack tight">
        <h2>{category}</h2>
        <div className="cards">{r.data!.filter((i, n, all) => i.category === category && (!i.group || all.findIndex((x) => x.group?.key === i.group.key) === n)).map((i) => i.group ? <GroupCard key={i.group.key} g={i.group} list={r.data!.filter((x) => x.group?.key === i.group.key)} /> : <Card key={i.key} i={i} />)}</div>
      </section>)}
    </>}</PageBody>
  </>
}
/** Um problema em qualquer uma aparece já no card; fora isso, basta uma conectada. */
const stateOf = (list: Row[]) => ['attention', 'connected', 'paused'].find((s) => list.some((i) => i.state === s)) ?? 'disconnected'
function GroupCard({ g, list }: { g: Row; list: Row[] }) {
  const state = stateOf(list); const on = list.filter((i) => i.state === 'connected').map((i) => i.short); const bad = list.filter((i) => i.state === 'attention').map((i) => i.short)
  return <Link to={`/admin/integrations/groups/${g.key}`} className="card stack tight">
    <div className="row" style={{ justifyContent: 'space-between' }}><BrandIcon brand={g.key} /><StateBadge s={state} /></div><h3>{g.name}</h3>
    <p className="muted grow">{g.description}</p>
    {bad.length > 0 && <p className="small bad">Verifique: {bad.join(', ')}.</p>}
    {on.length > 0 && <p className="small muted">{on.length === 1 ? 'Ativa' : 'Ativas'}: {on.join(', ')}.</p>}
    <span className="strong small">{state === 'disconnected' ? 'Conectar' : 'Gerenciar'} →</span>
  </Link>
}
/** As formas de conexão de um mesmo serviço. */
export function IntegrationGroup() {
  const { group = '' } = useParams(); const r = useApi<Row[]>('/api/admin/integrations'); const list = r.data?.filter((i) => i.group?.key === group) ?? []; const g = list[0]?.group
  return <>
    <header className="panel-head"><Link className="icon-btn plain" to="/admin/integrations" aria-label="Voltar para Integrações"><ArrowLeft size={17} /></Link>{g && <BrandIcon brand={g.key} size={32} />}<h1>{g?.name ?? 'Integração'}</h1></header>
    <PageBody r={r}>{() => !g ? <Empty title="Integração não encontrada" action={<Link className="btn" to="/admin/integrations">Ver integrações</Link>} /> : <>
      <p className="muted">{g.intro}</p>
      <div className="cards">{list.map((i) => <Link key={i.key} to={`/admin/integrations/${i.key}`} className="card stack tight">
        <div className="row wrap" style={{ rowGap: 6 }}>{WHATSAPP_KIND[i.key] && <WhatsAppIcon kind={WHATSAPP_KIND[i.key]} />}<h3 style={{ flex: '1 0 auto' }}>{i.short}</h3><StateBadge s={i.state} /></div>
        <p className="muted grow">{i.description}</p>
        {i.state === 'attention' && <p className="small bad">{i.message}</p>}
        <span className="strong small">{i.state === 'disconnected' ? 'Conectar' : 'Gerenciar'} →</span>
      </Link>)}</div></>}</PageBody>
  </>
}
function Card({ i }: { i: Row }) {
  return <Link to={`/admin/integrations/${i.key}`} className="card stack tight">
    <div className="row" style={{ justifyContent: 'space-between' }}><BrandIcon brand={i.logo} /><StateBadge s={i.state} /></div><h3>{i.name}</h3>
    <p className="muted grow">{i.description}</p>
    {i.state === 'attention' && <p className="small bad">{i.message}</p>}
    <span className="strong small">{i.state === 'disconnected' ? 'Conectar' : 'Gerenciar'} →</span>
  </Link>
}

// ── Página de uma integração ─────────────────────────────────────────────────

/** Blocos que só fazem sentido para uma integração, abaixo dos que são comuns a todas. */
type Extra = { usage: Row; reload: () => Promise<void>; run: Toasts['run'] }
const EXTRA: Record<string, (p: Extra) => React.ReactNode> = { anthropic: AiUsage, hostinger: MailboxUsage, 'whatsapp-cloud': WhatsAppUsage, 'whatsapp-coexistence': WhatsAppUsage, waha: WhatsAppUsage }

export function IntegrationPage({ toasts }: { toasts: Toasts }) {
  const { key = '' } = useParams()
  return <Detail key={key} id={key} {...toasts} />
}
function Detail({ id, toast, run }: { id: string } & Toasts) {
  const url = `/api/admin/integrations/${id}`; const r = useApi<Row>(url); const i = r.data; const Extra = EXTRA[id]
  const enable = (enabled: boolean) => run(async () => { await patch(url, { enabled }); await r.reload() }, enabled ? 'Integração ativada' : 'Integração pausada em todas as contas')
  return <>
    <header className="panel-head">
      <Link className="icon-btn plain" to={i?.group ? `/admin/integrations/groups/${i.group.key}` : '/admin/integrations'} aria-label="Voltar"><ArrowLeft size={17} /></Link>
      {i && <BrandIcon brand={i.logo} size={32} />}<h1>{i?.name ?? 'Integração'}</h1>{i && <StateBadge s={i.state} />}
      {i && isLinked(i) && !i.locked && <div className="row end">{i.state === 'paused' ? <button className="btn live" onClick={() => enable(true)}>Ativar</button> : <button className="btn" onClick={() => enable(false)}>Pausar</button>}</div>}
    </header>
    <PageBody r={r}>{() => <>
      {i!.message && <div className={`notice ${i!.state === 'attention' ? 'red' : ''}`} role="status">
        {i!.state === 'paused' ? <CirclePause size={17} /> : <AlertTriangle size={17} />}
        <div><p>{i!.message}{i!.state === 'paused' && ` ${i!.fallback}`}</p>{i!.detail && <p className="small">Resposta recebida: “{i!.detail}”</p>}</div>
      </div>}
      <div className="grid2">
        <Connection i={i!} url={url} reload={r.reload} toast={toast} run={run} />
        <section className="card stack">
          <h3>Onde é usada</h3>
          <ul className="stack tight">{i!.used_by.map((u: Row) => <li key={u.name}><span className="strong">{u.name}</span><br /><span className="muted">{u.detail}</span></li>)}</ul>
          <p className="muted small">{i!.fallback}</p>
          <p className="muted small">{i!.data_notice}</p>
        </section>
      </div>
      {Extra && i!.usage && isLinked(i!) && <Extra usage={i!.usage} reload={r.reload} run={run} />}
    </>}</PageBody>
  </>
}

const isSaved = (i: Row) => i.fields.every((f: Row) => f.saved || f.optional)
/** Parte opcional que não rodou ou está desligada não é falha, mas também não é "tudo certo". */
const working = (t: Row) => (t.checks.every((c: Row) => c.ok) ? 'Tudo funcionando.' : 'Funciona, mas nem tudo está ativo.')
const isLinked = (i: Row) => isSaved(i) || i.source === 'server'

/** Campo, teste e credencial salva. Os erros ficam aqui, ao lado do campo, em vez de passarem num aviso. */
function Connection({ i, url, reload, toast, run }: { i: Row; url: string; reload: () => Promise<void> } & Toasts) {
  const [draft, setDraft] = useState<Record<string, string>>({}); const [editing, setEditing] = useState(false); const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState<'test' | 'save' | null>(null); const [result, setResult] = useState<Row | null>(null)
  const card = useRef<HTMLElement>(null); const focusCard = () => card.current?.focus()
  const linked = isLinked(i); const form = editing || !linked
  // Com mais de um campo, dá para mudar os outros sem colar o segredo de novo.
  const keeps = (f: Row) => editing && f.secret && !!f.saved && i.fields.length > 1
  const filled = i.fields.every((f: Row) => draft[f.name]?.trim() || f.optional || keeps(f)); const values = () => Object.fromEntries(i.fields.map((f: Row) => [f.name, draft[f.name]?.trim() ?? '']))
  const edit = () => { setDraft(Object.fromEntries(i.fields.filter((f: Row) => !f.secret && f.saved).map((f: Row) => [f.name, f.saved]))); setEditing(true); setResult(null) }

  const attempt = async (kind: 'test' | 'save', fn: () => Promise<Row>) => {
    setBusy(kind); setResult(null)
    try { return await fn() } catch (e) { setResult({ ok: false, checks: [], text: (e as Error).message }); return null } finally { setBusy(null) }
  }
  const test = async () => {
    const t = await attempt('test', () => post(`${url}/test`, form ? { credentials: values() } : {}))
    if (!t) return
    // Na conexão em uso, a explicação do problema já aparece no topo da página.
    setResult({ ...t, text: t.ok ? (form ? `${working(t)} Salve para começar a usar.` : working(t)) : form ? t.problem.message : null, detail: form ? t.problem?.detail : null })
    if (!form) await reload()
  }
  const save = async () => {
    const s = await attempt('save', () => api(url, 'PUT', { credentials: values() }))
    if (!s) return
    if (!s.saved) return setResult({ ...s.test, text: `${s.test.problem.message} Nada foi salvo.`, detail: s.test.problem.detail })
    setResult({ ...s.test, text: s.test.ok ? working(s.test) : null }); setDraft({}); setEditing(false); await reload()
    const good = s.state === 'connected'; if (s.test.ok && !good) setResult(null); toast(good ? 'Integração conectada' : 'Salvo, mas a conexão requer atenção', { error: !good }); focusCard()
  }
  const remove = () => run(async () => { await del(url); setResult(null); await reload(); focusCard() }, 'Credencial removida')

  return <section className="card stack" ref={card} tabIndex={-1} aria-label="Conexão" style={{ outline: 0 }}>
    <h3>Conexão</h3>
    {form ? <form className="stack" onSubmit={(e) => { e.preventDefault(); if (filled && !busy) void save() }}>
      {linked && <p className="muted">A conexão atual continua valendo até você salvar.</p>}
      {i.fields.map((f: Row, n: number) => {
        const change = (v: string) => { setDraft({ ...draft, [f.name]: v }); setResult(null) }; const value = draft[f.name] ?? ''; const kind = result?.ok === false && result.problem?.kind
        const hint = <>{keeps(f) ? 'Deixe em branco para manter a atual.' : f.hint} {f.link && <a className="link nowrap" href={f.link.url} target="_blank" rel="noreferrer">{f.link.label}<ExternalLink size={12} style={{ marginLeft: 3, verticalAlign: '-1px' }} /></a>}</>
        if (f.secret) return <SecretField key={f.name} label={f.label} placeholder={keeps(f) ? f.saved : f.placeholder} value={value} autoFocus={editing && n === 0} readOnly={!!busy} invalid={kind === 'credential'} hint={hint} onChange={change} />
        return <Field key={f.name} label={f.label} hint={hint}><input className="input" value={value} placeholder={f.placeholder} readOnly={!!busy} aria-invalid={kind === 'domain' || undefined} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(e) => change(e.target.value)} /></Field>
      })}
      <div className="row wrap">
        <button type="button" className="btn outline" disabled={!filled || !!busy} onClick={test}>{busy === 'test' ? 'Testando…' : 'Testar'}</button>
        <button className="btn primary" disabled={!filled || !!busy}>{busy === 'save' ? 'Salvando…' : 'Salvar'}</button>
        {linked && <button type="button" className="btn plain" disabled={!!busy} onClick={() => { setEditing(false); setDraft({}); setResult(null); focusCard() }}>Cancelar</button>}
      </div>
    </form> : <>
      <div>
        {i.source === 'server' ? <div className="kv"><span>Credencial</span><span>{i.server_credential[0].toUpperCase() + i.server_credential.slice(1)}</span></div> : i.fields.filter((f: Row) => f.saved).map((f: Row) => <div key={f.name} className="kv"><span>{f.label}</span><code className="cut">{f.saved}</code></div>)}
        {i.facts.map((f: Row) => <div key={f.label} className="kv"><span>{f.label}</span><span className="cut">{f.value}</span></div>)}
        {i.source === 'console' && <div className="kv"><span>Salva por</span><span>{i.saved_by ?? 'Usuário removido'}, {dateTime(i.saved_at)}</span></div>}
        {i.checked_at && <div className="kv"><span>Verificada</span><span>{dateTime(i.checked_at)}</span></div>}
      </div>
      {i.source === 'server' && <p className="muted small">Uma credencial salva aqui passa a valer no lugar da do servidor.</p>}
      <div className="row wrap">
        <button className="btn outline" disabled={!!busy || i.locked} onClick={test}>{busy === 'test' ? 'Testando…' : 'Testar conexão'}</button>
        <button className="btn outline" disabled={!!busy} onClick={edit}>{i.source === 'server' ? 'Usar outra' : i.fields.length > 1 ? 'Alterar' : 'Trocar'}</button>
        {i.source === 'console' && <button className="btn danger" disabled={!!busy} onClick={() => setAsking(true)}>Remover</button>}
      </div>
    </>}
    <p className="muted small">{i.test_note}</p>
    <div className="live" role="status" aria-live="polite">{result && <Result r={result} />}</div>
    {asking && <Confirm title={`Remover credencial: ${i.name}`} action="Remover credencial" onClose={() => setAsking(false)} onConfirm={remove}
      text={`${i.server_credential ? `O servidor volta a usar a credencial dele (${i.server_credential}).` : `A integração deixa de valer em todas as contas. ${i.fallback}`} A credencial é apagada daqui, mas continua válida no site do fornecedor até você revogar.`} />}
  </section>
}

const MARK = { ok: <CheckCircle2 className="good" size={17} role="img" aria-label="Passou" />, bad: <XCircle className="bad" size={17} role="img" aria-label="Falhou" />, idle: <Circle className="muted" size={17} role="img" aria-label="Não rodou" /> }
function Result({ r }: { r: Row }) {
  return <div className="checks">
    {r.checks.length > 0 && <ul>{r.checks.map((c: Row) => <li key={c.label}>{c.ok === null ? MARK.idle : c.ok ? MARK.ok : MARK.bad}<span>{c.label}</span><span className="muted end">{c.note}</span></li>)}</ul>}
    {r.text && <p className={r.ok ? 'good' : 'bad'}>{r.text}</p>}
    {r.detail && <p className="muted small">Resposta recebida: “{r.detail}”</p>}
  </div>
}

// ── WhatsApp: números e uso ──────────────────────────────────────────────────

function WhatsAppUsage({ usage: u }: { usage: Row }) {
  const nav = useNavigate(); const m = u.month
  return <>
    <section className="stack tight">
      <h2>Números conectados</h2>
      {!u.numbers.length ? <p className="muted">Nenhum ainda. Cada conta conecta os seus em Configurações &gt; WhatsApp.</p> : <>
        <Kpis items={[{ label: 'Enviadas no mês', value: m.sent }, { label: 'Não entregues', value: m.failed }, { label: 'Recebidas', value: m.received }]} />
        <div className="card"><Table onRow={(n) => nav(`/admin/tenants/${n.tenant_id}`)} head={['Número', 'Conta', 'Situação', { label: 'Enviadas', right: true }, { label: 'Não entregues', right: true }, { label: 'Recebidas', right: true }]} rows={u.numbers.map((n: Row) => ({ key: n.id, data: n, cells: [<><span className="strong">{n.name}</span>{n.phone && <><br /><span className="muted small nowrap">+{n.phone}</span></>}</>, n.tenant, <span title={n.problem ?? undefined}><NumberState s={n.state} /></span>, num(n.sent), num(n.failed), num(n.received)] }))} /></div></>}
    </section>
    {u.webhook && <details className="card"><summary className="strong" style={{ cursor: 'pointer' }}>Webhook da Meta</summary><div style={{ marginTop: 12 }}><p className="muted" style={{ marginBottom: 8 }}>O Atende configura isto sozinho ao salvar. Use só se a Meta pedir para conferir em WhatsApp &gt; Configuração.</p><div className="kv"><span>URL de callback</span><code style={{ overflowWrap: 'anywhere' }}>{u.webhook.url}</code></div><div className="kv"><span>Token de verificação</span><code style={{ overflowWrap: 'anywhere' }}>{u.webhook.token}</code></div></div></details>}
  </>
}

// ── Hostinger: caixas e uso ──────────────────────────────────────────────────

function MailboxUsage({ usage: u, reload, run }: Extra) {
  const m = u.month; const [off, setOff] = useState<Row | null>(null); const [busy, setBusy] = useState('')
  const link = async (box: Row, tenant_id: number | null) => { setBusy(box.id); await run(async () => { await api(`/api/admin/integrations/hostinger/mailboxes/${encodeURIComponent(box.id)}`, 'PUT', { tenant_id }); await reload() }, tenant_id ? 'Caixa ligada' : 'Caixa desligada'); setBusy('') }
  const linked = u.mailboxes.filter((x: Row) => x.tenant_id)
  return <>
    <section className="stack tight">
      <h2>Caixas e contas</h2>
      <p className="muted">Escolha qual conta atende cada caixa. Cada conta usa uma. Só entram as mensagens que chegarem depois da ligação.</p>
      {u.mailboxes.length > 0 && !linked.length && <div className="notice"><AlertTriangle size={17} /><p>Nenhuma caixa está ligada a uma conta. Até lá, nenhum e-mail é enviado nem recebido.</p></div>}
      {u.mailboxes.length > 0 && <div className="card"><Table head={['Caixa', 'Conta', { label: 'Enviados no mês', right: true }, { label: 'Não entregues', right: true }, { label: 'Recebidos', right: true }]} rows={u.mailboxes.map((x: Row) => ({ key: x.id, cells: [
        <><span className="strong">{x.address}</span>{x.lost && <><br /><span className="small bad">O token atual não alcança esta caixa</span></>}</>,
        <select className="select" style={{ minWidth: 170 }} aria-label={`Conta que atende ${x.address}`} disabled={!!busy} value={x.tenant_id ?? ''} onChange={(e) => e.target.value ? void link(x, Number(e.target.value)) : setOff(x)}><option value="">Nenhuma</option>{u.tenants.filter((t: Row) => t.id === x.tenant_id || (!x.lost && !linked.some((y: Row) => y.tenant_id === t.id))).map((t: Row) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>,
        num(x.sent ?? 0), num(x.failed ?? 0), num(x.received ?? 0)] }))} /></div>}
    </section>
    {(m.sent > 0 || m.failed > 0 || m.received > 0) && <section className="stack tight"><h2>Uso neste mês</h2><Kpis items={[{ label: 'Enviados', value: m.sent }, { label: 'Não entregues', value: m.failed }, { label: 'Recebidos', value: m.received }]} />{u.last_failure && <p className="muted small">Última falha em {dateTime(u.last_failure.at)}, na conta {u.last_failure.tenant}: {u.last_failure.message}</p>}</section>}
    {u.queued > 0 && <p className="muted small">{plural(u.queued, 'e-mail espera', 'e-mails esperam')} na fila de envio.</p>}
    {off && <Confirm title="Desligar caixa" action="Desligar caixa" onClose={() => setOff(null)} onConfirm={() => link(off, null)} text={`A conta ${off.tenant} para de enviar e receber por ${off.address}. As conversas continuam no Atende, e a caixa continua funcionando na Hostinger.`} />}
  </>
}

// ── Anthropic: uso e custo ───────────────────────────────────────────────────

const usd = (n: number) => `US$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
function AiUsage({ usage: u }: { usage: Row }) {
  const nav = useNavigate()
  return <section className="stack tight">
    <h2>Uso neste mês</h2>
    {!u.month.calls && !u.month.failures ? <p className="muted">Nenhum uso ainda.</p> : <>
      <Kpis items={[{ label: 'Usos', value: u.month.calls, delta: u.month.failures ? plural(u.month.failures, 'falha', 'falhas') : undefined }, { label: 'Tokens de entrada', value: u.month.input }, { label: 'Tokens de saída', value: u.month.output }, { label: 'Custo estimado', value: usd(u.month.cost) }]} />
      {u.last_failure && <p className="muted small">Última falha em {dateTime(u.last_failure.at)}: {u.last_failure.message}</p>}
      {u.by_tenant.length > 0 && <div className="card"><h3 style={{ marginBottom: 8 }}>Por conta</h3><Table onRow={(t) => nav(`/admin/tenants/${t.id}`)} head={['Conta', { label: 'Usos', right: true }, { label: 'Custo estimado', right: true }]} rows={u.by_tenant.map((t: Row) => ({ key: t.id, data: t, cells: [<span className="strong">{t.name}</span>, num(t.calls), usd(t.cost)] }))} /></div>}
    </>}
  </section>
}
