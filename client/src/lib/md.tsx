import type { ReactNode } from 'react'

const safeUrl = (u: string) => /^(https?:\/\/|mailto:|\/(?!\/))/i.test(u) ? u : undefined

/** Markdown reduzido que gera elementos React, sem HTML bruto: texto de cliente nunca vira marcação. */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []; const re = /!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|_([^_\s][^_]*)_|`([^`]+)`|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?])/g
  let last = 0, m: RegExpExecArray | null, k = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    if (m[2]) out.push(safeUrl(m[2]) ? <img key={k++} src={m[2]} alt={m[1]} /> : m[0])
    else if (m[4]) out.push(safeUrl(m[4]) ? <a key={k++} href={m[4]} target="_blank" rel="noopener noreferrer">{m[3]}</a> : m[3])
    else if (m[5]) out.push(<strong key={k++}>{m[5]}</strong>)
    else if (m[6]) out.push(<em key={k++}>{m[6]}</em>)
    else if (m[7]) out.push(<code key={k++}>{m[7]}</code>)
    else if (m[8]) out.push(<a key={k++} href={m[8]} target="_blank" rel="noopener noreferrer">{m[8]}</a>)
    last = re.lastIndex
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}
const lines = (t: string) => t.split('\n').flatMap((l, i) => i ? [<br key={`b${i}`} />, ...inline(l).map((n, j) => typeof n === 'string' ? n : <span key={`${i}-${j}`}>{n}</span>)] : inline(l))

export function Markdown({ text }: { text: string }) {
  return <div className="md">{text.split(/\n{2,}/).map((b, i) => {
    const t = b.trim(); const rows = t.split('\n')
    if (!t) return null
    if (/^#{1,3} /.test(t)) { const H = t.startsWith('### ') ? 'h3' : 'h2'; return <H key={i}>{inline(t.replace(/^#+ /, ''))}</H> }
    if (rows.every((r) => /^[-*] /.test(r))) return <ul key={i}>{rows.map((r, j) => <li key={j}>{inline(r.slice(2))}</li>)}</ul>
    if (rows.every((r) => /^\d+[.)] /.test(r))) return <ol key={i}>{rows.map((r, j) => <li key={j}>{inline(r.replace(/^\d+[.)] /, ''))}</li>)}</ol>
    return <p key={i}>{lines(t)}</p>
  })}</div>
}
