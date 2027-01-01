import { Mail, MessageCircle, MessageSquareText, Phone, Plug } from 'lucide-react'
import { CHANNEL } from '../lib/format.ts'
import logo from '../brands/whatsapp.svg?raw'

const ICON: Record<string, any> = { chat: MessageSquareText, email: Mail, instagram: MessageCircle, phone: Phone, api: Plug }
/** `plain`: o logotipo na cor do texto, para linhas de apoio. */
export function ChannelIcon({ channel, size = 15, plain }: { channel: string; size?: number; plain?: boolean }) {
  if (channel === 'whatsapp') return <span className={`logo ${plain ? 'plain' : ''}`} role="img" aria-label="WhatsApp" style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: logo }} />
  const I = ICON[channel] ?? Plug
  return <I size={size} role="img" aria-label={CHANNEL[channel]} />
}
