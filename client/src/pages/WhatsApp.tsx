import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, ArrowLeft, CheckCircle2, MoreHorizontal, Plus, QrCode, RefreshCw } from 'lucide-react'
import { del, patch, post, useApi, type Row } from '../lib/api.ts'
import { dateTime } from '../lib/format.ts'
import { Markdown } from '../lib/md.tsx'
import { useLive, useStore } from '../lib/store.tsx'
import { BrandIcon } from '../components/BrandIcon.tsx'
import { Badge, Confirm, Empty, Field, Menu, Modal, PageBody, PanelHead, SearchBox, SecretField, Segmented, Spinner } from '../components/ui.tsx'

export const MODE: Record<string, string> = { qr: 'QR Code', coexistence: 'Coexistência', cloud: 'Cloud API' }
const STATE: Record<string, [string, string]> = { connected: ['Conectado', 'green'], attention: ['Requer atenção', 'red'], connecting: ['Aguardando leitura', 'yellow'] }
export const NumberState = ({ s }: { s: string }) => <Badge color={STATE[s]?.[1]}>{STATE[s]?.[0] ?? s}</Badge>

// ── Números da conta ─────────────────────────────────────────────────────────

export function WhatsAppSettings() {
  const r = useApi<Row>('/api/whatsapp'); const { run, reloadBoot } = useStore()
  const [adding, setAdding] = useState(false); const [qr, setQr] = useState<Row | null>(null); const [name, setName] = useState<Row | null>(null); const [gone, setGone] = useState<Row | null>(null); const [busy, setBusy] = useState(0)
  const reload = async () => { await r.reload(); await reloadBoot() }
  useLive((e) => { if (e.type === 'whatsapp') void reload() })
  const check = async (n: Row) => { setBusy(n.id); const x = await run(() => post(`/api/whatsapp/${n.id}/restart`)); setBusy(0); await reload(); if (x && n.mode === 'qr') setQr(n) }
  const any = r.data && Object.values(r.data.modes).some(Boolean)
  return <>
    <PanelHead title="WhatsApp">{any && <button className="btn primary" onClick={() => setAdding(true)}><Plus size={15} />Conectar número</button>}</PanelHead>
    <PageBody r={r}>{() => <>
      {!any && r.data!.numbers.length === 0 ? <Empty title="WhatsApp ainda não está disponível">O Super Admin ativa as formas de conexão no Console, em Integrações. Depois disso, você conecta seus números aqui.</Empty>
        : r.data!.numbers.length === 0 ? <Empty title="Nenhum número conectado" action={<button className="btn primary" onClick={() => setAdding(true)}>Conectar número</button>}>As mensagens chegam na Inbox, e as respostas da equipe saem pelo mesmo número.</Empty>
          : <div className="grid2">{r.data!.numbers.map((n: Row) => <section key={n.id} className="card stack tight" aria-label={n.name}>
            <div className="row"><BrandIcon brand="whatsapp" /><div className="grow"><h3 className="cut">{n.name}</h3><p className="muted small">{[n.phone, MODE[n.mode]].filter(Boolean).join(' · ')}</p></div><NumberState s={n.state} />
              <Menu align="end" trigger={(p) => <button {...p} className="icon-btn plain" aria-label={`Opções de ${n.name}`}><MoreHorizontal size={17} /></button>} items={[{ label: 'Renomear', onSelect: () => setName({ ...n }) }, { label: 'Remover', danger: true, onSelect: () => setGone(n) }]} /></div>
            {n.problem && <p className={`small ${n.state === 'attention' ? 'bad' : 'muted'}`}>{n.problem}</p>}
            {n.state === 'connected' && n.mode !== 'qr' && r.data!.meta && !r.data!.meta.receives && <p className="small bad">O recebimento está parado na plataforma: você envia, mas as mensagens dos clientes não chegam. Fale com o suporte do Atende.</p>}
            <div className="row wrap">{n.mode === 'qr' ? n.state !== 'connected' && <button className="btn" disabled={busy === n.id} onClick={() => n.state === 'connecting' ? setQr(n) : check(n)}><QrCode size={15} />{n.state === 'connecting' ? 'Mostrar QR Code' : 'Gerar novo QR Code'}</button> : <button className="btn" disabled={busy === n.id} onClick={() => check(n)}><RefreshCw size={15} />{busy === n.id ? 'Testando…' : 'Testar'}</button>}</div>
            {n.checked_at && <p className="muted small">Verificado em {dateTime(n.checked_at)}</p>}
          </section>)}</div>}
    </>}</PageBody>
    {adding && r.data && <Connect d={r.data} onClose={() => setAdding(false)} onDone={async (n) => { setAdding(false); await reload(); if (n) setQr(n) }} />}
    {qr && <QrModal n={qr} onClose={() => { setQr(null); void reload() }} />}
    {name && <Modal title="Renomear número" onClose={() => setName(null)} onSubmit={() => run(async () => { await patch(`/api/whatsapp/${name.id}`, { name: name.name }); setName(null); await reload() }, 'Número renomeado')} foot={<button className="btn primary" disabled={!name.name.trim()}>Salvar</button>}><Field label="Nome"><input className="input" maxLength={60} value={name.name} onChange={(e) => setName({ ...name, name: e.target.value })} /></Field></Modal>}
    {gone && <Confirm title={`Remover ${gone.name}`} action="Remover número" onClose={() => setGone(null)} onConfirm={() => run(async () => { await del(`/api/whatsapp/${gone.id}`); await reload() }, 'Número removido')}
      text={`As conversas continuam no Atende, mas este número para de enviar e receber por aqui. ${{ qr: 'O aparelho é desconectado do WhatsApp.', coexistence: 'Para encerrar também na Meta, abra o WhatsApp Business no celular, em Configurações > Conta > Plataforma comercial.', cloud: 'Na Meta, o número continua como está.' }[gone.mode as 'qr']} Se você conectar o mesmo número de novo, as conversas voltam a usá-lo.`} />}
  </>
}

// ── Conectar ─────────────────────────────────────────────────────────────────

const OPTIONS: [string, string, string, string][] = [
  ['qr', 'QR Code', 'Leia um código com o celular, como no WhatsApp Web. Conecta em um minuto.', 'Não é oficial: o WhatsApp pode bloquear o número, principalmente em envios em massa.'],
  ['coexistence', 'Coexistência', 'API oficial, com o mesmo número no app WhatsApp Business e no Atende.', 'Precisa do app WhatsApp Business no celular. Depois de 24 horas sem resposta do cliente, só modelos aprovados.'],
  ['cloud', 'Cloud API', 'API oficial para um número usado só no Atende.', 'O número sai do app do celular. Depois de 24 horas sem resposta do cliente, só modelos aprovados.'],
]
function Connect({ d, onClose, onDone }: { d: Row; onClose: () => void; onDone: (qr?: Row) => void }) {
  const on: Record<string, boolean> = { qr: d.modes.qr, coexistence: !!d.modes.coexistence, cloud: d.modes.cloud }
  const [mode, setMode] = useState<string | null>(null); const back = <button type="button" className="btn" onClick={() => setMode(null)}>Voltar</button>
  if (mode === 'qr') return <NewQr back={back} onClose={onClose} onDone={onDone} />
  if (mode === 'cloud') return <Cloud d={d} back={back} onClose={onClose} onDone={() => onDone()} />
  if (mode === 'coexistence') return <Modal title="Coexistência" onClose={onClose} foot={back}><Signup d={d} mode="coexistence" onDone={() => onDone()} /></Modal>
  return <Modal title="Conectar número" wide onClose={onClose}><p className="muted">Escolha como este número vai funcionar.</p>
    <div className="stack tight">{OPTIONS.map(([k, label, text, limit]) => <button key={k} type="button" className="card stack tight" style={{ textAlign: 'left' }} disabled={!on[k]} onClick={() => setMode(k)}>
      <span className="row"><span className="strong grow">{label}</span>{!on[k] && <Badge>Não ativada na plataforma</Badge>}</span><span>{text}</span><span className="muted small">{limit}</span></button>)}</div></Modal>
}
function NewQr({ back, onClose, onDone }: { back: React.ReactNode; onClose: () => void; onDone: (n: Row) => void }) {
  const { run } = useStore(); const [name, setName] = useState(''); const [busy, setBusy] = useState(false)
  return <Modal title="Conectar por QR Code" onClose={onClose} onSubmit={async () => { setBusy(true); const r = await run(() => post('/api/whatsapp/qr', { name })); setBusy(false); if (r) onDone({ ...r, name, mode: 'qr', state: 'connecting' }) }} foot={<>{back}<button className="btn primary" disabled={!name.trim() || busy}>{busy ? 'Preparando…' : 'Gerar QR Code'}</button></>}>
    <Field label="Nome" hint="Só a equipe vê. Ajuda quando há mais de um número."><input className="input" maxLength={60} autoFocus value={name} placeholder="Ex.: Vendas" onChange={(e) => setName(e.target.value)} /></Field>
    <div className="notice"><AlertTriangle size={17} /><span>Esta conexão não é oficial. Para reduzir o risco de bloqueio, não envie mensagens em massa nem para quem não conhece a sua empresa.</span></div></Modal>
}
function QrModal({ n, onClose }: { n: Row; onClose: () => void }) {
  const [s, setS] = useState<Row | null>(null); const [error, setError] = useState(''); const { run } = useStore()
  const url = `/api/whatsapp/${n.id}/qr`; const r = useApi<Row>(url)
  useEffect(() => { if (r.data) { setS(r.data); setError('') } if (r.error) setError(r.error.message) }, [r.data, r.error])
  const done = s?.state === 'connected'
  // O código muda a cada 20 segundos.
  useEffect(() => { if (done) return; const t = setInterval(() => void r.reload(), 3000); return () => clearInterval(t) }, [done, r.reload])
  return <Modal title={done ? 'Número conectado' : `Conectar ${n.name}`} onClose={onClose} foot={done ? <button className="btn primary" onClick={onClose}>Concluir</button> : undefined}>
    {done ? <p className="row"><CheckCircle2 className="good" size={20} />As próximas mensagens deste número chegam na Inbox.</p> : <>
      <ol className="stack tight" style={{ paddingLeft: 20, listStyle: 'decimal' }}><li>Abra o WhatsApp no celular.</li><li>Toque em <strong>Configurações</strong> (ou nos três pontos) e em <strong>Dispositivos conectados</strong>.</li><li>Toque em <strong>Conectar dispositivo</strong> e aponte para o código.</li></ol>
      <div className="qr" role="status">{s?.image ? <img src={s.image} alt="QR Code para conectar o WhatsApp" /> : s?.problem ? <div className="stack tight" style={{ alignItems: 'center' }}><p>{s.problem}</p><button className="btn" onClick={() => run(async () => { await post(`/api/whatsapp/${n.id}/restart`); setS(null); await r.reload() })}>Gerar novo código</button></div> : error ? <p className="bad">{error}</p> : <Spinner />}</div></>}
  </Modal>
}

function Cloud({ d, back, onClose, onDone }: { d: Row; back: React.ReactNode; onClose: () => void; onDone: () => void }) {
  const [how, setHow] = useState(d.modes.cloud_signup ? 'meta' : 'manual')
  const tabs = <Segmented label="Forma de conectar" value={how} onChange={setHow} options={[['meta', 'Pela Meta'], ['manual', 'Manual']]} />
  if (how === 'manual') return <Manual tabs={tabs} back={back} onClose={onClose} onDone={onDone} />
  return <Modal title="Cloud API" onClose={onClose} foot={back}>{tabs}{d.modes.cloud_signup ? <Signup d={d} mode="cloud" onDone={onDone} /> : <div className="notice"><AlertTriangle size={17} /><span>A conexão pela Meta ainda não foi configurada na plataforma. Use a manual ou peça ao suporte do Atende para ativar.</span></div>}</Modal>
}
const PIN_HINT = 'Se o número já tem verificação em duas etapas, use o PIN dela. Se não tem, crie um e guarde: a Meta pede para mudar o número de lugar.'
function Manual({ tabs, back, onClose, onDone }: { tabs: React.ReactNode; back: React.ReactNode; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<Row>({ phone_number_id: '', waba_id: '', token: '', pin: '', app_secret: '' }); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const { toast } = useStore()
  const set = (k: string, v: string) => { setF({ ...f, [k]: v }); setError('') }; const input = (k: string, o: Row = {}) => <input className="input" inputMode="numeric" autoComplete="off" readOnly={busy} value={f[k]} onChange={(e) => set(k, e.target.value)} {...o} />
  const save = async () => { setBusy(true); setError(''); try { await post('/api/whatsapp/cloud', f); toast('Número conectado'); onDone() } catch (e) { setError((e as Error).message) } setBusy(false) }
  return <Modal title="Cloud API" onClose={onClose} onSubmit={save} foot={<>{back}<button className="btn primary" disabled={busy || !f.phone_number_id.trim() || !f.waba_id.trim() || !f.token.trim()}>{busy ? 'Conectando…' : 'Conectar'}</button></>}>
    {tabs}
    <Field label="ID do número de telefone" hint="No painel do app da Meta, em WhatsApp > Configuração da API.">{input('phone_number_id', { placeholder: '106540352242922' })}</Field>
    <Field label="ID da conta do WhatsApp Business" hint="Aparece na mesma página.">{input('waba_id', { placeholder: '102290129340398' })}</Field>
    <SecretField label="Token de acesso" placeholder="EAA…" hint={<>Use um token permanente, de um usuário do sistema, com <strong>whatsapp_business_messaging</strong> e <strong>whatsapp_business_management</strong>. O token temporário do painel vence em 24 horas.</>} value={f.token} readOnly={busy} onChange={(v) => set('token', v)} />
    <details className="stack tight" open={!!f.pin || !!f.app_secret || /PIN|chave secreta/.test(error)}><summary className="strong" style={{ cursor: 'pointer' }}>Campos para casos específicos</summary><div className="stack" style={{ marginTop: 12 }}>
      <Field label="PIN de 6 dígitos" hint={`Só para número ainda não registrado na Cloud API. ${PIN_HINT}`}>{input('pin', { maxLength: 6, placeholder: '000000' })}</Field>
      <SecretField label="Chave secreta do app" hint="Só se o token foi gerado em um app da Meta da sua empresa. Fica em Configurações do app > Básico." value={f.app_secret} readOnly={busy} onChange={(v) => set('app_secret', v)} /></div></details>
    <p className="bad live" role="alert">{error}</p></Modal>
}

// ── Janela da Meta (Cadastro Incorporado) ────────────────────────────────────

let sdk: Promise<any> | null = null
/** Só carrega nesta tela: fora dela, o Atende não chama nada da Meta pelo navegador. */
const loadSdk = (appId: string, version: string) => sdk ??= new Promise((ok, no) => {
  const w = window as any; w.fbAsyncInit = () => { w.FB.init({ appId, autoLogAppEvents: false, xfbml: false, version }); ok(w.FB) }
  const s = document.createElement('script'); s.src = 'https://connect.facebook.net/pt_BR/sdk.js'; s.async = true; s.crossOrigin = 'anonymous'
  s.onerror = () => { sdk = null; s.remove(); no(new Error('Não foi possível carregar a janela da Meta. Um bloqueador de anúncios pode estar impedindo.')) }; document.head.append(s)
})
function Signup({ d, mode, onDone }: { d: Row; mode: 'cloud' | 'coexistence'; onDone: () => void }) {
  const { toast } = useStore(); const config = mode === 'cloud' ? d.modes.cloud_signup : d.modes.coexistence
  const [fb, setFb] = useState<any>(null); const [pin, setPin] = useState(''); const [history, setHistory] = useState(true); const [busy, setBusy] = useState(''); const [error, setError] = useState(''); const info = useRef<Row | null>(null)
  const secure = location.protocol === 'https:'
  useEffect(() => { if (secure) loadSdk(d.meta.app_id, d.meta.version).then((x) => setFb(() => x), (e) => setError(e.message)) }, [])
  // A janela manda os IDs por mensagem e o código pelo retorno do login, em qualquer ordem.
  useEffect(() => { const l = (e: MessageEvent) => { if (!/^https:\/\/([a-z0-9-]+\.)*facebook\.com$/.test(e.origin)) return; try { const m = JSON.parse(e.data); if (m.type === 'WA_EMBEDDED_SIGNUP') info.current = m } catch { /* outra mensagem da página */ } }; addEventListener('message', l); return () => removeEventListener('message', l) }, [])
  const finish = async (code: string) => {
    setBusy('Conectando o número…'); for (let i = 0; i < 20 && !info.current?.data?.waba_id; i++) await new Promise((o) => setTimeout(o, 250))
    const x = info.current?.data
    try { if (!x?.waba_id) throw new Error('A Meta não informou a conta escolhida. Abra a janela de novo e vá até o fim.'); await post('/api/whatsapp/signup', { mode, code, waba_id: x.waba_id, phone_number_id: x.phone_number_id, pin, history }); toast('Número conectado'); onDone() } catch (e) { setError((e as Error).message) }
    setBusy('')
  }
  const open = () => {
    setError(''); info.current = null; setBusy('Conclua na janela da Meta…')
    // O SDK não aceita função assíncrona aqui.
    fb.login((r: Row) => { if (r.authResponse?.code) return void finish(r.authResponse.code); setBusy(''); const e = info.current; setError(e?.event === 'ERROR' ? `A Meta informou: ${e.data?.error_message}` : 'A conexão não foi concluída. Nada foi alterado.') },
      { config_id: config, response_type: 'code', override_default_response_type: true, extras: { version: 'v4', setup: {}, sessionInfoVersion: '3', ...(mode === 'coexistence' ? { featureType: 'whatsapp_business_app_onboarding' } : {}) } })
  }
  if (!secure) return <div className="notice"><AlertTriangle size={17} /><span>A Meta só abre esta janela em um endereço com HTTPS. Entre no Atende por {d.meta.public_url}{mode === 'cloud' && ', ou use a conexão manual'}.</span></div>
  return <>
    {mode === 'cloud' ? <p>Entre com a conta do Facebook que administra a empresa, escolha a conta do WhatsApp e confirme o número por SMS ou ligação.</p>
      : <ol className="stack tight" style={{ paddingLeft: 20, listStyle: 'decimal' }}><li>Atualize o app WhatsApp Business no celular.</li><li>Na janela da Meta, informe o número que você já usa no app.</li><li>No celular, abra a mensagem do Facebook Business, toque em <strong>Conectar</strong> e confirme o código.</li><li>Deixe o app aberto até o fim da sincronização.</li></ol>}
    {mode === 'cloud' && <Field label="PIN de 6 dígitos" hint={PIN_HINT}><input className="input" inputMode="numeric" maxLength={6} autoComplete="off" value={pin} placeholder="000000" onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} /></Field>}
    {mode === 'coexistence' && <label className="row"><input type="checkbox" className="check" checked={history} onChange={(e) => setHistory(e.target.checked)} /><span>Trazer as conversas dos últimos 6 meses<br /><span className="muted small">Entram fechadas, sem acionar automações. Só dá para pedir agora.</span></span></label>}
    <button type="button" className="btn primary" style={{ alignSelf: 'start' }} disabled={!fb || !!busy || (mode === 'cloud' && pin.length !== 6)} onClick={open}>{busy || (fb || error ? 'Continuar na Meta' : 'Carregando…')}</button>
    <p className="bad live" role="alert">{error}</p></>
}

// ── Modelos ──────────────────────────────────────────────────────────────────

const CATEGORY: Record<string, string> = { MARKETING: 'Marketing', UTILITY: 'Utilidade' }
/** Dois passos: achar o modelo e preencher. Setas e Enter funcionam na lista. */
export function TemplateModal({ numberId, onClose, onSend }: { numberId: number; onClose: () => void; onSend: (t: TemplateValue) => Promise<void> }) {
  const r = useApi<Row[]>(`/api/whatsapp/${numberId}/templates`); const [q, setQ] = useState(''); const [hot, setHot] = useState(0); const [value, setValue] = useState<TemplateValue | null>(null); const [busy, setBusy] = useState(false)
  const shown = r.data?.filter((t) => `${t.name} ${t.body}`.toLowerCase().includes(q.toLowerCase())) ?? []; const pick = (t?: Row) => t && setValue({ name: t.name, language: t.language, values: t.fields.map(() => ''), ready: !t.fields.length })
  const send = async () => { if (!value?.ready || busy) return; setBusy(true); await onSend(value); setBusy(false) }
  if (value) return <Modal key="preencher" title={value.name} onClose={onClose} onSubmit={send} foot={<><button type="button" className="btn" style={{ marginRight: 'auto' }} onClick={() => setValue(null)}><ArrowLeft size={15} />Outro modelo</button><button className="btn primary" disabled={!value.ready || busy}>{busy ? 'Enviando…' : 'Enviar modelo'}</button></>}><TemplateForm t={r.data!.find((x) => x.name === value.name && x.language === value.language)!} value={value} onChange={setValue} /></Modal>
  return <Modal key="escolher" title="Escolher modelo do WhatsApp" wide onClose={onClose} onSubmit={() => pick(shown[hot])}>
    <div className="stack tight" onKeyDown={(e) => { const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (d && shown.length) { e.preventDefault(); setHot((hot + d + shown.length) % shown.length) } }}><SearchBox value={q} onChange={(v) => { setQ(v); setHot(0) }} placeholder="Buscar por nome ou texto" autoFocus />
      {r.error ? <div className="stack tight" style={{ alignItems: 'start' }}><p className="bad">{r.error.message}</p><button type="button" className="btn" onClick={() => void r.reload()}>Tentar de novo</button></div> : !r.data ? <Spinner /> : !shown.length ? <p className="muted" style={{ padding: 10 }}>{r.data.length ? 'Nenhum modelo encontrado.' : 'Nenhum modelo aprovado que possa ser enviado por aqui. Crie um no Gerenciador do WhatsApp, só com texto.'}</p>
        : <div style={{ maxHeight: 360, overflow: 'auto' }}>{shown.map((t, i) => <button type="button" key={`${t.name}|${t.language}`} className={`menu-item ${i === hot ? 'hot' : ''}`} style={{ alignItems: 'start' }} ref={(el) => { if (i === hot) el?.scrollIntoView({ block: 'nearest' }) }} onMouseMove={() => setHot(i)} onClick={() => pick(t)}><span className="grow" style={{ minWidth: 0, textAlign: 'left' }}><span className="strong">{t.name}</span><br /><span className="muted cut" style={{ display: 'block' }}>{t.body}</span></span><span className="muted small nowrap">{t.language}</span><Badge>{CATEGORY[t.category] ?? t.category}</Badge></button>)}</div>}</div></Modal>
}
export type TemplateValue = { name: string; language: string; values: string[]; ready: boolean }
/** Escolhe e preenche um modelo aprovado. Fora da janela de 24 horas, é o único jeito de escrever pela API oficial. */
export function TemplatePicker({ numberId, value, onChange }: { numberId: number; value: TemplateValue | null; onChange: (v: TemplateValue | null) => void }) {
  const r = useApi<Row[]>(`/api/whatsapp/${numberId}/templates`); const key = (t: Row | TemplateValue) => `${t.name}|${t.language}`; const t = r.data?.find((x) => value && key(x) === key(value))
  if (r.error) return <p className="bad">{r.error.message}</p>
  if (!r.data) return <Spinner />
  if (!r.data.length) return <p className="muted">Nenhum modelo aprovado que possa ser enviado por aqui. Crie um no Gerenciador do WhatsApp, só com texto.</p>
  const fill = (x: Row, values: string[]) => onChange({ name: x.name, language: x.language, values, ready: x.fields.every((_: string, i: number) => values[i]?.trim()) })
  return <div className="stack tight">
    <Field label="Modelo"><select className="select" value={t ? key(t) : ''} onChange={(e) => { const x = r.data!.find((y) => key(y) === e.target.value); if (x) fill(x, x.fields.map(() => '')); else onChange(null) }}><option value="">Escolha um modelo</option>{r.data.map((x) => <option key={key(x)} value={key(x)}>{x.name} ({x.language})</option>)}</select></Field>
    {t && <TemplateForm t={t} value={value!} onChange={onChange} />}
  </div>
}
function TemplateForm({ t, value, onChange }: { t: Row; value: TemplateValue; onChange: (v: TemplateValue) => void }) {
  const fill = (x: Row, values: string[]) => onChange({ name: x.name, language: x.language, values, ready: x.fields.every((_: string, i: number) => values[i]?.trim()) })
  return <>{t.fields.map((k: string, i: number) => <Field key={k} label={`Campo ${k}`}><input className="input" maxLength={500} value={value!.values[i] ?? ''} onChange={(e) => fill(t, t.fields.map((_: string, j: number) => j === i ? e.target.value : value!.values[j] ?? ''))} /></Field>)}
      <div className="card" style={{ padding: 12 }}><Markdown text={[t.header && `**${t.header}**`, t.fields.reduce((s: string, k: string, i: number) => s.replaceAll(new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`, 'g'), () => value!.values[i]?.trim() || `[${k}]`), t.body), t.footer].filter(Boolean).join('\n\n')} /></div>
      {t.category === 'MARKETING' && <p className="muted small">Este modelo é de marketing. Envie só para quem aceitou receber.</p>}</>
}
