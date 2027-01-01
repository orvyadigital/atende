import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export type Row = Record<string, any>
const MIGRATIONS = join(import.meta.dirname, 'migrations')
export const DATA_DIR = join(import.meta.dirname, '..', 'data')

export const DATABASE_FILE = process.env.DATABASE_FILE ?? join(DATA_DIR, 'atende.db')
if (DATABASE_FILE !== ':memory:') mkdirSync(dirname(DATABASE_FILE), { recursive: true })
export const db = new DatabaseSync(DATABASE_FILE)
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')

export const now = () => new Date().toISOString()
export const all = (sql: string, ...p: any[]): Row[] => db.prepare(sql).all(...p) as Row[]
export const get = (sql: string, ...p: any[]): Row | undefined => db.prepare(sql).get(...p) as Row | undefined
export const run = (sql: string, ...p: any[]) => db.prepare(sql).run(...p)

const encode = (v: any) => v === undefined ? null : typeof v === 'boolean' ? Number(v) : v !== null && typeof v === 'object' ? JSON.stringify(v) : v

// Nomes de tabela e coluna vêm sempre do código, nunca da requisição.
export function insert(table: string, row: Row): number {
  const keys = Object.keys(row)
  const r = run(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`, ...keys.map((k) => encode(row[k])))
  return Number(r.lastInsertRowid)
}
export function update(table: string, where: Row, patch: Row): number {
  const keys = Object.keys(patch); const w = Object.keys(where)
  if (!keys.length) return 0
  const r = run(`UPDATE ${table} SET ${keys.map((k) => `${k}=?`).join(',')} WHERE ${w.map((k) => `${k}=?`).join(' AND ')}`,
    ...keys.map((k) => encode(patch[k])), ...w.map((k) => where[k]))
  return Number(r.changes)
}

let depth = 0
export function tx<T>(fn: () => T): T {
  if (depth) return fn()
  db.exec('BEGIN IMMEDIATE'); depth++
  try { const r = fn(); db.exec('COMMIT'); return r } catch (e) { db.exec('ROLLBACK'); throw e } finally { depth-- }
}

export const json = <T = any>(s: any, fallback: T): T => { try { return s ? JSON.parse(s) : fallback } catch { return fallback } }

export function migrate(): string[] {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)')
  const done = new Set(all('SELECT name FROM schema_migrations').map((r) => r.name))
  const pending = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql') && !done.has(f)).sort()
  for (const f of pending) tx(() => {
    db.exec(readFileSync(join(MIGRATIONS, f), 'utf8'))
    run('INSERT INTO schema_migrations VALUES (?,?)', f, now())
  })
  return pending
}
