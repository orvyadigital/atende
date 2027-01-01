import { notFound } from '../../lib/http.ts'
import { anthropic } from './anthropic.ts'
import { hostinger } from './hostinger.ts'
import { whatsappCloud, whatsappCoexistence } from './meta.ts'
import type { Integration } from './types.ts'
import { whatsappQr } from './waha.ts'

/** Integrações da plataforma, na ordem em que aparecem no Console. */
export const CATALOG: Integration[] = [anthropic, hostinger, whatsappCloud, whatsappCoexistence, whatsappQr]

export function find(key: string): Integration {
  const i = CATALOG.find((x) => x.key === key)
  if (!i) throw notFound('Integração não encontrada')
  return i
}
export const connectAll = () => Promise.all(CATALOG.map((i) => i.connect()))
export const recheckAll = () => Promise.all(CATALOG.map((i) => i.recheck()))
