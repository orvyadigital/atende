import { useEffect, useRef, useState, type ReactNode } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { BarChart3, BookOpen, Bot, CalendarClock, CircleUser, Compass, Inbox, LayoutGrid, LogOut, MessageSquareText, Moon, Pin, PinOff, Search, Send, Settings, Shield, Sun, UserPlus, Users } from 'lucide-react'
import { api, post, patch } from '../lib/api.ts'
import { useStore } from '../lib/store.tsx'
import { getTheme, pref, setTheme } from '../lib/theme.ts'
import { Avatar, Menu } from './ui.tsx'

export type Command = { label: string; hint?: string; icon?: ReactNode; keywords?: string; run: () => void }
/** A tela ativa registra aqui os comandos da paleta (a Inbox adiciona os da conversa aberta). */
export const pageCommands: { current: Command[] } = { current: [] }
export const openPalette = () => dispatchEvent(new Event('atende:palette'))

export function Shell() {
  const { me, run, reloadMe, reloadBoot, counts } = useStore(); const nav = useNavigate(); const { pathname } = useLocation()
  const [mini, setMini] = useState(pref.get('nav', '') === 'mini'); const f = me.tenant.features
  const items: [string, string, any, boolean?][] = [['/operator', 'Operador', Compass], ['/inbox', 'Inbox', Inbox], ['/ai', 'Agente IA', Bot, f.ai_agent], ['/knowledge', 'Conhecimento', BookOpen], ['/reports', 'Relatórios', BarChart3], ['/outbound', 'Saídas', Send, f.outbound], ['/contacts', 'Contatos', Users], ['/workforce', 'Força de Trabalho', CalendarClock, f.workforce]]
  const go = (to: string, label: string, Icon: any) => <NavLink key={to} to={to} className={({ isActive }) => `nav-item ${isActive && !(to === '/settings' && pathname.startsWith('/settings/messenger')) ? 'on' : ''}`} title={mini ? label : undefined}><Icon size={16} strokeWidth={2.3} /><span className="label cut grow">{label}</span></NavLink>
  const switchTo = (id: number) => run(async () => { await post('/api/me/workspace', { tenant_id: id }); location.assign('/inbox') })
  const theme = getTheme()
  return <div className="app">
    {me.impersonating && <div className="imp">Você está acessando {me.tenant.name} como Super Admin.<button onClick={() => run(async () => { await post('/api/me/stop-impersonating'); location.assign(`/admin/tenants/${me.tenant.id}`) })}>Voltar ao Console</button></div>}
    <div className="app-body">
      <nav className={`nav ${mini ? 'mini' : ''}`} aria-label="Principal">
        <div className="nav-top"><NavLink to="/start" aria-label="Início"><img src="/icon.svg" alt="" /></NavLink><button className="icon-btn plain sm" aria-label={mini ? 'Expandir navegação' : 'Recolher navegação'} onClick={() => { setMini(!mini); pref.set('nav', mini ? '' : 'mini') }}>{mini ? <Pin size={14} /> : <PinOff size={14} />}</button></div>
        <div className="nav-list">{items.filter((i) => i[3] !== false).map(([to, l, I]) => go(to, l, I))}</div>
        <div className="nav-list bottom">
          <button className="nav-item" onClick={openPalette} title={mini ? 'Pesquisar' : undefined}><Search size={16} strokeWidth={2.3} /><span className="label grow">Pesquisar</span><kbd>Ctrl</kbd><kbd>K</kbd></button>
          {me.role === 'admin' && <NavLink to="/settings/messenger" className={({ isActive }) => `nav-item ${isActive ? 'on' : ''}`} title={mini ? 'Widget de chat' : undefined}><MessageSquareText size={16} strokeWidth={2.3} /><span className="label cut">Widget de chat</span></NavLink>}
          {me.role === 'admin' && <NavLink to="/settings/members?novo=1" className={() => 'nav-item'} title={mini ? 'Convidar equipe' : undefined}><UserPlus size={16} strokeWidth={2.3} /><span className="label cut">Convidar equipe</span></NavLink>}
          {go('/settings', 'Configurações', Settings)}
          <Menu trigger={(p) => <button {...p} className="nav-item"><Avatar name={me.user.name} id={me.user.id} size={18} status={me.away ? 'away' : 'on'} /><span className="label cut">{me.user.name}</span></button>} items={[
            { label: me.away ? 'Voltar a ficar disponível' : 'Ficar ausente', icon: <CircleUser size={15} />, onSelect: () => run(async () => { await patch('/api/me', { away: !me.away }); await reloadMe(); await reloadBoot() }, me.away ? 'Você está disponível' : 'Você está ausente. O rodízio não envia conversas para você.') },
            { divider: true, label: '' }, { heading: true, label: 'Área de trabalho' },
            ...me.workspaces.map((w: any) => ({ label: w.name + (w.status === 'suspended' ? ' (suspensa)' : ''), checked: w.id === me.tenant.id, icon: <LayoutGrid size={15} />, onSelect: () => { if (w.id !== me.tenant.id) void switchTo(w.id) } })),
            { divider: true, label: '' }, { heading: true, label: 'Tema' },
            ...([['light', 'Claro', Sun], ['dark', 'Escuro', Moon], ['system', 'Do sistema', LayoutGrid]] as const).map(([k, label, I]) => ({ label, checked: theme === k, icon: <I size={15} />, onSelect: () => { setTheme(k); void reloadMe() } })),
            { divider: true, label: '' }, { label: 'Meu perfil', icon: <Settings size={15} />, onSelect: () => nav('/settings/profile') },
            ...(me.user.is_super_admin ? [{ label: 'Console Admin', icon: <Shield size={15} />, onSelect: () => nav('/admin') }] : []),
            { label: 'Sair', icon: <LogOut size={15} />, onSelect: () => run(async () => { await post('/api/auth/logout'); location.assign('/login') }) },
          ]} />
        </div>
      </nav>
      <Outlet />
    </div>
    <Palette />
    <span className="sr" aria-live="polite">{counts.mine !== undefined ? `${counts.mine} conversas abertas com você` : ''}</span>
  </div>
}

function Palette() {
  const nav = useNavigate(); const { me } = useStore(); const ref = useRef<HTMLDialogElement>(null); const [open, setOpen] = useState(false); const [q, setQ] = useState(''); const [hot, setHot] = useState(0); const [found, setFound] = useState<Command[]>([])
  useEffect(() => {
    const show = () => { setQ(''); setHot(0); setFound([]); setOpen(true) }
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); show() } }
    addEventListener('atende:palette', show); addEventListener('keydown', key); return () => { removeEventListener('atende:palette', show); removeEventListener('keydown', key) }
  }, [])
  useEffect(() => { if (open) ref.current?.showModal(); else ref.current?.close() }, [open])
  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return }
    let live = true
    const t = setTimeout(async () => {
      const [c, p, a] = await Promise.all([api(`/api/conversations?view=all&state=any&q=${encodeURIComponent(q)}`), api(`/api/contacts?q=${encodeURIComponent(q)}`), api(`/api/articles?search=${encodeURIComponent(q)}`)].map((x) => x.catch(() => ({ items: [] }))))
      if (live) setFound([...c.items.slice(0, 5).map((x: any) => ({ label: `#${x.number} ${x.contact_name ?? 'Visitante'}: ${x.last_body}`, icon: <Inbox size={15} />, run: () => nav(`/inbox/all/${x.id}`) })), ...p.items.slice(0, 4).map((x: any) => ({ label: `${x.name ?? 'Visitante'}${x.email ? ` · ${x.email}` : ''}`, icon: <Users size={15} />, run: () => nav(`/contacts/${x.id}`) })), ...(Array.isArray(a) ? a : []).slice(0, 4).map((x: any) => ({ label: x.title, icon: <BookOpen size={15} />, run: () => nav(`/knowledge/articles/${x.id}`) }))])
    }, 180)
    return () => { live = false; clearTimeout(t) }
  }, [q])
  const pages: Command[] = [['Inbox', '/inbox'], ['Contatos', '/contacts'], ['Conhecimento', '/knowledge'], ['Relatórios', '/reports'], ['Agente IA', '/ai'], ['Workflows', '/ai/workflows'], ['Saídas', '/outbound'], ['Força de Trabalho', '/workforce'], ['Configurações', '/settings'], ['Atalhos de teclado', '/settings/shortcuts'], ['Operador', '/operator'], ...(me.user.is_super_admin ? [['Console Admin', '/admin']] : [])].map(([l, to]) => ({ label: `Ir para ${l}`, run: () => nav(to) }))
  const list = [...pageCommands.current, ...pages].filter((c) => !q || `${c.label} ${c.keywords ?? ''}`.toLowerCase().includes(q.toLowerCase())).concat(found)
  const pick = (c?: Command) => { if (!c) return; setOpen(false); setTimeout(c.run) }
  useEffect(() => { ref.current?.querySelector('.hot')?.scrollIntoView({ block: 'nearest' }) }, [hot])
  return <dialog ref={ref} className="palette" aria-label="Paleta de comandos" onClose={() => setOpen(false)} onMouseDown={(e) => { if (e.target === ref.current) setOpen(false) }} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'ArrowDown') { e.preventDefault(); setHot(Math.min(hot + 1, list.length - 1)) } if (e.key === 'ArrowUp') { e.preventDefault(); setHot(Math.max(hot - 1, 0)) } if (e.key === 'Enter') { e.preventDefault(); pick(list[hot]) } }}>
    {open && <div><div className="palette-input"><Search size={16} /><input autoFocus aria-label="Digite um comando ou pesquise" placeholder="Digite um comando ou pesquise…" value={q} onChange={(e) => { setQ(e.target.value); setHot(0) }} /></div>
      <div className="palette-list">{list.map((c, i) => <button key={i} className={`menu-item ${i === hot ? 'hot' : ''}`} tabIndex={-1} onMouseMove={() => setHot(i)} onClick={() => pick(c)}>{c.icon}<span className="grow cut">{c.label}</span>{c.hint?.split(' ').map((k) => <kbd key={k}>{k}</kbd>)}</button>)}{!list.length && <Empty2 />}</div>
      <div className="palette-foot">↑↓ navegar · ↵ selecionar · esc fechar</div></div>}
  </dialog>
}
const Empty2 = () => <div className="empty">Nada encontrado para essa busca</div>

/** Layout de módulo: navegação secundária à esquerda e conteúdo à direita. */
export function Module({ title, side, action, children }: { title: string; side: ReactNode; action?: ReactNode; children: ReactNode }) {
  return <div className="work"><aside className="panel subtle side"><header className="panel-head"><h1>{title}</h1><div className="end">{action}</div></header><div className="scroll"><nav aria-label={title} style={{ padding: 0 }}>{side}</nav></div></aside><main className="panel main">{children}</main></div>
}
export function SideLink({ to, icon, children, n, sub, end }: { to: string; icon?: ReactNode; children: ReactNode; n?: number; sub?: boolean; end?: boolean }) {
  return <NavLink to={to} end={end} className={({ isActive }) => `side-item ${isActive ? 'on' : ''} ${sub ? 'sub' : ''}`}>{icon}<span className="cut">{children}</span>{n !== undefined && <span className="n num">{n}</span>}</NavLink>
}
