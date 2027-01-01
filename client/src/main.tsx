import { Component, lazy, StrictMode, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router'
import '@fontsource-variable/inter/index.css'
import '@fontsource-variable/jetbrains-mono/index.css'
import '@fontsource-variable/newsreader/index.css'
import './styles.css'
import { api, post, type Row } from './lib/api.ts'
import { StoreProvider } from './lib/store.tsx'
import { Shell } from './components/Shell.tsx'
import { Empty, Field, Spinner } from './components/ui.tsx'
import Inbox from './pages/Inbox.tsx'
import { Companies, ContactPage, Contacts } from './pages/Contacts.tsx'
import { ArticleEditor, Content, Sources } from './pages/Knowledge.tsx'
import { AiDeploy, AiTest, WorkflowEditor, Workflows } from './pages/Ai.tsx'
import Reports from './pages/Reports.tsx'
import { CampaignEditor, Outbound } from './pages/Outbound.tsx'
import { Operator, Start, Workforce } from './pages/Misc.tsx'
import Settings from './pages/Settings.tsx'
const Admin = lazy(() => import('./pages/Admin.tsx')); const HelpCenter = lazy(() => import('./pages/HelpCenter.tsx'))

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> { state = { failed: false }; static getDerivedStateFromError() { return { failed: true } } render() { return this.state.failed ? <Empty title="Esta tela encontrou um erro" action={<button className="btn primary" onClick={() => location.reload()}>Recarregar</button>}>Recarregue a página. Se continuar, avise o suporte.</Empty> : this.props.children } }

function Login({ onDone }: { onDone: () => Promise<void> }) {
  const nav = useNavigate(); const [f, setF] = useState({ email: '', password: '' }); const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  return <div className="login"><form onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(''); try { await post('/api/auth/login', f); await onDone(); nav('/', { replace: true }) } catch (x) { setError((x as Error).message); setBusy(false) } }}><img src="/icon.svg" alt="" width={40} height={40} /><h1 className="serif">Entrar no Atende</h1><Field label="E-mail"><input className="input" type="email" autoComplete="username" autoFocus required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field><Field label="Senha"><input className="input" type="password" autoComplete="current-password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>{error && <div className="notice red" role="alert">{error}</div>}<button className="btn primary" disabled={busy}>Entrar</button></form></div>
}
function NewPassword({ onDone }: { onDone: () => Promise<void> }) {
  const [f, setF] = useState({ current: '', next: '' }); const [error, setError] = useState('')
  return <div className="login"><form onSubmit={async (e) => { e.preventDefault(); try { await post('/api/me/password', f); await onDone() } catch (x) { setError((x as Error).message) } }}><h1 className="serif">Escolha sua senha</h1><p className="muted">A senha que você recebeu é temporária.</p><Field label="Senha temporária"><input className="input" type="password" autoComplete="current-password" required value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} /></Field><Field label="Nova senha" hint="Pelo menos 8 caracteres"><input className="input" type="password" autoComplete="new-password" minLength={8} required value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} /></Field>{error && <div className="notice red" role="alert">{error}</div>}<button className="btn primary">Salvar e entrar</button></form></div>
}
function Gate({ on, children }: { on: boolean; children: ReactNode }) { return on ? children : <div className="work"><main className="panel main"><Empty title="Recurso fora do plano atual">Fale com o suporte do Atende para liberar este módulo.</Empty></main></div> }

function App() {
  const [me, setMe] = useState<Row | null | undefined>(undefined); const { pathname } = useLocation(); const open = pathname.startsWith('/help/')
  const load = useCallback(async () => { setMe(await api('/api/me').catch(() => null)) }, []); useEffect(() => { if (!open) void load() }, [open])
  if (open) return <Suspense fallback={<Spinner />}><Routes><Route path="/help/:slug" element={<HelpCenter />} /><Route path="/help/:slug/articles/:id" element={<HelpCenter />} /></Routes></Suspense>
  if (me === undefined) return <Spinner />
  if (!me) return pathname === '/login' ? <Login onDone={load} /> : <Navigate to="/login" replace />
  if (me.user.must_reset) return <NewPassword onDone={load} />
  if (pathname.startsWith('/admin')) return me.user.is_super_admin ? <Suspense fallback={<Spinner />}><Routes><Route path="/admin/*" element={<Admin me={me} />} /></Routes></Suspense> : <Navigate to="/inbox" replace />
  if (!me.tenant) return me.user.is_super_admin ? <Navigate to="/admin" replace /> : <Empty title="Nenhuma conta disponível" action={<button className="btn" onClick={async () => { await post('/api/auth/logout'); location.assign('/login') }}>Sair</button>}>Sua conta pode estar suspensa. Fale com o administrador.</Empty>
  const f = me.tenant.features
  return <StoreProvider me={me} reloadMe={load}><Routes><Route element={<Shell />}>
    <Route index element={<Navigate to="/inbox/mine" replace />} /><Route path="start" element={<Start />} /><Route path="operator" element={<Operator />} /><Route path="inbox" element={<Navigate to="/inbox/mine" replace />} /><Route path="inbox/:view" element={<Inbox />} /><Route path="inbox/:view/:id" element={<Inbox />} />
    <Route path="ai" element={<Gate on={f.ai_agent}><AiDeploy /></Gate>} /><Route path="ai/test" element={<Gate on={f.ai_agent}><AiTest /></Gate>} /><Route path="ai/workflows" element={<Gate on={f.workflows}><Workflows /></Gate>} /><Route path="ai/workflows/:id" element={<Gate on={f.workflows}><WorkflowEditor /></Gate>} />
    <Route path="knowledge" element={<Navigate to="/knowledge/sources" replace />} /><Route path="knowledge/sources" element={<Sources />} /><Route path="knowledge/content" element={<Content />} /><Route path="knowledge/content/:collection" element={<Content />} /><Route path="knowledge/articles/:id" element={<ArticleEditor />} />
    <Route path="reports" element={<Navigate to="/reports/overview" replace />} /><Route path="reports/:report" element={<Reports />} /><Route path="outbound" element={<Navigate to="/outbound/all" replace />} /><Route path="outbound/edit/:id" element={<Gate on={f.outbound}><CampaignEditor /></Gate>} /><Route path="outbound/:type" element={<Gate on={f.outbound}><Outbound /></Gate>} />
    <Route path="contacts" element={<Navigate to="/contacts/segment/all" replace />} /><Route path="contacts/segment/:segment" element={<Contacts />} /><Route path="contacts/companies" element={<Companies />} /><Route path="contacts/:id" element={<ContactPage />} /><Route path="workforce" element={<Gate on={f.workforce}><Workforce /></Gate>} /><Route path="settings" element={<Settings />} /><Route path="settings/:page" element={<Settings />} />
    <Route path="login" element={<Navigate to="/" replace />} /><Route path="*" element={<div className="work"><main className="panel main"><Empty title="Página não encontrada" /></main></div>} />
  </Route></Routes></StoreProvider>
}
createRoot(document.getElementById('root')!).render(<StrictMode><Boundary><BrowserRouter><App /></BrowserRouter></Boundary></StrictMode>)
