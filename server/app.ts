import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import fastifyStatic from '@fastify/static'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { HttpError } from './lib/http.ts'
import { all, get } from './db.ts'
import auth from './routes/auth.ts'
import inbox from './routes/inbox.ts'
import crm from './routes/crm.ts'
import content from './routes/content.ts'
import settings from './routes/settings.ts'
import reports from './routes/reports.ts'
import admin from './routes/admin.ts'
import integrations from './routes/integrations.ts'
import whatsapp from './routes/whatsapp.ts'
import publicRoutes from './routes/public.ts'
import uploads, { UPLOAD_DIR } from './routes/uploads.ts'
import { demoPage } from './demo.ts'

const DIST = join(import.meta.dirname, '..', 'dist')

export async function buildApp() {
  const app = Fastify({ bodyLimit: 2 * 1024 * 1024, trustProxy: process.env.TRUST_PROXY === '1' })
  await app.register(cookie)

  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-content-type-options', 'nosniff').header('referrer-policy', 'strict-origin-when-cross-origin')
    // O painel não pode ser embutido em outros sites; só o widget pode.
    if (!req.url.startsWith('/widget')) reply.header('content-security-policy', "frame-ancestors 'self'")
    const open = /^\/api\/(widget|v1|help)\//.test(req.url)
    if (open) {
      reply.header('access-control-allow-origin', '*').header('access-control-allow-headers', 'content-type,x-visitor,authorization').header('access-control-allow-methods', 'GET,POST,OPTIONS')
      if (req.method === 'OPTIONS') return reply.code(204).send()
    } else if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers.origin) {
      // Proteção contra CSRF: rotas com cookie só aceitam a própria origem.
      if (new URL(req.headers.origin).host !== req.headers.host) throw new HttpError(403, 'Origem não permitida')
    }
  })
  app.setErrorHandler((err: any, req, reply) => {
    const status = err.statusCode ?? 500
    if (status >= 500) console.error(req.method, req.url, err)
    reply.code(status).send({ error: status >= 500 ? 'Algo deu errado do nosso lado. Tente de novo.' : err.message })
  })

  for (const r of [auth, inbox, crm, content, settings, reports, admin, integrations, whatsapp, publicRoutes, uploads]) await app.register(r)
  app.get('/api/health', async () => ({ ok: true, migrations: get('SELECT count(*) n FROM schema_migrations')!.n }))

  mkdirSync(UPLOAD_DIR, { recursive: true })
  await app.register(fastifyStatic, { root: UPLOAD_DIR, prefix: '/uploads/', decorateReply: false, index: false, setHeaders: (res: any, path: string) => { if (!/\.(png|jpg|gif|webp)$/.test(path)) res.setHeader('content-disposition', 'attachment') } })
  app.get('/demo', async (_req, reply) => reply.type('text/html').send(demoPage(null, all("SELECT name,slug FROM tenants WHERE status<>'suspended' ORDER BY id"))))
  app.get('/demo/:slug', async (req, reply) => {
    const t = get("SELECT name,slug,widget_key FROM tenants WHERE slug=? AND status<>'suspended'", (req.params as any).slug)
    if (!t) return reply.code(404).type('text/html').send(demoPage(null, []))
    return reply.type('text/html').send(demoPage(t, all("SELECT name,slug FROM tenants WHERE status<>'suspended' ORDER BY id")))
  })

  if (existsSync(DIST)) {
    await app.register(fastifyStatic, { root: DIST, prefix: '/', index: false })
    app.get('/', (_r, reply) => reply.redirect('/inbox'))
    app.get('/widget', (_r, reply) => reply.sendFile('widget.html'))
  }
  app.setNotFoundHandler((req, reply) => {
    if (req.method !== 'GET' || /^\/(api|uploads|assets)\//.test(req.url) || !existsSync(DIST)) return reply.code(404).send({ error: 'Não encontrado' })
    return reply.sendFile('index.html')
  })
  return app
}
