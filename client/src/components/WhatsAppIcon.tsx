import { useId } from 'react'
import logo from '../brands/whatsapp.svg?raw'

const MARK = / d="([^"]+)"/.exec(logo)![1]
type Kind = 'plain' | 'plus' | 'qr'
/** Cada forma de conectar o WhatsApp, pela chave da integração. */
export const WHATSAPP_KIND: Record<string, Kind> = { 'whatsapp-cloud': 'plain', 'whatsapp-coexistence': 'plus', waha: 'qr' }

/**
 * Logotipo do WhatsApp na cor do texto: preto no tema claro, branco no escuro.
 * O símbolo fica no canto superior direito, com um recorte em volta para não encostar no logotipo.
 */
export function WhatsAppIcon({ kind, size = 20 }: { kind: Kind; size?: number }) {
  const id = useId()
  return <svg width={size} height={size} viewBox="0 0 30 30" fill="currentColor" aria-hidden="true" style={{ flex: 'none' }}>
    {kind !== 'plain' && <mask id={id}><rect width="30" height="30" fill="#fff" />{kind === 'plus' ? <circle cx="23" cy="7" r="8.2" fill="#000" /> : <rect x="13.6" y="-2" width="18.4" height="17.4" rx="2.5" fill="#000" />}</mask>}
    <g mask={kind === 'plain' ? undefined : `url(#${id})`}><path d={MARK} transform={kind === 'plain' ? 'translate(1 1) scale(1.166)' : 'translate(0 4) scale(1.083)'} /></g>
    {kind === 'plus' && <path d="M23 1.8v10.4M17.8 7h10.4" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />}
    {kind === 'qr' && <g transform="translate(15.5 0)"><path fillRule="evenodd" d="M0 0h6v6H0zM1.6 1.6v2.8h2.8V1.6zM8 0h6v6H8zM9.6 1.6v2.8h2.8V1.6zM0 8h6v6H0zM1.6 9.6v2.8h2.8V9.6z" /><path d="M8 8h2.2v2.2H8zM11.8 8H14v2.2h-2.2zM9.9 10h2.2v2.2H9.9zM8 11.8h2.2V14H8zM11.8 11.8H14V14h-2.2z" /></g>}
  </svg>
}
