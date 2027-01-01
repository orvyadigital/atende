import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DATABASE_FILE } from '../db.ts'

/**
 * Cofre de credenciais. O banco guarda só o texto cifrado (AES-256-GCM). A chave mestra fica fora dele:
 * na variável ATENDE_SECRET_KEY ou no arquivo `secret.key`, criado ao lado do banco no primeiro uso.
 * Assim, uma cópia do banco sozinha não abre nenhuma credencial.
 */
const KEY_FILE = DATABASE_FILE === ':memory:' ? null : join(dirname(DATABASE_FILE), 'secret.key')
const TAG_BYTES = 16
let master: Buffer | null = null

function masterKey(): Buffer {
  if (master) return master
  const env = process.env.ATENDE_SECRET_KEY
  if (env) return (master = scryptSync(env, 'atende.cofre', 32))
  if (!KEY_FILE) return (master = randomBytes(32))
  // `wx` nunca sobrescreve: perder este arquivo tornaria ilegíveis as credenciais já salvas.
  if (!existsSync(KEY_FILE)) writeFileSync(KEY_FILE, randomBytes(32).toString('base64'), { mode: 0o600, flag: 'wx' })
  const key = Buffer.from(readFileSync(KEY_FILE, 'utf8').trim(), 'base64')
  if (key.length !== 32) throw new Error(`${KEY_FILE} está corrompido`)
  return (master = key)
}

/** `purpose` amarra o texto cifrado ao seu lugar: copiado para outro registro, ele não abre. */
export function seal(text: string, purpose: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', masterKey(), iv, { authTagLength: TAG_BYTES }).setAAD(Buffer.from(purpose))
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return ['v1', ...[iv, cipher.getAuthTag(), body].map((b) => b.toString('base64url'))].join('.')
}

/** Lança erro se o texto foi alterado, veio de outro lugar ou foi cifrado com outra chave mestra. */
export function unseal(sealed: string, purpose: string): string {
  const [version, iv, tag, body] = sealed.split('.')
  if (version !== 'v1' || !iv || !tag || !body) throw new Error('Formato de segredo desconhecido')
  const decipher = createDecipheriv('aes-256-gcm', masterKey(), Buffer.from(iv, 'base64url'), { authTagLength: TAG_BYTES })
  decipher.setAAD(Buffer.from(purpose)).setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8')
}
