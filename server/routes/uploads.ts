import type { FastifyInstance } from 'fastify'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DATA_DIR, type Row } from '../db.ts'
import { agent, token } from '../lib/auth.ts'
import { bad, body, str } from '../lib/http.ts'

export const UPLOAD_DIR = process.env.UPLOAD_DIR ?? join(DATA_DIR, 'uploads')
// Lista fechada: nada que o navegador execute (HTML, SVG, scripts).
const TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf', 'text/plain': 'txt', 'text/csv': 'csv' }

/** Só entram pelos canais externos, como um áudio do WhatsApp. O navegador toca ou baixa, mas nunca executa. */
const MEDIA: Record<string, string> = { 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/amr': 'amr', 'video/mp4': 'mp4', 'video/3gpp': '3gp', 'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'application/vnd.ms-excel': 'xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx', 'application/vnd.ms-powerpoint': 'ppt', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx' }

export function saveUpload(tenantId: number, b: Row, external = false) {
  const type = String(b.type).split(';')[0].trim().toLowerCase(); const ext = TYPES[type] ?? (external ? MEDIA[type] : undefined); if (!ext) throw bad('Formato não aceito. Envie imagem, PDF, TXT ou CSV.')
  const data = Buffer.from(String(b.data ?? ''), 'base64')
  if (!data.length || data.length > (external ? 25 : 5) * 1024 * 1024) throw bad(`O arquivo precisa ter até ${external ? 25 : 5} MB`)
  mkdirSync(join(UPLOAD_DIR, String(tenantId)), { recursive: true })
  const file = `${tenantId}/${token(18)}.${ext}`
  writeFileSync(join(UPLOAD_DIR, file), data)
  return { url: `/uploads/${file}`, name: str(b.name ?? 'arquivo', 'nome', 200), type, size: data.length }
}
export function cleanAttachments(tenantId: number, list: any): Row[] {
  return (Array.isArray(list) ? list : []).slice(0, 10).filter((a) => new RegExp(`^/uploads/${tenantId}/[\\w-]+\\.\\w+$`).test(a?.url)).map((a) => ({ url: a.url, name: String(a.name ?? 'arquivo').slice(0, 200), type: TYPES[a.type] ? a.type : 'application/octet-stream', size: Number(a.size) || 0 }))
}
export default async function (app: FastifyInstance) {
  app.post('/api/uploads', { bodyLimit: 8 * 1024 * 1024 }, async (req) => saveUpload(agent(req).tenantId, body(req)))
}
