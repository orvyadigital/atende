import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { api, type Row } from './api.ts'

type Toast = { id: number; text: string; error?: boolean; undo?: () => void }
type Store = {
  me: Row; boot: Row; counts: Record<string, number>; reloadMe: () => Promise<void>; reloadBoot: () => Promise<void>
  toast: (text: string, o?: { error?: boolean; undo?: () => void }) => void
  /** Executa uma ação, mostra erro em toast e devolve se deu certo. */
  run: (fn: () => Promise<any>, ok?: string) => Promise<any>
  isAdmin: boolean; member: (id?: number | null) => Row | undefined
}
const Ctx = createContext<Store>(null as any)
export const useStore = () => useContext(Ctx)
const listeners = new Set<(e: Row) => void>()
export function useLive(fn: (e: Row) => void) { const ref = useRef(fn); ref.current = fn; useEffect(() => { const l = (e: Row) => ref.current(e); listeners.add(l); return () => { listeners.delete(l) } }, []) }

export function useToasts() {
  const [list, set] = useState<Toast[]>([])
  const toast = useCallback((text: string, o: { error?: boolean; undo?: () => void } = {}) => { const id = Date.now() + Math.random(); set((l) => [...l.slice(-2), { id, text, ...o }]); setTimeout(() => set((l) => l.filter((t) => t.id !== id)), o.undo ? 8000 : 5000) }, [])
  const view = <div className="toasts" role="status" aria-live="polite">{list.map((t) => <div key={t.id} className={`toast ${t.error ? 'error' : ''}`}><span className="grow">{t.text}</span>{t.undo && <button className="btn sm primary" onClick={() => { t.undo!(); set((l) => l.filter((x) => x.id !== t.id)) }}>Desfazer</button>}<button aria-label="Dispensar" onClick={() => set((l) => l.filter((x) => x.id !== t.id))}><X size={15} /></button></div>)}</div>
  const run = useCallback(async (fn: () => Promise<any>, ok?: string) => { try { const r = await fn(); if (ok) toast(ok); return r ?? true } catch (e) { toast((e as Error).message, { error: true }); return undefined } }, [toast])
  return { toast, run, view }
}

/**
 * Todas as abas dividem uma conexão de tempo real: a que obtém a trava abre o EventSource e repassa às outras.
 * Sem isso, a sexta aba travaria no limite de conexões do HTTP/1.1.
 */
function sharedEvents(name: string, handle: (e: Row) => void): () => void {
  const channel = new BroadcastChannel(name); const abort = new AbortController(); let release = () => {}; channel.onmessage = (m) => handle(m.data)
  const open = () => {
    const es = new EventSource('/api/events'); let lost = false; const send = (e: Row) => { handle(e); channel.postMessage(e) }
    es.onmessage = (m) => send(JSON.parse(m.data)); es.onerror = () => { lost = true }
    // Depois de uma queda, busca de novo o que pode ter mudado.
    es.onopen = () => { if (lost) { lost = false; send({ type: 'reconnect' }) } }
    return () => es.close()
  }
  let close = () => {}
  if (navigator.locks) navigator.locks.request(name, { signal: abort.signal }, () => { close = open(); handle({ type: 'reconnect' }); return new Promise<void>((r) => { release = r }) }).catch(() => {})
  else close = open()
  return () => { abort.abort(); close(); release(); channel.close() }
}

export function StoreProvider({ me, reloadMe, children }: { me: Row; reloadMe: () => Promise<void>; children: ReactNode }) {
  const [boot, setBoot] = useState<Row | null>(null); const [counts, setCounts] = useState<Record<string, number>>({}); const { toast, run, view } = useToasts()
  const reloadBoot = useCallback(async () => { setBoot(await api('/api/bootstrap')) }, [])
  useEffect(() => {
    void reloadBoot().catch(() => {}); let timer: any
    const load = () => api('/api/inbox/counts').then(setCounts).catch(() => {})
    void load()
    const handle = (e: Row) => { if (e.type === 'reconnect') void load(); if (e.type === 'presence') void reloadBoot().catch(() => {}); else { clearTimeout(timer); timer = setTimeout(load, 250) } listeners.forEach((l) => l(e)) }
    const stop = sharedEvents(`atende.events.${me.tenant.id}.${me.user.id}`, handle)
    return () => { stop(); clearTimeout(timer) }
  }, [me.tenant.id])
  const value = useMemo(() => ({ me, boot: boot!, counts, reloadMe, reloadBoot, toast, run, isAdmin: me.role === 'admin', member: (id?: number | null) => boot?.members.find((m: Row) => m.id === id) }), [me, boot, counts])
  if (!boot) return <div className="spinner" role="status" aria-label="Carregando" />
  return <Ctx.Provider value={value}>{children}{view}</Ctx.Provider>
}
