import { all, get, insert, json, now, run, update, type Row } from '../db.ts'
import { features } from '../lib/auth.ts'
import { bad } from '../lib/http.ts'
import { addEvent, addPart, assign, BOT, getConversation, setAi, setPriority, setSla, setState, setTag, setTicket, setTriggerHandler, SYSTEM, touch, type Trigger } from './conversations.ts'
import { publish } from '../lib/realtime.ts'
import { answer, fold } from './knowledge.ts'
import { generative, replyInConversation } from './llm.ts'

export const STEP_TYPES = ['message', 'note', 'ai_answer', 'assign_team', 'assign_user', 'tag', 'priority', 'sla', 'ticket', 'snooze', 'close', 'wait', 'branch'] as const
export const TRIGGERS: Trigger[] = ['first_message', 'contact_message', 'agent_reply', 'state_changed', 'assigned', 'note_added', 'rated']
const FIELDS = ['channel', 'contact_type', 'message', 'office_hours', 'company_plan', 'rating', 'state']

/** Confere a árvore de etapas antes de salvar. `strict` exige tudo preenchido, para poder ativar. */
export function checkSteps(steps: any, strict: boolean, depth = 0): void {
  if (!Array.isArray(steps) || steps.length > 50 || depth > 5) throw bad('Fluxo inválido')
  for (const s of steps) {
    if (!STEP_TYPES.includes(s?.type)) throw bad('Etapa desconhecida')
    if (s.type === 'branch') {
      if (strict && !FIELDS.includes(s.field)) throw bad('Escolha a condição da ramificação')
      checkSteps(s.then ?? [], strict, depth + 1); checkSteps(s.else ?? [], strict, depth + 1)
    }
    if (!strict) continue
    if ((s.type === 'message' || s.type === 'note') && !s.body?.trim()) throw bad('Há uma etapa de mensagem vazia')
    const ref = { assign_team: 'team_id', assign_user: 'user_id', tag: 'tag_id', sla: 'sla_id' }[s.type as string]
    if (ref && !s[ref]) throw bad('Há uma etapa sem destino escolhido')
    if ((s.type === 'wait' || s.type === 'snooze') && !(s.minutes > 0)) throw bad('Informe um tempo maior que zero')
  }
}

export function isOpenNow(settings: Row, at = new Date()): boolean {
  const h = settings.office_hours
  if (!h?.enabled) return true
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: settings.timezone ?? 'America/Sao_Paulo', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at).map((x) => [x.type, x.value]))
  const day = h.days?.[String(p.weekday).toLowerCase()]
  const t = `${p.hour}:${p.minute}`
  return !!day && t >= day.from && t < day.to
}

function matches(s: Row, conv: Row, data: Row, settings: Row): boolean {
  const contact = get('SELECT c.type, co.plan FROM contacts c LEFT JOIN companies co ON co.id=c.company_id WHERE c.id=?', conv.contact_id)
  const actual = { channel: conv.channel, contact_type: contact?.type, message: data.body ?? '', office_hours: isOpenNow(settings) ? 'open' : 'closed', company_plan: contact?.plan ?? '', rating: String(data.rating ?? conv.rating ?? ''), state: conv.state }[s.field as string] ?? ''
  const a = fold(String(actual)); const wanted = fold(String(s.value ?? '')).split(',').map((x) => x.trim()).filter(Boolean)
  return s.field === 'message' ? wanted.some((w) => a.includes(w)) : wanted.includes(a)
}

function execute(wf: Row, convId: number, steps: Row[], data: Row): boolean {
  let usedAi = false
  const tenantId = wf.tenant_id
  const settings = json(get('SELECT settings FROM tenants WHERE id=?', tenantId)?.settings, {} as Row)
  const queue = [...steps]
  while (queue.length) {
    const s = queue.shift()!
    const conv = getConversation(tenantId, convId)
    switch (s.type) {
      case 'message': addPart(tenantId, convId, { type: 'comment', actor: BOT, body: render(s.body, conv) }); break
      case 'note': addPart(tenantId, convId, { type: 'note', actor: BOT, body: render(s.body, conv) }); break
      case 'ai_answer': usedAi = true; aiReply(conv, data.body ?? ''); break
      case 'assign_team': assign(tenantId, convId, { teamId: Number(s.team_id) }, SYSTEM); break
      case 'assign_user': assign(tenantId, convId, { userId: Number(s.user_id) }, SYSTEM); break
      case 'tag': setTag(tenantId, convId, Number(s.tag_id), true, SYSTEM); break
      case 'priority': setPriority(tenantId, convId, true, SYSTEM); break
      case 'sla': setSla(tenantId, convId, Number(s.sla_id), SYSTEM); break
      case 'ticket': setTicket(tenantId, convId, { typeId: s.type_id ? Number(s.type_id) : null }, SYSTEM); break
      case 'snooze': setState(tenantId, convId, 'snoozed', SYSTEM, new Date(Date.now() + s.minutes * 60_000).toISOString()); break
      case 'close': setState(tenantId, convId, 'closed', SYSTEM); break
      case 'branch': queue.unshift(...(matches(s, conv, data, settings) ? s.then ?? [] : s.else ?? [])); break
      case 'wait':
        insert('workflow_runs', { tenant_id: tenantId, workflow_id: wf.id, conversation_id: convId, status: 'waiting', pending: { steps: queue, data }, resume_at: new Date(Date.now() + s.minutes * 60_000).toISOString(), created_at: now() })
        return usedAi
    }
  }
  return usedAi
}

export function render(text: string, conv: Row): string {
  const c = get('SELECT c.name, co.name company FROM contacts c LEFT JOIN companies co ON co.id=c.company_id WHERE c.id=?', conv.contact_id)
  return text.replaceAll('{{nome}}', c?.name?.split(' ')[0] ?? 'tudo bem').replaceAll('{{empresa}}', c?.company ?? 'sua empresa').replaceAll('{{numero}}', String(conv.number))
}

function handle(trigger: Trigger, conv: Row, data: Row) {
  const tenant = get('SELECT * FROM tenants WHERE id=?', conv.tenant_id)!
  const f = features(tenant); let usedAi = false
  if (f.workflows) {
    const contact = get('SELECT type FROM contacts WHERE id=?', conv.contact_id)
    for (const wf of all("SELECT * FROM workflows WHERE tenant_id=? AND trigger=? AND status='live' ORDER BY position,id", conv.tenant_id, trigger)) {
      const channels = json<string[]>(wf.channels, [])
      if (channels.length && !channels.includes(conv.channel)) continue
      if (wf.audience !== 'all' && wf.audience !== contact?.type) continue
      run('UPDATE workflows SET runs=runs+1 WHERE id=?', wf.id)
      try {
        addEvent(conv, SYSTEM, 'workflow', { name: wf.name })
        usedAi = execute(wf, conv.id, json(wf.steps, []), data) || usedAi
        insert('workflow_runs', { tenant_id: conv.tenant_id, workflow_id: wf.id, conversation_id: conv.id, status: 'done', created_at: now() })
      } catch (e) {
        console.error('workflow', wf.id, (e as Error).message)
        insert('workflow_runs', { tenant_id: conv.tenant_id, workflow_id: wf.id, conversation_id: conv.id, status: 'failed', pending: { error: (e as Error).message }, created_at: now() })
      }
    }
  }
  if (usedAi || !f.ai_agent) return
  const fresh = getConversation(conv.tenant_id, conv.id)
  const ai = json(tenant.settings, {} as Row).ai ?? {}
  const canStart = trigger === 'first_message' && ai.enabled && (ai.channels ?? ['chat']).includes(conv.channel) && !fresh.assignee_id && fresh.state === 'open'
  if (canStart || (trigger === 'contact_message' && fresh.ai_status === 'active')) aiReply(fresh, data.body ?? '')
}
setTriggerHandler(handle)

const WANTS_HUMAN = /\b(humano|atendente|pessoa|alguem|suporte humano|falar com)\b/
const THANKS = /^(obrigad[oa]|valeu|resolvido|resolveu|deu certo|era isso|perfeito)\b/

// Conversa → número do pedido em andamento. Mensagem nova substitui a resposta que ainda não saiu.
const inflight = new Map<number, number>(); let jobs = 0
const MAX_AI_TURNS = 15

/** Agente IA. Com o modelo conectado, a resposta chega logo depois; sem ele, usa a busca por palavras na hora. */
export function aiReply(conv: Row, question: string) {
  const tenant = get('SELECT * FROM tenants WHERE id=?', conv.tenant_id)!
  if (!features(tenant).ai_agent) return
  if (!generative(tenant)) return lexicalReply(conv, question)
  if (get("SELECT count(*) n FROM parts WHERE conversation_id=? AND author_type='bot' AND json_extract(data,'$.ai')=1", conv.id)!.n >= MAX_AI_TURNS) return escalate(conv, 'Vou chamar alguém da equipe para seguir com você.')
  setAi(conv.tenant_id, conv.id, 'active')
  const job = ++jobs; inflight.set(conv.id, job)
  void modelReply(tenant, conv, question, job).catch((e) => console.error('agente ia', conv.id, (e as Error).message))
}
async function modelReply(tenant: Row, conv: Row, question: string, job: number) {
  const typing = () => publish(`c:${conv.contact_id}`, { type: 'typing', id: conv.id, name: 'Agente IA' })
  typing(); const beat = setInterval(typing, 3000)
  let r: Awaited<ReturnType<typeof replyInConversation>> | null = null
  try { r = await replyInConversation(tenant, conv.id, question) } catch (e) { console.error('modelo', (e as Error).message) } finally { clearInterval(beat) }
  if (inflight.get(conv.id) !== job) return
  inflight.delete(conv.id)
  // Enquanto o modelo pensava, alguém pode ter assumido, fechado ou apagado a conversa.
  const cur = get('SELECT * FROM conversations WHERE id=?', conv.id)
  if (!cur || cur.ai_status !== 'active' || cur.state !== 'open') return
  if (!r?.text) return lexicalReply(cur, question)
  if (r.outcome === 'handoff') return escalate(cur, r.text)
  addPart(cur.tenant_id, cur.id, { type: 'comment', actor: BOT, body: r.text, data: { ai: true, generative: true, outcome: r.outcome, sources: r.sources } })
  if (r.outcome === 'resolved') resolveByAi(cur.tenant_id, cur.id)
}

function lexicalReply(conv: Row, question: string) {
  const q = fold(question).trim()
  if (WANTS_HUMAN.test(q)) return escalate(conv, 'Claro! Vou chamar alguém da equipe para continuar com você.')
  if (conv.ai_status === 'active' && THANKS.test(q)) {
    addPart(conv.tenant_id, conv.id, { type: 'comment', actor: BOT, body: 'Que bom que ajudou! Se precisar de mais alguma coisa, é só escrever aqui.' })
    return resolveByAi(conv.tenant_id, conv.id)
  }
  const a = answer(conv.tenant_id, question)
  if (!a) return escalate(conv, 'Não encontrei uma resposta segura para isso. Vou transferir para a equipe.')
  setAi(conv.tenant_id, conv.id, 'active')
  addPart(conv.tenant_id, conv.id, { type: 'comment', actor: BOT, body: a.text, data: { ai: true, sources: a.sources } })
}
export function resolveByAi(tenantId: number, id: number) { setAi(tenantId, id, 'resolved'); setState(tenantId, id, 'closed', BOT) }
export function escalate(conv: Row, message: string) {
  const settings = json(get('SELECT settings FROM tenants WHERE id=?', conv.tenant_id)?.settings, {} as Row)
  const closedNote = isOpenNow(settings) ? '' : ' Estamos fora do horário de atendimento, mas respondemos assim que voltarmos.'
  addPart(conv.tenant_id, conv.id, { type: 'comment', actor: BOT, body: message + closedNote })
  setAi(conv.tenant_id, conv.id, 'escalated')
  const cur = getConversation(conv.tenant_id, conv.id)
  if (!cur.waiting_since) { // Voltou a esperar por uma pessoa: o prazo recomeça.
    update('conversations', { id: conv.id }, { waiting_since: now() })
    if (cur.sla_id && features(get('SELECT * FROM tenants WHERE id=?', conv.tenant_id)!).sla) setSla(conv.tenant_id, conv.id, cur.sla_id, SYSTEM)
  }
  const team = settings.ai?.handoff_team_id
  if (team && !conv.team_id && get('SELECT 1 FROM teams WHERE id=? AND tenant_id=?', team, conv.tenant_id)) assign(conv.tenant_id, conv.id, { teamId: team }, SYSTEM)
}

/** Tarefas periódicas: acordar adiadas, retomar esperas e marcar SLA estourado. */
export function tick(at = now()) {
  // Rede de segurança: se o servidor reiniciou no meio de uma resposta, a equipe assume.
  const stuck = new Date(Date.parse(at) - 3 * 60_000).toISOString()
  for (const c of all("SELECT * FROM conversations WHERE ai_status='active' AND state='open' AND waiting_since<=?", stuck)) if (!inflight.has(c.id)) escalate(c, 'Desculpe a demora. Vou chamar alguém da equipe para continuar com você.')
  for (const c of all("SELECT * FROM conversations WHERE state='snoozed' AND snoozed_until<=?", at)) setState(c.tenant_id, c.id, 'open', SYSTEM)
  for (const c of all("SELECT * FROM conversations WHERE state<>'closed' AND sla_breached=0 AND sla_due_at<=?", at)) {
    update('conversations', { id: c.id }, { sla_breached: 1 }); addEvent(c, SYSTEM, 'sla_breached'); touch(c)
  }
  for (const r of all("SELECT r.*, w.name FROM workflow_runs r JOIN workflows w ON w.id=r.workflow_id WHERE r.status='waiting' AND r.resume_at<=?", at)) {
    run("UPDATE workflow_runs SET status='done' WHERE id=?", r.id)
    const p = json(r.pending, { steps: [], data: {} })
    try { execute({ id: r.workflow_id, tenant_id: r.tenant_id, name: r.name }, r.conversation_id, p.steps, p.data) } catch (e) {
      console.error('workflow', r.workflow_id, (e as Error).message); run("UPDATE workflow_runs SET status='failed' WHERE id=?", r.id)
    }
  }
}
