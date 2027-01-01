import type { Problem } from './types.ts'

/** Erro de um fornecedor, já explicado em português. */
export class ProviderError extends Error {
  problem: Problem
  /** Vale tentar a mesma coisa de novo mais tarde. */
  retry: boolean
  code: string
  /** O pedido saiu, mas a resposta não voltou: pode ter sido executado. Repetir arriscaria duplicar. */
  unsure: boolean
  constructor(problem: Problem, o: { retry?: boolean; code?: string; unsure?: boolean } = {}) { super(problem.message); this.problem = problem; this.retry = !!o.retry; this.code = o.code ?? ''; this.unsure = !!o.unsure }
}
/** Diferencia "nem chegou lá" de "não sei se chegou". */
export function networkError(e: unknown, service: string): ProviderError {
  const code = (e as any)?.cause?.code ?? (e as any)?.cause?.errors?.[0]?.code ?? ''
  const never = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT'].includes(code) || /CERT|SSL|TLS/.test(code)
  return new ProviderError({ kind: 'network', message: `O servidor não conseguiu falar com ${service}.`, detail: code || null }, { retry: true, unsure: !never })
}
