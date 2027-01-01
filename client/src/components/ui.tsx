import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, Eye, EyeOff, PanelLeft, Search, X } from 'lucide-react'
import type { Row } from '../lib/api.ts'

const AVATAR = ['#9ec5fa', '#61d65c', '#f9a286', '#ec93b1', '#b19efa', '#f98686', '#85e0d9', '#ffdb66']
export function Avatar({ name, id = 0, size = 24, status }: { name?: string | null; id?: number; size?: number; status?: 'on' | 'away' | 'off' }) {
  return <span className="avatar" aria-hidden="true" style={{ width: size, height: size, fontSize: size * 0.46, background: AVATAR[id % AVATAR.length] }}>{(name?.trim()[0] ?? '?').toUpperCase()}{status && <span className={`dot ${status}`} />}</span>
}
export const Badge = ({ color = '', children }: { color?: string; children: ReactNode }) => <span className={`badge ${color}`}>{children}</span>
export const Spinner = () => <div className="spinner" role="status" aria-label="Carregando" />
export function Empty({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) { return <div className="empty">{icon}<h2>{title}</h2>{children && <p>{children}</p>}{action}</div> }
export function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) { return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className="toggle" onClick={() => onChange(!on)} /> }
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) { return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label> }
/** Campo de credencial: oculto por padrão, sem correção automática e ignorado pelos gerenciadores de senha. */
export function SecretField({ label, hint, value, onChange, placeholder, invalid, readOnly, autoFocus }: { label: string; hint: ReactNode; value: string; onChange: (v: string) => void; placeholder?: string; invalid?: boolean; readOnly?: boolean; autoFocus?: boolean }) {
  const [show, setShow] = useState(false); const id = useId()
  return <div className="field"><label htmlFor={id}>{label}</label>
    <div className="secret"><input id={id} className="input" type={show ? 'text' : 'password'} value={value} placeholder={placeholder} readOnly={readOnly} autoFocus={autoFocus} aria-invalid={invalid || undefined} aria-describedby={`${id}-hint`} autoComplete="off" autoCapitalize="none" spellCheck={false} data-1p-ignore data-lpignore="true" onChange={(e) => onChange(e.target.value)} />
      <button type="button" className="icon-btn plain" aria-label={show ? `Ocultar ${label}` : `Mostrar ${label}`} onClick={() => setShow(!show)}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button></div>
    <small id={`${id}-hint`}>{hint}</small></div>
}
export function SearchBox({ value, onChange, placeholder = 'Pesquisar', autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean }) { return <label className="search"><Search size={15} /><input type="search" aria-label={placeholder} placeholder={placeholder} value={value} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} /></label> }
export function Tabs({ tabs, value, onChange }: { tabs: [string, string][]; value: string; onChange: (v: string) => void }) { return <div className="tabs" role="tablist">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={k === value} className={`tab ${k === value ? 'on' : ''}`} onClick={() => onChange(k)}>{l}</button>)}</div> }
export function Segmented({ options, value, onChange, label }: { options: [string, ReactNode][]; value: string; onChange: (v: string) => void; label: string }) { return <div className="seg" role="group" aria-label={label}>{options.map(([k, l]) => <button key={k} type="button" aria-pressed={k === value} onClick={() => onChange(k)}>{l}</button>)}</div> }
export function PanelHead({ title, children, onToggle }: { title: ReactNode; children?: ReactNode; onToggle?: () => void }) { return <header className="panel-head">{onToggle && <button className="icon-btn plain" aria-label="Mostrar ou ocultar menu" onClick={onToggle}><PanelLeft size={17} /></button>}<h1>{title}</h1><div className="row end">{children}</div></header> }

/** Corpo de página com rolagem: cuida de carregamento e erro. */
export const PageBody = ({ r, children }: { r: { data?: any; error?: Error }; children: () => ReactNode }) => <div className="scroll pad"><div className="page stack">{r.error ? <Empty title="Não foi possível carregar">{r.error.message}</Empty> : !r.data ? <Spinner /> : children()}</div></div>

export type Item = { label: string; icon?: ReactNode; hint?: ReactNode; checked?: boolean; danger?: boolean; heading?: boolean; divider?: boolean; onSelect?: () => void }
type TriggerProps = { onClick: () => void; ref: any; 'aria-haspopup': 'menu'; 'aria-expanded': boolean }

/** Menu suspenso com busca opcional e teclado. Fica em portal para não ser cortado pelos painéis. */
export function Menu({ trigger, items, search, align = 'start', empty = 'Nada encontrado' }: { trigger: (p: TriggerProps) => ReactNode; items: Item[]; search?: boolean; align?: 'start' | 'end'; empty?: string }) {
  const [open, setOpen] = useState(false); const [q, setQ] = useState(''); const [hot, setHot] = useState(0)
  const btn = useRef<HTMLElement>(null); const box = useRef<HTMLDivElement>(null)
  const shown = items.filter((i) => !q || (!i.heading && !i.divider && i.label.toLowerCase().includes(q.toLowerCase())))
  const usable = shown.filter((i) => i.onSelect)
  const close = (refocus = true) => { setOpen(false); setQ(''); setHot(0); if (refocus) btn.current?.focus() }
  useLayoutEffect(() => {
    if (!open || !box.current || !btn.current) return
    const b = btn.current.getBoundingClientRect(), m = box.current; const h = m.offsetHeight, w = m.offsetWidth
    const below = b.bottom + 6 + h <= innerHeight - 8
    m.style.top = `${Math.max(8, below ? b.bottom + 6 : b.top - h - 6)}px`; m.style.left = `${Math.max(8, Math.min(align === 'end' ? b.right - w : b.left, innerWidth - w - 8))}px`
  }, [open, shown.length])
  useEffect(() => {
    if (!open) return
    if (!search) box.current?.focus()
    const out = (e: Event) => { if (!box.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) close(false) }
    const move = (e: Event) => { if (!box.current?.contains(e.target as Node)) close(false) }
    document.addEventListener('pointerdown', out); addEventListener('resize', move); document.addEventListener('scroll', move, true)
    return () => { document.removeEventListener('pointerdown', out); removeEventListener('resize', move); document.removeEventListener('scroll', move, true) }
  }, [open])
  const key = (e: React.KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Escape') { e.preventDefault(); close() } else if (e.key === 'ArrowDown') { e.preventDefault(); setHot((hot + 1) % usable.length) } else if (e.key === 'ArrowUp') { e.preventDefault(); setHot((hot - 1 + usable.length) % usable.length) } else if (e.key === 'Enter' || (e.key === ' ' && !search)) { e.preventDefault(); const i = usable[hot]; close(); i?.onSelect?.() } else if (e.key === 'Tab') close(false)
  }
  useEffect(() => { box.current?.querySelector('.hot')?.scrollIntoView({ block: 'nearest' }) }, [hot])
  const host = btn.current?.closest('dialog') ?? document.body
  return <>{trigger({ ref: btn, onClick: () => open ? close() : setOpen(true), 'aria-haspopup': 'menu', 'aria-expanded': open })}
    {open && createPortal(<div className="menu" role="menu" tabIndex={-1} ref={box} onKeyDown={key} style={{ outline: 0 }}>
      {search && <SearchBox value={q} onChange={(v) => { setQ(v); setHot(0) }} autoFocus />}
      {shown.length === 0 && <div className="menu-label">{empty}</div>}
      {shown.map((i, n) => i.divider ? <hr key={n} /> : i.heading ? <div key={n} className="menu-label">{i.label}</div> :
        <button key={n} type="button" role="menuitem" tabIndex={-1} className={`menu-item ${i.danger ? 'danger' : ''} ${usable[hot] === i ? 'hot' : ''}`} onMouseEnter={() => setHot(usable.indexOf(i))} onClick={() => { close(); i.onSelect?.() }}>{i.icon}<span className="cut grow">{i.label}</span>{i.checked && <Check size={15} />}{i.hint}</button>)}
    </div>, host)}</>
}

export function Modal({ title, onClose, children, foot, wide, onSubmit }: { title: string; onClose: () => void; children: ReactNode; foot?: ReactNode; wide?: boolean; onSubmit?: () => void }) {
  const ref = useRef<HTMLDialogElement>(null); const tid = useId()
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); d.querySelector<HTMLElement>('.modal-body input:not([type=file]):not(:disabled), .modal-body textarea, .modal-body select')?.focus(); return () => d.close() }, [])
  const inner = <><header className="modal-head"><h2 id={tid}>{title}</h2><button type="button" className="icon-btn plain" aria-label="Fechar" onClick={onClose}><X size={17} /></button></header><div className="modal-body">{children}</div>{foot && <footer className="modal-foot">{foot}</footer>}</>
  return <dialog ref={ref} className={`modal ${wide ? 'wide' : ''}`} aria-labelledby={tid} onCancel={(e) => { e.preventDefault(); onClose() }} onKeyDown={(e) => e.stopPropagation()} onMouseDown={(e) => { if (e.target === ref.current) onClose() }}>
    <div>{onSubmit ? <form style={{ display: 'contents' }} onSubmit={(e) => { e.preventDefault(); onSubmit() }}>{inner}</form> : inner}</div></dialog>
}

/** Confirmação para ações que não têm volta. */
export function Confirm({ title, text, action, onConfirm, onClose }: { title: string; text: string; action: string; onConfirm: () => void; onClose: () => void }) {
  return <Modal title={title} onClose={onClose} foot={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn danger" onClick={() => { onClose(); onConfirm() }}>{action}</button></>}><p>{text}</p></Modal>
}

export function Table({ head, rows, onRow, empty }: { head: (string | { label: string; right?: boolean; sort?: string })[]; rows: { key: string | number; cells: ReactNode[]; data?: Row }[]; onRow?: (r: any) => void; empty?: ReactNode }) {
  if (!rows.length && empty) return <>{empty}</>
  return <div className="table-wrap"><table><thead><tr>{head.map((h, i) => <th key={i} className={typeof h === 'object' && h.right ? 'right' : ''}>{typeof h === 'string' ? h : h.label}</th>)}</tr></thead>
    <tbody>{rows.map((r) => <tr key={r.key} className={onRow ? 'click' : ''} tabIndex={onRow ? 0 : undefined} onClick={(e) => { if (!(e.target as HTMLElement).closest('button,a,input')) onRow?.(r.data ?? r) }} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onRow?.(r.data ?? r) }}>{r.cells.map((c, i) => <td key={i} className={typeof head[i] === 'object' && (head[i] as any).right ? 'right num' : ''}>{c}</td>)}</tr>)}</tbody></table></div>
}
