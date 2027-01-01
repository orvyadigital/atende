import type { FastifyInstance } from 'fastify'
import { all, get, json, type Row } from '../db.ts'
import { agent } from '../lib/auth.ts'
import { bad, body, query, rateLimit, str } from '../lib/http.ts'
import { answer, fold } from '../services/knowledge.ts'
import { generative, operator } from '../services/llm.ts'

const median = (v: number[]) => { if (!v.length) return null; const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
const minutes = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 60_000

function metrics(t: number, from: string, to: string) {
  const n = (sql: string) => get(sql, t, from, to)!.n as number
  const conv = all('SELECT * FROM conversations WHERE tenant_id=? AND created_at>=? AND created_at<? AND spam=0 AND NOT (state=\'closed\' AND closed_at IS NULL)', t, from, to)
  const rated = conv.filter((c) => c.rating); const ai = conv.filter((c) => c.ai_status !== 'none'); const slas = conv.filter((c) => c.sla_id)
  return {
    new: conv.length, replied: conv.filter((c) => c.first_reply_at).length,
    replies: n("SELECT count(*) n FROM parts WHERE tenant_id=? AND created_at>=? AND created_at<? AND type='comment' AND author_type='user'"),
    closed: n("SELECT count(*) n FROM conversations WHERE tenant_id=? AND closed_at>=? AND closed_at<?"),
    reopened: conv.reduce((s, c) => s + c.reopened_count, 0),
    first_reply: median(conv.filter((c) => c.first_reply_at).map((c) => minutes(c.created_at, c.first_reply_at))),
    close_time: median(conv.filter((c) => c.closed_at).map((c) => minutes(c.created_at, c.closed_at))),
    csat: rated.length ? Math.round(rated.filter((c) => c.rating >= 4).length / rated.length * 100) : null, rated: rated.length,
    ai_involved: ai.length, ai_resolved: ai.filter((c) => c.ai_status === 'resolved').length, ai_rate: ai.length ? Math.round(ai.filter((c) => c.ai_status === 'resolved').length / ai.length * 100) : null,
    sla_total: slas.length, sla_hit: slas.length ? Math.round(slas.filter((c) => !c.sla_breached).length / slas.length * 100) : null,
  }
}

export default async function (app: FastifyInstance) {
  app.get('/api/reports', async (req) => {
    const c = agent(req); const t = c.tenantId; const days = Math.min(365, Math.max(1, Number(query(req).days) || 28))
    const tz = json(c.tenant.settings, {} as Row).timezone ?? 'America/Sao_Paulo'
    const to = new Date(); const from = new Date(+to - days * 864e5); const prev = new Date(+from - days * 864e5)
    const [F, T, P] = [from, to, prev].map((d) => d.toISOString())
    const dayOf = new Intl.DateTimeFormat('en-CA', { timeZone: tz }); const hourOf = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: '2-digit', weekday: 'short', hourCycle: 'h23' })
    const series = Array.from({ length: days }, (_, i) => dayOf.format(+from + (i + 1) * 864e5)).map((day) => ({ day, new: 0, closed: 0, reopened: 0, replies: 0 }))
    const at = new Map(series.map((s) => [s.day, s])); const heat = Array.from({ length: 7 }, () => Array(24).fill(0)); const wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    for (const r of all('SELECT created_at,closed_at FROM conversations WHERE tenant_id=? AND spam=0 AND NOT (state=\'closed\' AND closed_at IS NULL) AND (created_at>=? OR closed_at>=?)', t, F, F)) {
      const d = at.get(dayOf.format(new Date(r.created_at))); if (d) { d.new++; const p = Object.fromEntries(hourOf.formatToParts(new Date(r.created_at)).map((x) => [x.type, x.value])); heat[wd.indexOf(p.weekday)][Number(p.hour)]++ }
      const k = r.closed_at && at.get(dayOf.format(new Date(r.closed_at))); if (k) k.closed++
    }
    for (const r of all("SELECT created_at,type,event,data FROM parts WHERE tenant_id=? AND created_at>=? AND ((type='comment' AND author_type='user') OR event='state')", t, F)) {
      const d = at.get(dayOf.format(new Date(r.created_at))); if (!d) continue
      if (r.type === 'comment') d.replies++; else { const e = json(r.data, {} as Row); if (e.from === 'closed' && e.to === 'open') d.reopened++ }
    }
    const group = (sql: string) => all(sql, t, F)
    return {
      days, timezone: tz, now: metrics(t, F, T), before: metrics(t, P, F),
      current: { open: get("SELECT count(*) n FROM conversations WHERE tenant_id=? AND state='open' AND spam=0", t)!.n, snoozed: get("SELECT count(*) n FROM conversations WHERE tenant_id=? AND state='snoozed'", t)!.n, unassigned: get("SELECT count(*) n FROM conversations WHERE tenant_id=? AND state='open' AND spam=0 AND assignee_id IS NULL", t)!.n, waiting: get("SELECT count(*) n FROM conversations WHERE tenant_id=? AND state='open' AND waiting_since IS NOT NULL", t)!.n },
      series, heat,
      channels: group('SELECT channel key,count(*) n FROM conversations WHERE tenant_id=? AND created_at>=? AND spam=0 AND NOT (state=\'closed\' AND closed_at IS NULL) GROUP BY channel ORDER BY n DESC'),
      tags: group('SELECT g.name key,count(*) n FROM conversations c JOIN conversation_tags x ON x.conversation_id=c.id JOIN tags g ON g.id=x.tag_id WHERE c.tenant_id=? AND c.created_at>=? GROUP BY g.id ORDER BY n DESC LIMIT 8'),
      ratings: group('SELECT rating key,count(*) n FROM conversations WHERE tenant_id=? AND created_at>=? AND rating IS NOT NULL GROUP BY rating ORDER BY rating DESC'),
      articles: all("SELECT id,title key,views n,helpful,unhelpful FROM articles WHERE tenant_id=? AND status='published' ORDER BY views DESC LIMIT 8", t),
      members: all(`SELECT u.id,u.name,m.away,(SELECT count(*) FROM conversations WHERE tenant_id=m.tenant_id AND assignee_id=u.id AND state='open') open,
        (SELECT count(*) FROM conversations WHERE tenant_id=m.tenant_id AND assignee_id=u.id AND closed_at>=?1) closed,
        (SELECT count(*) FROM parts WHERE tenant_id=m.tenant_id AND author_type='user' AND author_id=u.id AND type='comment' AND created_at>=?1) replies,
        (SELECT round(avg(rating),1) FROM conversations WHERE tenant_id=m.tenant_id AND assignee_id=u.id AND created_at>=?1) rating
        FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.tenant_id=?2 ORDER BY replies DESC`, F, t),
      teams: all(`SELECT t.id,t.name,t.emoji,(SELECT count(*) FROM conversations WHERE team_id=t.id AND state='open') open,(SELECT count(*) FROM conversations WHERE team_id=t.id AND state='open' AND assignee_id IS NULL) unassigned,(SELECT count(*) FROM conversations WHERE team_id=t.id AND closed_at>=?) closed FROM teams t WHERE t.tenant_id=? ORDER BY open DESC`, F, t),
    }
  })

  /** Operador: responde perguntas sobre a operação a partir dos dados, e o resto pela base de conhecimento. */
  app.post('/api/operator', async (req) => {
    const c = agent(req); const t = c.tenantId; const raw = str(body(req).question, 'pergunta', 500); const q = fold(raw)
    if (!q) throw bad('Escreva uma pergunta')
    const count = (w: string, ...a: any[]) => get(`SELECT count(*) n FROM conversations c WHERE tenant_id=? AND spam=0 ${w}`, t, ...a)!.n as number
    const m = metrics(t, new Date(Date.now() - 7 * 864e5).toISOString(), new Date().toISOString())
    if (generative(c.tenant)) {
      rateLimit(`operator:${c.userId}`, 20, 60_000)
      const since = (d: number) => new Date(Date.now() - d * 864e5).toISOString(); const end = new Date().toISOString()
      const named = (rows: Row[]) => rows.map((r) => ({ nome: r.name, ...r, name: undefined, id: undefined }))
      const snapshot = {
        agora: end, unidades: 'first_reply e close_time são medianas em minutos; csat, ai_rate e sla_hit são porcentagens',
        situacao_atual: { abertas: count("AND state='open'"), adiadas: count("AND state='snoozed'"), sem_responsavel: count("AND state='open' AND assignee_id IS NULL"), esperando_resposta: count("AND state='open' AND waiting_since IS NOT NULL"), sla_estourado: count("AND state<>'closed' AND sla_breached=1") },
        ultimos_7_dias: m, sete_dias_anteriores: metrics(t, since(14), since(7)), ultimos_28_dias: metrics(t, since(28), end),
        pessoas: named(all("SELECT u.name,m.away ausente,(SELECT count(*) FROM conversations WHERE tenant_id=m.tenant_id AND assignee_id=u.id AND state='open') abertas,(SELECT count(*) FROM parts WHERE tenant_id=m.tenant_id AND author_type='user' AND author_id=u.id AND type='comment' AND created_at>=?) respostas_7_dias FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.tenant_id=?", since(7), t)),
        equipes: named(all("SELECT t.name,(SELECT count(*) FROM conversations WHERE team_id=t.id AND state='open') abertas FROM teams t WHERE tenant_id=?", t)),
        tags_28_dias: named(all('SELECT g.name,count(*) conversas FROM conversations c JOIN conversation_tags x ON x.conversation_id=c.id JOIN tags g ON g.id=x.tag_id WHERE c.tenant_id=? AND c.created_at>=? GROUP BY g.id ORDER BY conversas DESC LIMIT 15', t, since(28))),
      }
      try { return { ...(await operator(c.tenant, raw, snapshot)), generative: true } } catch (e) { req.log.error(e) }
    }
    const mins = (v: number | null) => v === null ? 'sem dados' : v < 60 ? `${Math.round(v)} min` : `${(v / 60).toFixed(1).replace('.', ',')} h`
    if (/(quem|membro|agente|equipe).*(mais|sobrecarregad|carga)|carga/.test(q)) {
      const rows = all("SELECT u.name,count(c.id) n FROM memberships m JOIN users u ON u.id=m.user_id LEFT JOIN conversations c ON c.assignee_id=u.id AND c.tenant_id=m.tenant_id AND c.state='open' WHERE m.tenant_id=? GROUP BY u.id ORDER BY n DESC LIMIT 5", t)
      return { text: `Conversas abertas por pessoa:\n\n${rows.map((r) => `- **${r.name}**: ${r.n}`).join('\n')}`, link: '/reports/team' }
    }
    if (/nao atribuid|sem dono|sem responsavel/.test(q)) return { text: `Há **${count("AND state='open' AND assignee_id IS NULL")}** conversas abertas sem responsável.`, link: '/inbox/unassigned' }
    if (/sla|atrasad|estourad/.test(q)) return { text: `**${count("AND state<>'closed' AND sla_breached=1")}** conversas em andamento estouraram o SLA. Nos últimos 7 dias, ${m.sla_hit ?? 0}% cumpriram o prazo.`, link: '/reports/overview' }
    if (/satisfacao|csat|avaliac/.test(q)) return { text: m.csat === null ? 'Ainda não há avaliações nos últimos 7 dias.' : `A satisfação dos últimos 7 dias é de **${m.csat}%**, com ${m.rated} avaliações.`, link: '/reports/overview' }
    if (/tempo.*(resposta|responder)|primeira resposta/.test(q)) return { text: `A mediana da primeira resposta nos últimos 7 dias é de **${mins(m.first_reply)}**.`, link: '/reports/conversations' }
    if (/(agente )?ia\b|resolucao|automati/.test(q)) return { text: `Nos últimos 7 dias, o Agente IA participou de **${m.ai_involved}** conversas e resolveu **${m.ai_resolved}** (${m.ai_rate ?? 0}%).`, link: '/reports/ai' }
    if (/quant|abert|resumo|como esta|volume|hoje|semana/.test(q)) return { text: `Situação agora: **${count("AND state='open'")}** abertas, **${count("AND state='snoozed'")}** adiadas e **${count("AND state='open' AND assignee_id IS NULL")}** sem responsável.\n\nNos últimos 7 dias: ${m.new} novas, ${m.closed} fechadas e primeira resposta em ${mins(m.first_reply)}.`, link: '/reports/overview' }
    const a = answer(t, raw, true)
    return a ? { text: a.text, sources: a.sources } : { text: 'Ainda não sei responder isso. Posso falar sobre volume, conversas sem responsável, SLA, satisfação, tempo de resposta, Agente IA, carga da equipe e o que está na base de conhecimento.' }
  })
}
