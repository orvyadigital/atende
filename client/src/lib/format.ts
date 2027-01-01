const rtf = [[60, 'min', 1], [1440, 'h', 60], [43200, 'd', 1440], [525600, 'mês', 43200]] as const
/** "agora", "5 min", "3 h", "2 d", "1 mês": formato curto das listas. */
export function ago(iso?: string | null): string {
  if (!iso) return '—'
  const m = Math.floor((Date.now() - Date.parse(iso)) / 60_000)
  if (m < 1) return 'agora'
  for (const [lim, u, div] of rtf) if (m < lim) { const n = Math.floor(m / div); return `${n} ${u === 'mês' && n > 1 ? 'meses' : u}` }
  return `${Math.floor(m / 525600)} a`
}
export const until = (iso: string) => { const m = Math.round((Date.parse(iso) - Date.now()) / 60_000); return m <= 0 ? 'agora' : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d` }
export const dateTime = (iso?: string | null) => iso ? new Date(iso).toLocaleString('pt-BR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...(new Date(iso).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }) : '—'
export const date = (iso?: string | null) => iso ? new Date(iso).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'
export const time = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
export const dayLabel = (iso: string) => { const d = new Date(iso); const diff = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 864e5); return diff === 0 ? 'Hoje' : diff === 1 ? 'Ontem' : d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }) }
export const num = (n: number) => n.toLocaleString('pt-BR')
export const money = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
export const duration = (m: number | null | undefined) => m === null || m === undefined ? '—' : m < 1 ? '<1 min' : m < 60 ? `${Math.round(m)} min` : m < 1440 ? `${(m / 60).toFixed(1).replace('.', ',')} h` : `${(m / 1440).toFixed(1).replace('.', ',')} d`
export const plural = (n: number, one: string, many: string) => `${num(n)} ${n === 1 ? one : many}`
export const CHANNEL: Record<string, string> = { chat: 'Chat', email: 'E-mail', whatsapp: 'WhatsApp', instagram: 'Instagram', phone: 'Telefone', api: 'API' }
export const STATE: Record<string, string> = { open: 'Aberta', snoozed: 'Adiada', closed: 'Fechada' }
export const TICKET: Record<string, string> = { submitted: 'Enviado', in_progress: 'Em andamento', waiting: 'Aguardando cliente', resolved: 'Resolvido' }
export const FEATURE: Record<string, string> = { workflows: 'Workflows', ai_agent: 'Agente IA', outbound: 'Saídas', workforce: 'Força de Trabalho', api: 'API e webhooks', sla: 'SLAs' }
