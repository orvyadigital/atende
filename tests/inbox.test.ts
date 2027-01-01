// Ações em mensagens, prioridade em níveis e caixas por canal.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { client, login, tenant } from './helpers.ts'
const { all, get, run } = await import('../server/db.ts')

const admin = await login('beatriz@orvalho.example'), other = await login('juliana@vitta.example'); const t = tenant('orvalho-cafe'); const who = get("SELECT u.email FROM users u JOIN memberships m ON m.user_id=u.id WHERE m.tenant_id=? AND m.role='agent'", t.id)!; const agent = await login(who.email)
const open = async (body = 'Oi', as = admin) => { const c = get('SELECT id FROM contacts WHERE tenant_id=?', t.id)!.id; return (await as.post('/api/conversations', { contact_id: c, channel: 'chat', body })).body.id as number }
const talk = async (id: number) => (await admin.get(`/api/conversations/${id}`)).body; const first = async (id: number) => (await talk(id)).parts.find((p: any) => p.type !== 'event')

test('fixa e desafixa', async () => { const id = await open(); const p = await first(id); const u = `/api/conversations/${id}/parts/${p.id}`; await admin.post(`${u}/pin`, { on: true }); assert.ok((await first(id)).pinned_at); await admin.post(`${u}/pin`, { on: false }); assert.equal((await first(id)).pinned_at, null) })
test('tag na mensagem também entra na conversa', async () => {
  const id = await open(); const p = await first(id); const tag = get('SELECT id FROM tags WHERE tenant_id=?', t.id)!.id; const u = `/api/conversations/${id}/parts/${p.id}/tags`
  await admin.post(u, { tag_id: tag, on: true }); assert.equal((await first(id)).tags[0].id, tag); assert.ok((await talk(id)).tags.some((x: any) => x.id === tag)); await admin.post(u, { tag_id: tag, on: false }); assert.equal((await first(id)).tags, undefined); assert.equal((await admin.post(u, { tag_id: get('SELECT id FROM tags WHERE tenant_id<>?', t.id)!.id })).status, 404)
})
test('excluir apaga texto e arquivo, e some do chat do cliente', async () => {
  const id = await open(); const up = (await admin.post('/api/uploads', { name: 'a.txt', type: 'text/plain', data: 'YQ==' })).body; const part = (await admin.post(`/api/conversations/${id}/parts`, { type: 'comment', body: 'segredo', attachments: [up] })).body.id; const file = `${process.env.UPLOAD_DIR}/${up.url.replace('/uploads/', '')}`; assert.ok(existsSync(file))
  assert.equal((await agent.del(`/api/conversations/${id}/parts/${part}`)).status, 403); assert.equal((await admin.del(`/api/conversations/${id}/parts/${part}`)).status, 200); assert.ok(!existsSync(file)); const p = (await talk(id)).parts.find((x: any) => x.id === part); assert.equal(p.body, ''); assert.equal(p.data.deleted, true); assert.ok((await talk(id)).parts.some((x: any) => x.event === 'part_deleted'))
  assert.equal((await admin.del(`/api/conversations/${id}/parts/${part}`)).status, 404); assert.ok(!all("SELECT body FROM parts WHERE body LIKE '%segredo%'").length)
  const own = (await agent.post(`/api/conversations/${id}/parts`, { type: 'note', body: 'minha' })).body.id; assert.equal((await agent.del(`/api/conversations/${id}/parts/${own}`)).status, 200)
})
test('excluir mensagem na fila cancela o envio', async () => {
  const id = await open(); const p = await first(id); const n = Number(run("INSERT INTO whatsapp_numbers (tenant_id,mode,name,state,created_at) VALUES (?,'qr','x','attention','2026')", t.id).lastInsertRowid); run("INSERT INTO whatsapp_messages (tenant_id,number_id,part_id,conversation_id,direction,status,created_at) VALUES (?,?,?,?,'out','queued','2026')", t.id, n, p.id, id)
  await admin.del(`/api/conversations/${id}/parts/${p.id}`); assert.equal(get('SELECT count(*) n FROM whatsapp_messages WHERE part_id=?', p.id)!.n, 0)
})
test('outra conta e quem não entrou não mexem em mensagens', async () => {
  const id = await open(); const p = await first(id); const u = `/api/conversations/${id}/parts/${p.id}`; for (const [c, code] of [[other, 404], [client(), 401]] as const) for (const r of [c.post(`${u}/pin`), c.post(`${u}/tags`, { tag_id: 1 }), c.del(u)]) assert.equal((await r).status, code); const event = (await talk(id)).parts.find((x: any) => x.type === 'event'); if (event) assert.equal((await admin.del(`/api/conversations/${id}/parts/${event.id}`)).status, 404)
})
test('prioridade em níveis, e o atalho antigo continua valendo como alta', async () => {
  const id = await open(); const act = (b: any) => admin.post(`/api/conversations/${id}/actions`, { action: 'priority', ...b }); for (const level of [4, 2, 0]) { await act({ level }); assert.equal((await talk(id)).priority, level) } await act({ on: true }); assert.equal((await talk(id)).priority, 3); await act({ on: false }); assert.equal((await talk(id)).priority, 0); for (const level of [5, -1, 1.5, 'x']) assert.equal((await act({ level })).status, 400)
  const view = (await admin.get('/api/bootstrap')).body.views.find((v: any) => v.filters.priority).id; const has = async () => (await admin.get(`/api/conversations?view=view:${view}&state=any`)).body.items.some((c: any) => c.id === id); await act({ level: 2 }); assert.equal(await has(), false); await act({ level: 4 }); assert.equal(await has(), true)
})
test('caixa por canal mostra só o canal, com contagem', async () => {
  const r = (await admin.get('/api/conversations?view=channel:whatsapp')).body.items; assert.ok(r.length && r.every((c: any) => c.channel === 'whatsapp')); const n = (await admin.get('/api/inbox/counts')).body['channel:whatsapp']; assert.equal(n, get("SELECT count(*) n FROM conversations WHERE tenant_id=? AND channel='whatsapp' AND state='open' AND spam=0 AND merged_into IS NULL", t.id)!.n); assert.equal((await admin.get('/api/conversations?view=channel:fax')).status, 400)
})
