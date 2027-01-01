import type { ServerResponse } from 'node:http'
import type { FastifyReply, FastifyRequest } from 'fastify'

type Client = { res: ServerResponse; userId?: number }
const channels = new Map<string, Set<Client>>()

export function subscribe(channel: string, req: FastifyRequest, reply: FastifyReply, userId?: number, headers: Record<string, string> = {}, onClose?: () => void) {
  reply.hijack()
  const res = reply.raw
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no', ...headers })
  res.write('retry: 3000\n\n')
  const client = { res, userId }
  if (!channels.has(channel)) channels.set(channel, new Set())
  channels.get(channel)!.add(client)
  const beat = setInterval(() => res.write(': ping\n\n'), 25_000)
  req.raw.on('close', () => { clearInterval(beat); channels.get(channel)?.delete(client); onClose?.() })
}
export function publish(channel: string, event: Record<string, any>) {
  for (const c of channels.get(channel) ?? []) c.res.write(`data: ${JSON.stringify(event)}\n\n`)
}
export const onlineUsers = (tenantId: number) => [...new Set([...(channels.get(`t:${tenantId}`) ?? [])].map((c) => c.userId).filter(Boolean))] as number[]
export function closeChannel(channel: string) { for (const c of channels.get(channel) ?? []) c.res.end(); channels.delete(channel) }
export const openConnections = () => [...channels.values()].reduce((n, s) => n + s.size, 0)
export function closeAll() { for (const c of [...channels.keys()]) closeChannel(c) }
