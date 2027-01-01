import type { FastifyInstance } from 'fastify'
import { audit, superAdmin } from '../lib/auth.ts'
import { bad, body, optId, params, rateLimit, str } from '../lib/http.ts'
import { linkMailbox } from '../services/email.ts'
import { CATALOG, find } from '../services/integrations/index.ts'
import { forget, mask, saveCredentials, setEnabled, stored } from '../services/integrations/store.ts'
import type { Credentials, Integration } from '../services/integrations/types.ts'

const summary = (i: Integration) => ({ key: i.key, logo: i.group?.key ?? i.key, name: i.name, short: i.short ?? i.name, group: i.group ?? null, category: i.category, description: i.description, ...i.status() })

/** Tudo o que a tela recebe passa por aqui. A credencial só sai mascarada. */
function detail(i: Integration) {
  const s = stored(i.key)
  return {
    ...summary(i), used_by: i.used_by, fallback: i.fallback, data_notice: i.data_notice, facts: i.facts(), test_note: i.test_note,
    fields: i.fields.map(({ check, ...f }) => ({ ...f, saved: s.credentials?.[f.name] ? (f.secret ? mask(s.credentials[f.name]) : s.credentials[f.name]) : null })),
    saved_at: s.saved_at, saved_by: s.saved_by, usage: i.usage(),
  }
}
function readCredentials(i: Integration, input: any): Credentials {
  // Para mudar só o domínio, por exemplo, o segredo em branco continua sendo o que está salvo.
  const kept = i.fields.length > 1 ? stored(i.key).credentials : null
  return Object.fromEntries(i.fields.flatMap((f) => {
    if (f.optional && !String(input?.[f.name] ?? '').trim()) return []
    const value = str((f.secret && input?.[f.name] === '' && kept?.[f.name]) || input?.[f.name], f.label, 500)
    // A credencial vai em cabeçalho HTTP: quebra de linha ou caractere invisível faria o pedido falhar sem explicação.
    if (!/^[\x21-\x7e]+$/.test(value)) throw bad(`${f.label}: há espaço ou caractere inválido. Copie de novo.`)
    const problem = f.check?.(value)
    if (problem) throw bad(problem)
    return [[f.name, value]]
  }))
}

export default async function (app: FastifyInstance) {
  app.get('/api/admin/integrations', async (req) => { superAdmin(req); return CATALOG.map(summary) })
  app.get('/api/admin/integrations/:key', async (req) => { superAdmin(req); return detail(find(params(req).key)) })

  /** Com credenciais no corpo, testa sem salvar. Sem elas, testa a conexão em uso. */
  app.post('/api/admin/integrations/:key/test', async (req) => {
    const c = superAdmin(req); const i = find(params(req).key); const b = body(req)
    rateLimit(`integration:${c.userId}`, 10, 60_000)
    return i.test(b.credentials ? readCredentials(i, b.credentials) : undefined)
  })
  app.put('/api/admin/integrations/:key', async (req) => {
    const c = superAdmin(req); const i = find(params(req).key); const credentials = readCredentials(i, body(req).credentials)
    rateLimit(`integration:${c.userId}`, 10, 60_000)
    const test = await i.test(credentials)
    // Credencial recusada não substitui a que está valendo. Queda do serviço ou falta de crédito não impedem de salvar.
    if (test.problem?.kind === 'credential' || test.problem?.kind === 'domain') return { saved: false, test }
    saveCredentials(i.key, credentials, c.userId)
    await i.connect(test)
    audit({ ...c, tenantId: null }, 'integration.connected', i.name, { ok: test.ok }, req.ip)
    // Conectar faz mais que testar, como avisar a Meta do endereço: o estado final é o que vale.
    return { saved: true, test, state: i.status().state }
  })
  /** Qual conta usa cada caixa. `tenant_id` nulo desliga. */
  app.put('/api/admin/integrations/hostinger/mailboxes/:mailbox', async (req) => {
    const c = superAdmin(req); const b = body(req); rateLimit(`mailbox:${c.userId}`, 30, 60_000)
    const address = await linkMailbox(params(req).mailbox, optId(b.tenant_id)); audit({ ...c, tenantId: null }, b.tenant_id ? 'mailbox.linked' : 'mailbox.unlinked', address, {}, req.ip); return { ok: true }
  })
  app.patch('/api/admin/integrations/:key', async (req) => {
    const c = superAdmin(req); const i = find(params(req).key); const { enabled } = body(req)
    if (typeof enabled !== 'boolean') throw bad('Informe se a integração fica ativa')
    setEnabled(i.key, enabled)
    await i.connect()
    audit({ ...c, tenantId: null }, enabled ? 'integration.enabled' : 'integration.disabled', i.name, {}, req.ip)
    return { ok: true }
  })
  app.delete('/api/admin/integrations/:key', async (req) => {
    const c = superAdmin(req); const i = find(params(req).key)
    forget(i.key)
    await i.connect()
    audit({ ...c, tenantId: null }, 'integration.removed', i.name, {}, req.ip)
    return { ok: true }
  })
}
