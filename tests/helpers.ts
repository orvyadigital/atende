process.env.DATABASE_FILE = ':memory:'
process.env.ATENDE_AI ??= 'off'
process.env.UPLOAD_DIR = `${process.env.TEMP ?? '/tmp'}/atende-test-uploads`
const { migrate, get } = await import('../server/db.ts')
const { seed, DEMO_PASSWORD } = await import('../server/seed.ts')
const { buildApp } = await import('../server/app.ts')
migrate(); seed()
export const app = await buildApp()
export const PASSWORD = DEMO_PASSWORD
export const tenant = (slug: string) => get('SELECT * FROM tenants WHERE slug=?', slug)!

export function client(cookie = '') {
  const call = async (method: any, url: string, payload?: any, headers: Record<string, string> = {}) => {
    const r = await app.inject({ method, url, payload, headers: { ...(cookie ? { cookie } : {}), ...headers } })
    return { status: r.statusCode, body: r.headers['content-type']?.toString().includes('json') ? r.json() : r.body, headers: r.headers }
  }
  return { get: (u: string, h?: any) => call('GET', u, undefined, h), post: (u: string, b: any = {}, h?: any) => call('POST', u, b, h), patch: (u: string, b: any) => call('PATCH', u, b), put: (u: string, b: any) => call('PUT', u, b), del: (u: string) => call('DELETE', u) }
}
export async function login(email: string, password = PASSWORD) {
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } })
  if (r.statusCode !== 200) throw new Error(`login ${email}: ${r.body}`)
  return client(String(r.headers['set-cookie']).split(';')[0])
}
