// Telefones e formatação do WhatsApp.

/**
 * Só dígitos, com código do país. Celulares brasileiros ganham o nono dígito: o WhatsApp ainda identifica
 * muitos deles sem ele, e a mesma pessoa viraria dois contatos.
 */
export function phoneDigits(v: unknown): string {
  let d = String(v ?? '').replace(/\D/g, '').replace(/^0+/, '')
  if (/^\d{10,11}$/.test(d) && !String(v).trim().startsWith('+') && /^[1-9][1-9]/.test(d) && (d.length === 10 || d[2] === '9')) d = `55${d}`
  if (/^55[1-9][1-9][6-9]\d{7}$/.test(d)) d = `${d.slice(0, 4)}9${d.slice(4)}`
  return d.length >= 8 && d.length <= 15 ? d : ''
}
export function phoneLabel(digits: string): string {
  const br = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(digits)
  return br ? `+55 ${br[1]} ${br[2]}-${br[3]}` : `+${digits}`
}

/** O Markdown da Inbox para a marcação do WhatsApp, e a volta. */
export const toWhatsApp = (md: string) => md.replace(/^#{1,3} (.+)$/gm, '*$1*').replace(/\*\*([^*\n]+)\*\*/g, '*$1*').replace(/\[([^\]]+)\]\(((?:https?:|mailto:)[^)\s]+)\)/g, (_, t, u) => (t === u ? u : `${t}: ${u}`))
export const fromWhatsApp = (t: string) => t.replaceAll('\r\n', '\n').replace(/(^|[\s(])\*([^\s*][^*\n]*?)\*(?=$|[\s).,!?;:])/gm, '$1**$2**')

/** Divide textos maiores que o limite, de preferência entre parágrafos. */
export function chunks(text: string, max = 4096): string[] {
  const out: string[] = []; let rest = text.trim()
  while (rest.length > max) {
    const part = rest.slice(0, max); const at = [part.lastIndexOf('\n\n'), part.lastIndexOf('\n'), part.lastIndexOf(' ')].find((i) => i > max / 2) ?? max
    out.push(rest.slice(0, at).trim()); rest = rest.slice(at).trim()
  }
  if (rest) out.push(rest)
  return out
}
