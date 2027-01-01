import { useCallback, useEffect, useRef, useState } from 'react'

export type Row = Record<string, any>
export class ApiError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status } }

export async function api<T = any>(url: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response
  try { r = await fetch(url, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }) } catch { throw new ApiError(0, 'Sem conexão com o servidor. Confira sua internet.') }
  const data = await r.json().catch(() => ({}))
  if (r.status === 401 && !url.startsWith('/api/auth') && !url.startsWith('/api/me')) location.assign('/login')
  if (!r.ok) throw new ApiError(r.status, data.error ?? 'Algo deu errado. Tente de novo.')
  return data
}
export const post = (u: string, b: unknown = {}) => api(u, 'POST', b)
export const patch = (u: string, b: unknown) => api(u, 'PATCH', b)
export const del = (u: string) => api(u, 'DELETE')

/** Busca e mantém o último resultado na tela enquanto recarrega. Respostas fora de ordem são descartadas. */
export function useApi<T = any>(url: string | null) {
  const [s, set] = useState<{ url: string | null; data?: T; error?: ApiError }>({ url: null })
  const seq = useRef(0)
  const reload = useCallback(async () => {
    if (!url) return
    const n = ++seq.current
    try { const data = await api<T>(url); if (n === seq.current) set({ url, data }) } catch (e) { if (n === seq.current) set({ url, error: e as ApiError }) }
  }, [url])
  useEffect(() => { void reload(); return () => { seq.current++ } }, [reload])
  const fresh = s.url === url
  return { data: fresh || s.url?.split('?')[0] === url?.split('?')[0] ? s.data : undefined, error: fresh ? s.error : undefined, reload }
}
export async function fileToUpload(f: File) {
  const data = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] ?? ''); r.onerror = no; r.readAsDataURL(f) })
  return { name: f.name, type: f.type, data }
}
