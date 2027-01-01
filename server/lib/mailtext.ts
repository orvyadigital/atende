// Leitura e escrita do conteúdo de e-mails. O que chega é de desconhecidos: nada aqui devolve HTML recebido, e tudo roda em tempo proporcional ao tamanho.

const MAX = 400_000
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', bull: '•', copy: '©', reg: '®', ccedil: 'ç', Ccedil: 'Ç', atilde: 'ã', Atilde: 'Ã', otilde: 'õ', Otilde: 'Õ', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', acirc: 'â', ecirc: 'ê', ocirc: 'ô', Acirc: 'Â', Ecirc: 'Ê', Ocirc: 'Ô', agrave: 'à', Agrave: 'À', uuml: 'ü', ordm: 'º', ordf: 'ª' }
const decode = (s: string) => s.replace(/&(#x?[0-9a-f]{1,6}|[a-z]{2,8});/gi, (all, e: string) => {
  if (e[0] !== '#') return ENTITY[e] ?? all
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))
  return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ''
})

/** Texto de um e-mail que só veio em HTML. */
export function htmlToText(source: string): string {
  const html = source.slice(0, MAX); const low = html.toLowerCase(); let out = '', i = 0; let link: { href: string; from: number } | null = null
  while (i < html.length) {
    const open = html.indexOf('<', i)
    if (open < 0) { out += decode(html.slice(i).replace(/\s+/g, ' ')); break }
    out += decode(html.slice(i, open).replace(/\s+/g, ' '))
    if (low.startsWith('<!--', open)) { const end = low.indexOf('-->', open); if (end < 0) break; i = end + 3; continue }
    const close = html.indexOf('>', open); if (close < 0) break
    const tag = low.slice(open + 1, Math.min(close, open + 12)).match(/^\/?[a-z0-9]+/)?.[0] ?? ''; i = close + 1
    if (['script', 'style', 'head', 'title'].includes(tag)) { const end = low.indexOf(`</${tag}`, i); if (end < 0) break; i = end; continue }
    if (tag === 'br' || tag === '/tr') out += '\n'
    else if (tag === 'li') out += '\n- '
    else if (/^\/?(p|div|h[1-6]|ul|ol|table|blockquote|hr)$/.test(tag)) out += tag === 'div' || tag === '/div' ? '\n' : '\n\n'
    else if (tag === '/td') out += ' '
    else if (tag === 'a') link = { href: html.slice(open, Math.min(close, open + 2000)).match(/href\s*=\s*["']?([^"'\s>]+)/i)?.[1] ?? '', from: out.length }
    else if (tag === '/a' && link) { const href = decode(link.href); const text = out.slice(link.from).trim(); if (/^https?:/i.test(href) && !text.includes(href.replace(/\/$/, ''))) out += ` (${href})`; link = null }
  }
  return tidy(out.replace(/[ \t]*\n[ \t]*/g, '\n'))
}
const tidy = (s: string) => s.replaceAll('\r\n', '\n').replace(/\n{3,}/g, '\n\n').trim()

const WROTE = /^(em|no dia|on|el|le)\b.*\d.*\b(escreveu|wrote|escribió|a écrit)\s*:$/i
const ORIGINAL = /^-{2,}\s*(mensagem original|original message|mensaje original)\s*-{2,}$/i
/**
 * Separa o que a pessoa escreveu do histórico que o programa de e-mail repete embaixo.
 * Na dúvida, não corta: é melhor mostrar texto demais do que esconder a resposta.
 */
export function splitQuoted(source: string, subject = ''): { body: string; quoted: string } {
  const text = tidy(source.slice(0, MAX)); const whole = { body: text, quoted: '' }
  // Num encaminhamento, o que vem embaixo é justamente o assunto.
  if (/^\s*((re|res)\s*:\s*)*(fw|fwd|enc|encaminhada)\s*:/i.test(subject)) return whole
  const rows = text.split('\n'); const row = (i: number) => (rows[i] ?? '').trim().slice(0, 300).replace(/^\*+|\*+$/g, '')
  const field = (i: number, names: string) => new RegExp(`^\\*?(${names})\\*?\\s*:`, 'i').test(row(i))
  let cut = -1
  for (let i = 0; i < rows.length && cut < 0; i++) {
    const r = row(i)
    if (ORIGINAL.test(r)) cut = i
    // A linha "Em 31 de dez., Fulano <x@y> escreveu:" costuma quebrar em duas ou três.
    else if (/^(em|no dia|on|el|le)\b/i.test(r) && [r, `${r} ${row(i + 1)}`, `${r} ${row(i + 1)} ${row(i + 2)}`].some((x) => WROTE.test(x))) cut = i
    else if (field(i, 'de|from') && [1, 2, 3, 4].some((n) => field(i + n, 'enviad[ao](?: em)?|sent|data|date')) && [1, 2, 3, 4, 5].some((n) => field(i + n, 'para|to'))) cut = i > 0 && /^_{5,}$/.test(row(i - 1)) ? i - 1 : i
  }
  const isQuote = (i: number) => row(i).startsWith('>')
  if (cut < 0) { let k = rows.length; while (k > 0 && (isQuote(k - 1) || !row(k - 1))) k--; if (rows.slice(k).some((_, j) => isQuote(k + j))) cut = k }
  if (cut < 0) return whole
  // Resposta escrita no meio ou embaixo da citação: cortar esconderia o que importa.
  let seen = false
  for (let i = cut + 1; i < rows.length; i++) { if (isQuote(i)) seen = true; else if (seen && row(i)) return whole }
  const body = rows.slice(0, cut).join('\n').trim()
  return body ? { body, quoted: rows.slice(cut).join('\n').trim() } : whole
}

/** Cabeçalhos de uma mensagem original, em minúsculas. Os repetidos ficam juntos. */
export function parseHeaders(source: string): Record<string, string> {
  const out: Record<string, string> = {}; const head = source.slice(0, 64_000).split(/\r?\n\r?\n/)[0].replace(/\r?\n[ \t]+/g, ' ')
  for (const line of head.split(/\r?\n/)) { const i = line.indexOf(':'); if (i < 1) continue; const k = line.slice(0, i).trim().toLowerCase(); out[k] = out[k] ? `${out[k]} ${line.slice(i + 1).trim()}` : line.slice(i + 1).trim() }
  return out
}
/** "Nome <a@b.com>" em partes. */
export function parseAddress(v: unknown): { name: string | null; email: string } {
  const s = String(v ?? '').slice(0, 1000).trim(); const open = s.lastIndexOf('<')
  const email = (open >= 0 ? s.slice(open + 1).split('>')[0] : s).trim().toLowerCase()
  const name = open > 0 ? decodeWords(s.slice(0, open)).replace(/^[\s"']+|[\s"']+$/g, '').replace(/\s+/g, ' ').slice(0, 120) : ''
  return { name: name || null, email }
}
/** Nomes com acento podem vir codificados: =?UTF-8?B?...?= */
const decodeWords = (s: string) => s.replace(/\?=\s+=\?/g, '?==?').replace(/=\?([\w-]{1,40})\?([bq])\?([^?]{0,500})\?=/gi, (all, charset: string, kind: string, data: string) => {
  try { return new TextDecoder(charset).decode(kind.toLowerCase() === 'b' ? Buffer.from(data, 'base64') : Buffer.from(data.replaceAll('_', ' ').replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1')) } catch { return all }
})

/** Resposta de férias, aviso de sistema ou lista: entra na Inbox, mas nenhuma automação responde. Evita duas máquinas conversando sem fim. */
export function isAutomatic(headers: Record<string, unknown>, from: string): boolean {
  const h = new Map(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v).toLowerCase()]))
  return (h.has('auto-submitted') && !h.get('auto-submitted')!.startsWith('no')) || /bulk|junk|list|auto.?reply/.test(h.get('precedence') ?? '') || h.has('list-id') || h.has('list-unsubscribe') || h.has('x-autoreply') || h.has('x-autorespond') || h.get('return-path') === '<>'
    || /^(mailer-daemon|postmaster|no-?reply|nao-?responda|do-?not-?reply|bounces?)([+@-]|$)/.test(from)
}

// ── Escrita ──────────────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const anchor = (url: string, text: string) => (/^(https?:\/\/|mailto:)/i.test(url) ? `<a href="${esc(url)}">${esc(text)}</a>` : esc(text))
function inline(text: string): string {
  const re = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|_([^_\s][^_]*)_|`([^`]+)`|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?])/g; let out = '', last = 0, m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    out += esc(text.slice(last, m.index)) + (m[2] ? anchor(m[2], m[1]) : m[3] ? `<strong>${esc(m[3])}</strong>` : m[4] ? `<em>${esc(m[4])}</em>` : m[5] ? `<code>${esc(m[5])}</code>` : anchor(m[6], m[6]))
    last = re.lastIndex
  }
  return out + esc(text.slice(last))
}
/** O mesmo Markdown reduzido da Inbox (client/src/lib/md.tsx), em HTML simples, que todo programa de e-mail mostra. */
export function mailHtml(md: string): string {
  const blocks = md.replaceAll('\r\n', '\n').split(/\n{2,}/).map((b) => b.trim()).filter(Boolean).map((b) => {
    const rows = b.split('\n')
    if (/^#{1,3} /.test(b)) return `<p><strong>${inline(b.replace(/^#+ /, ''))}</strong></p>`
    if (rows.every((r) => /^[-*] /.test(r))) return `<ul>${rows.map((r) => `<li>${inline(r.slice(2))}</li>`).join('')}</ul>`
    if (rows.every((r) => /^\d+[.)] /.test(r))) return `<ol>${rows.map((r) => `<li>${inline(r.replace(/^\d+[.)] /, ''))}</li>`).join('')}</ol>`
    return `<p>${rows.map(inline).join('<br>')}</p>`
  })
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5">${blocks.join('\n')}</div>`
}
export const mailText = (md: string) => md.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\[([^\]]+)\]\(((?:https?:|mailto:)[^)\s]+)\)/g, (_, t, u) => (t === u ? u : `${t} (${u})`))
