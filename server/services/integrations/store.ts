import { get, now, run } from '../../db.ts'
import { seal, unseal } from '../../lib/secrets.ts'
import type { Credentials } from './types.ts'

const purpose = (key: string) => `platform_integrations:${key}`

export type Stored = { enabled: boolean; credentials: Credentials | null; unreadable: boolean; saved_at: string | null; saved_by: string | null }

/** Uso interno do servidor: devolve a credencial aberta. Para a tela, só `mask`. */
export function stored(key: string): Stored {
  const r = get('SELECT i.enabled,i.credentials,i.saved_at,u.name saved_by FROM platform_integrations i LEFT JOIN users u ON u.id=i.saved_by WHERE i.key=?', key)
  const s: Stored = { enabled: r ? !!r.enabled : true, credentials: null, unreadable: false, saved_at: r?.saved_at ?? null, saved_by: r?.saved_by ?? null }
  if (r?.credentials) try { s.credentials = JSON.parse(unseal(r.credentials, purpose(key))) } catch { s.unreadable = true }
  return s
}
export function saveCredentials(key: string, credentials: Credentials, userId: number) {
  run(`INSERT INTO platform_integrations (key,credentials,saved_by,saved_at,connected_at) VALUES (?1,?2,?3,?4,?4)
    ON CONFLICT(key) DO UPDATE SET credentials=excluded.credentials,saved_by=excluded.saved_by,saved_at=excluded.saved_at,connected_at=coalesce(connected_at,excluded.connected_at)`, key, seal(JSON.stringify(credentials), purpose(key)), userId, now())
}
export const setEnabled = (key: string, on: boolean) =>
  run('INSERT INTO platform_integrations (key,enabled) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET enabled=excluded.enabled', key, on ? 1 : 0)
export const forget = (key: string) => run('DELETE FROM platform_integrations WHERE key=?', key)

/** O bastante para reconhecer qual credencial está salva, sem revelá-la. */
export const mask = (value: string) => (value.length >= 24 ? `${value.slice(0, 7)}…${value.slice(-4)}` : '••••••••')
