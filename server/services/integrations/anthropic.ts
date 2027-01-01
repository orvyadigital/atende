import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import { all, get, now } from '../../db.ts'
import { stored, type Stored } from './store.ts'
import type { Check, Credentials, Integration, Problem, Status, TestResult } from './types.ts'

const KEY = 'anthropic'
export const MODEL = process.env.ATENDE_AI_MODEL ?? 'claude-opus-5-6'
/** US$ por milhão de tokens do Claude Opus 5.6. Serve só para a estimativa exibida no Console. */
export const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }
const OPTIONS = { timeout: 45_000, maxRetries: 1 }
/** Trava do servidor, usada nos testes automáticos: com ela, nada chama a Anthropic. */
const blocked = () => process.env.ATENDE_AI === 'off'

/** Formato de todos os pedidos do app. O teste de conexão usa o mesmo, para não aprovar o que falharia em uso. */
export const request = <T extends z.ZodType>(o: { system: string; user: string; schema: T; effort: 'low' | 'medium'; max_tokens?: number }) => ({
  model: MODEL, max_tokens: o.max_tokens ?? 16_000,
  // Se um classificador recusar o pedido, a própria API tenta o modelo recomendado.
  betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const,
  // Instruções e base de conhecimento se repetem entre chamadas: ficam antes do ponto de cache.
  system: [{ type: 'text' as const, text: o.system, cache_control: { type: 'ephemeral' as const } }],
  messages: [{ role: 'user' as const, content: o.user }],
  output_config: { effort: o.effort, format: betaZodOutputFormat(o.schema) },
})

// ── Estado da conexão ────────────────────────────────────────────────────────

/** `ready` diz se vale a pena tentar. `problem` diz o que mostrar: pode haver aviso e, ainda assim, novas tentativas. */
const live = {
  client: null as Anthropic | null, ready: false, source: null as Status['source'],
  problem: null as Problem | null, checked_at: null as string | null, failures: 0,
}
let turn = 0

/** A chave salva no Console vale mais que a do servidor. Sem ela, o SDK procura variáveis de ambiente e o login do `ant`. */
const open = (s: Stored) => (s.credentials ? new Anthropic({ ...OPTIONS, apiKey: s.credentials.api_key }) : new Anthropic(OPTIONS))

async function connect(known?: TestResult) {
  const mine = ++turn; const s = stored(KEY)
  if (blocked() || !s.enabled || s.unreadable) { live.client = null; live.ready = false; live.problem = null; return }
  let client: Anthropic | null = null; let problem = known?.problem ?? null
  try {
    client = open(s)
    if (!known) await client.models.retrieve(MODEL) // consulta gratuita: confere chave e modelo sem gerar texto
  } catch (e) { problem = explain(e) }
  // Se a chave mudou enquanto esta era conferida, o resultado já não vale.
  if (mine !== turn) return
  const none = problem?.kind === 'missing'
  live.client = none ? null : client; live.ready = !problem; live.problem = none ? null : problem
  live.source = none ? null : s.credentials ? 'console' : 'server'; live.checked_at = now(); live.failures = 0
}

async function recheck() {
  const kind = live.problem?.kind
  if (live.ready && !kind) return
  // Serviço fora do ar ou credencial que ainda não existia: a consulta gratuita mostra se voltou.
  if (!kind || kind === 'network' || kind === 'busy') return connect()
  // Chave do Console recusada não se conserta sozinha: espera uma nova ou um teste manual.
  if (kind === 'credential') return live.source === 'server' ? connect() : undefined
  // Crédito, permissão e afins só o uso real confirma. Libera novas tentativas e mantém o aviso até uma dar certo.
  live.ready = true
}

/** Porta de entrada para o resto do servidor. O uso real também informa o estado: uma chave revogada aparece no Console sem esperar um teste. */
export const ai = {
  ready: () => live.ready,
  client: () => live.client,
  succeeded(client: Anthropic) { if (client === live.client) { live.problem = null; live.failures = 0 } },
  /** Devolve o motivo em português, para o registro de uso. */
  failed(client: Anthropic, e: unknown): string {
    const p = explain(e)
    // `client` antigo: a chave foi trocada enquanto este pedido estava no ar.
    if (client === live.client) {
      const lasting = ['credential', 'permission', 'model', 'billing'].includes(p.kind); live.failures++
      if (lasting) live.ready = false
      // Um pedido recusado ou uma instabilidade pode ser caso isolado. Três seguidos já não são.
      if (lasting || live.failures >= 3) live.problem = p
    }
    return p.message
  },
}

// ── Erros em linguagem clara ─────────────────────────────────────────────────

const SPEND_CODES = ['enforced_spend_limit_reached', 'contract_spend_limit_reached']
function explain(e: unknown): Problem {
  const p = (kind: Problem['kind'], message: string): Problem => ({ kind, message, detail: e instanceof Anthropic.APIError ? e.apiMessage : null })
  if (e instanceof Anthropic.CredentialsError) return p('missing', 'Nenhuma credencial da Anthropic configurada.')
  if (e instanceof Anthropic.AuthenticationError) return p('credential', 'A Anthropic não aceitou esta chave. Ela pode estar incompleta, vencida ou revogada.')
  if (e instanceof Anthropic.PaymentRequiredError || (e instanceof Anthropic.APIError && SPEND_CODES.includes(e.errorCode ?? ''))) return p('billing', 'A chave funciona, mas a organização está sem crédito ou atingiu o limite de gastos. Resolva no Claude Console e teste de novo.')
  if (e instanceof Anthropic.PermissionDeniedError) return p('permission', 'A chave existe, mas não tem permissão para gerar respostas. Confira o workspace e o papel da conta ligada a ela.')
  if (e instanceof Anthropic.NotFoundError) return p('model', `A chave funciona, mas não tem acesso ao modelo ${MODEL}.`)
  if (e instanceof Anthropic.RateLimitError) return p('busy', 'A Anthropic recebeu pedidos demais desta organização. Tente de novo em instantes.')
  if (e instanceof Anthropic.APIConnectionError) return p('network', 'O servidor não conseguiu falar com a Anthropic. Confira a conexão com a internet.')
  if (e instanceof Anthropic.InternalServerError) return p('busy', 'A Anthropic está instável. Tente de novo em alguns minutos.')
  if (e instanceof Anthropic.APIError) return p('request', 'A Anthropic recusou o pedido.')
  return p('busy', 'A Anthropic não devolveu uma resposta utilizável. Tente de novo.')
}

// ── Teste ────────────────────────────────────────────────────────────────────

// 400 tokens de saída no máximo: mesmo no pior caso, o teste custa menos de US$ 0,01.
const PING = request({ system: 'Este é um teste de conexão.', user: 'Responda com ok igual a true.', schema: z.object({ ok: z.boolean() }), effort: 'low', max_tokens: 400 })

async function verify(client: Anthropic): Promise<TestResult> {
  const key: Check = { label: 'Chave da API', ok: null, note: 'não testada' }
  const model: Check = { label: `Modelo ${MODEL}`, ok: null, note: 'não testado' }
  const reply: Check = { label: 'Resposta de teste', ok: null, note: 'não testada' }
  const checks = [key, model, reply]
  const pass = (c: Check, note: string) => { c.ok = true; c.note = note }
  const fail = (c: Check, problem: Problem, note: string): TestResult => { c.ok = false; c.note = note; return { ok: false, checks, problem } }
  try { await client.models.retrieve(MODEL) } catch (e) {
    const p = explain(e)
    if (p.kind === 'model') { pass(key, 'aceita'); return fail(model, p, 'sem acesso') }
    return fail(key, p, { credential: 'recusada', permission: 'sem permissão', missing: 'não informada' }[p.kind as string] ?? 'não verificada')
  }
  pass(key, 'aceita'); pass(model, 'disponível')
  const start = performance.now()
  // Gera texto de verdade porque só assim aparecem falta de crédito e bloqueios do modelo.
  try { await client.beta.messages.create(PING) } catch (e) { return fail(reply, explain(e), 'falhou') }
  pass(reply, `${((performance.now() - start) / 1000).toFixed(1).replace('.', ',')} s`)
  return { ok: true, checks, problem: null }
}

async function test(credentials?: Credentials): Promise<TestResult> {
  if (blocked()) return { ok: false, checks: [], problem: { kind: 'request', message: 'A IA está desligada neste servidor pela variável ATENDE_AI=off.', detail: null } }
  if (credentials) return verify(new Anthropic({ ...OPTIONS, apiKey: credentials.api_key }))
  const result = await verify(open(stored(KEY)))
  await connect(result)
  return result
}

// ── Catálogo ─────────────────────────────────────────────────────────────────

function status(): Status {
  const s = stored(KEY); const variable = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'].find((v) => process.env[v])
  const source: Status['source'] = s.credentials ? 'console' : variable || live.source === 'server' ? 'server' : null
  const at = (state: Status['state'], message: string | null = null, detail: string | null = null): Status => ({
    state, message, detail, source, checked_at: live.checked_at, locked: blocked(),
    server_credential: variable ? `variável ${variable}` : source === 'server' ? 'login do ant' : null,
  })
  if (blocked()) return at('paused', 'Desligada neste servidor pela variável ATENDE_AI=off.')
  if (s.unreadable) return at('attention', 'A chave salva não abre neste servidor: o arquivo secret.key ou a variável ATENDE_SECRET_KEY mudou. Cole a chave de novo.')
  if (!s.enabled) return at('paused', 'Pausada para todas as contas.')
  if (!source) return at('disconnected')
  if (live.problem) return at('attention', live.problem.message, live.problem.detail)
  return live.ready ? at('connected') : at('attention', 'A conexão ainda não foi verificada.')
}

function usage() {
  // Mesma regra do limite mensal das contas: falha sem custo não conta como uso.
  const since = `${now().slice(0, 7)}-01`; const used = 'coalesce(sum(ok=1 OR cost_usd>0),0)'
  return {
    month: get(`SELECT ${used} calls, coalesce(sum(1-ok),0) failures, coalesce(sum(input_tokens+cache_read_tokens+cache_write_tokens),0) input, coalesce(sum(output_tokens),0) output, coalesce(sum(cost_usd),0) cost FROM ai_usage WHERE created_at>=?`, since)!,
    by_tenant: all(`SELECT t.id,t.name,${used} calls,sum(a.cost_usd) cost FROM ai_usage a JOIN tenants t ON t.id=a.tenant_id WHERE a.created_at>=? GROUP BY t.id HAVING calls>0 ORDER BY cost DESC,calls DESC LIMIT 10`, since),
    last_failure: get('SELECT created_at at,error message FROM ai_usage WHERE error IS NOT NULL AND created_at>=? ORDER BY id DESC LIMIT 1', since) ?? null,
  }
}

export const anthropic: Integration = {
  key: KEY, name: 'Anthropic', category: 'Inteligência artificial',
  description: 'Modelos Claude para responder clientes e ajudar a equipe.',
  used_by: [
    { name: 'Agente IA', detail: 'Responde clientes com base nos artigos publicados.' },
    { name: 'Copiloto', detail: 'Sugere respostas e resume conversas.' },
    { name: 'Revisão de texto', detail: 'Melhora o que a equipe escreve.' },
    { name: 'Operador', detail: 'Explica os números do atendimento.' },
  ],
  fallback: 'Sem ela, a busca por palavras responde no lugar e a revisão de texto fica indisponível.',
  data_notice: 'As conversas, os artigos liberados e, no Operador, os números da conta são enviados à Anthropic. O modelo atual exige que ela guarde esses dados por 30 dias.',
  facts: () => [{ label: 'Modelo', value: MODEL }],
  fields: [{
    name: 'api_key', label: 'Chave da API', placeholder: 'sk-ant-…', secret: true,
    hint: 'Crie a chave no Claude Console e, em Scope, escolha um workspace.',
    link: { label: 'Abrir API keys', url: 'https://platform.claude.com/keys/api-keys' },
    check: (v) => (v.startsWith('sk-ant-admin') ? 'Esta é uma chave de administração, que não gera respostas. Crie uma chave comum em API keys.' : null),
  }],
  test_note: 'O teste gera uma resposta curta e custa menos de US$ 0,01.',
  test, connect, recheck, status, usage,
}
