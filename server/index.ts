import { buildApp } from './app.ts'
import { get, migrate } from './db.ts'
import { closeAll } from './lib/realtime.ts'
import { tick } from './services/automation.ts'
import { mailTick } from './services/email.ts'
import { whatsappTick } from './services/whatsapp.ts'
import { seed } from './seed.ts'
import { CATALOG, connectAll, recheckAll } from './services/integrations/index.ts'

migrate()
if (process.env.SEED !== '0' && !get('SELECT 1 FROM users')) { seed(); console.log('Banco vazio: dados de demonstração criados.') }

const app = await buildApp()
const port = Number(process.env.PORT ?? 3000)
await app.listen({ port, host: process.env.HOST ?? '127.0.0.1' })
const timer = setInterval(() => { try { tick() } catch (e) { console.error('agendador', e) } }, 10_000)
console.log(`Atende em http://localhost:${port}  |  Console Admin: /admin  |  Demo do widget: /demo`)

await connectAll()
for (const i of CATALOG) { const s = i.status(); console.log(`${i.name}: ${{ connected: 'conectada', attention: `requer atenção. ${s.message}`, paused: `pausada. ${s.message}`, disconnected: 'não conectada. Configure em /admin/integrations' }[s.state]}`) }
// Volta sozinha depois de uma queda do serviço, sem reiniciar o servidor.
const integrationTimer = setInterval(() => { recheckAll().catch((e) => console.error('integrações', e)) }, 60_000)
// Fila de envio, situação das entregas e e-mails recebidos.
const mailTimer = setInterval(() => { mailTick().catch((e) => console.error('e-mail', e)) }, 20_000)
// O mesmo para o WhatsApp: fila, avisos guardados e o que chegou durante uma queda.
const whatsappTimer = setInterval(() => { whatsappTick().catch((e) => console.error('whatsapp', e)) }, 20_000)

const stop = async () => { clearInterval(timer); clearInterval(integrationTimer); clearInterval(mailTimer); clearInterval(whatsappTimer); closeAll(); await app.close(); process.exit(0) }
process.on('SIGINT', stop); process.on('SIGTERM', stop)
