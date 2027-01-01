import type { FastifyRequest } from 'fastify'
import type { Row } from '../db.ts'

export class HttpError extends Error {
  statusCode: number
  constructor(status: number, message: string) { super(message); this.statusCode = status }
}
export const bad = (m: string) => new HttpError(400, m)
export const notFound = (m = 'Não encontrado') => new HttpError(404, m)

/** Mantém só os campos permitidos que vieram no corpo. */
export function pick(body: any, keys: string[]): Row {
  const out: Row = {}
  for (const k of keys) if (body && Object.hasOwn(body, k)) out[k] = body[k]
  return out
}
export function str(v: any, label: string, max = 500): string {
  if (typeof v !== 'string' || !v.trim()) throw bad(`Preencha: ${label}`)
  if (v.length > max) throw bad(`${label}: máximo de ${max} caracteres`)
  return v.trim()
}
export const optStr = (v: any, label: string, max = 500): string | null => v === undefined || v === null || v === '' ? null : str(v, label, max)
export function email(v: any): string {
  const s = str(v, 'e-mail', 200).toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw bad('E-mail inválido')
  return s
}
export function oneOf<T extends string>(v: any, options: readonly T[], label: string): T {
  if (!options.includes(v)) throw bad(`${label} inválido`)
  return v
}
export const id = (v: any): number => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw notFound(); return n }
export const optId = (v: any): number | null => v === null || v === undefined || v === '' ? null : id(v)
export const params = (req: FastifyRequest) => req.params as Record<string, string>
export const query = (req: FastifyRequest) => req.query as Record<string, string | undefined>
export const body = (req: FastifyRequest) => (req.body ?? {}) as Record<string, any>

const hits = new Map<string, { n: number; reset: number }>()
export function rateLimit(key: string, max: number, windowMs: number) {
  const t = Date.now(); const h = hits.get(key)
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset < t) hits.delete(k)
  if (!h || h.reset < t) { hits.set(key, { n: 1, reset: t + windowMs }); return }
  if (++h.n > max) throw new HttpError(429, 'Muitas tentativas. Aguarde um pouco e tente de novo.')
}
