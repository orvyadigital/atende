import { all, type Row } from '../db.ts'

const STOP = new Set('a o e é as os um uma de do da dos das em no na nos nas por para pra com sem que qual quais como quando onde eu meu minha meus minhas voce voces seu sua se ao aos ou mas mais ja nao sim ser estar esta estou ter tem tenho posso pode quero queria gostaria preciso fazer faco isso esse essa este ola oi bom boa dia tarde noite favor obrigado obrigada the to is me'.split(' '))
export const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
// Radical simples: "pauso", "pausar" e "pausando" viram "paus"; "cancelar" e "cancelamento" viram "cance".
const SUFFIX = /(amentos?|imentos?|acoes|acao|aram|avam|ando|endo|indo|ados?|adas?|idos?|idas?|aria|eria|ou|ar|er|ir|as|os|es|am|em|a|o|e|s)$/
const stem = (w: string) => { const r = w.replace(SUFFIX, ''); return (r.length >= 3 ? r : w).slice(0, 5) }
const terms = (s: string) => fold(s).split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w)).map(stem)
const plain = (md: string) => md.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^> ?/gm, '').replace(/[*_`]/g, '')

export type Hit = { article: Row; score: number; coverage: number; excerpt: string }

/** Busca lexical (TF-IDF simples). `coverage` diz quanto da pergunta o artigo cobre, de 0 a 1. */
export function search(tenantId: number, q: string, opts: { internal?: boolean; ai?: boolean; limit?: number } = {}): Hit[] {
  const wanted = [...new Set(terms(q))]
  if (!wanted.length) return []
  const docs = all(`SELECT * FROM articles WHERE tenant_id=? AND status='published' ${opts.internal ? '' : "AND audience='public'"} ${opts.ai ? 'AND ai_enabled=1' : ''}`, tenantId)
    .map((a) => ({ a, title: terms(`${a.title} ${a.description ?? ''}`), body: terms(plain(a.body)) }))
  const idf = new Map(wanted.map((t) => [t, Math.log(1 + docs.length / (1 + docs.filter((d) => d.title.includes(t) || d.body.includes(t)).length))]))
  const total = [...idf.values()].reduce((x, y) => x + y, 0)
  return docs.map(({ a, title, body }) => {
    let score = 0, covered = 0
    for (const t of wanted) {
      const w = idf.get(t)!; const inTitle = title.includes(t); const tf = body.filter((x) => x === t).length
      if (inTitle || tf) covered += w
      score += w * ((inTitle ? 3 : 0) + Math.min(tf, 4) * 0.5)
    }
    return { article: a, score, coverage: total ? covered / total : 0, excerpt: excerpt(a.body, wanted) }
  }).filter((h) => h.score > 0).sort((x, y) => y.score - x.score).slice(0, opts.limit ?? 5)
}

function excerpt(body: string, wanted: string[]): string {
  const blocks = body.split(/\n{2,}/).map((b) => b.trim()).filter((b) => b && !b.startsWith('#'))
  if (!blocks.length) return ''
  const rank = blocks.map((b, i) => ({ i, n: wanted.filter((t) => terms(b).includes(t)).length })).sort((x, y) => y.n - x.n || x.i - y.i)
  const best = rank[0].i
  let out = plain(blocks[best])
  if (out.length < 220 && blocks[best + 1]) out += '\n\n' + plain(blocks[best + 1])
  return out.length > 600 ? out.slice(0, 600).replace(/\s\S*$/, '') + '…' : out
}

/** Só responde quando o artigo cobre boa parte da pergunta. Caso contrário devolve null e a conversa é transferida. */
export function answer(tenantId: number, q: string, internal = false) {
  const hits = search(tenantId, q, { internal, ai: true, limit: 3 })
  const top = hits[0]
  if (!top || top.coverage < 0.5 || !top.excerpt) return null
  return { text: top.excerpt, sources: hits.filter((h) => h.coverage >= 0.5).map((h) => ({ id: h.article.id, title: h.article.title, audience: h.article.audience })) }
}
