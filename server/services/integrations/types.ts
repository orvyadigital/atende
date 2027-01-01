import type { Row } from '../../db.ts'

/** Contrato de uma integração da plataforma. O passo a passo para criar outra está em docs/modulos/integracoes.md. */
export type Integration = {
  /** Identificador e nome do logotipo: client/src/brands/<key>.svg */
  key: string
  /** Formas diferentes de conectar o mesmo serviço dividem um card, que abre a página com as opções. */
  group?: Group
  /** Nome dentro do grupo, sem repetir o do serviço. */
  short?: string
  name: string
  category: Category
  description: string
  /** O que usa a integração e o que acontece sem ela. */
  used_by: { name: string; detail: string }[]
  fallback: string
  /** Que dados saem da plataforma. */
  data_notice: string
  /** Linhas a mais no cartão de conexão, como o modelo em uso. */
  facts(): { label: string; value: string }[]
  /** O que é pedido ao Super Admin. Tudo fica cifrado no banco. */
  fields: Field[]
  /** Aviso ao lado do botão de teste, como o custo. */
  test_note: string

  /** Testa as credenciais informadas, sem salvar. Sem argumento, testa a conexão em uso e atualiza o estado. */
  test(credentials?: Credentials): Promise<TestResult>
  /** Aplica o que está salvo. `known` evita repetir um teste que acabou de ser feito. */
  connect(known?: TestResult): Promise<void>
  /** Chamado a cada minuto, para voltar sozinha depois de uma queda. */
  recheck(): Promise<void>
  status(): Status
  usage(): Row | null
}

/** `key` também é o nome do logotipo. */
export type Group = { key: string; name: string; description: string; intro: string }
/** Grupos da página de Integrações. Acrescente um ao criar a primeira integração dele. */
export type Category = 'Inteligência artificial' | 'Canais'
export type Credentials = Record<string, string>
export type Field = {
  name: string; label: string; placeholder: string; hint: string
  /** Segredo só aparece mascarado depois de salvo. Os outros campos, como um domínio, aparecem inteiros. */
  secret: boolean
  optional?: boolean
  link?: { label: string; url: string }
  /** Devolve o problema em português, ou null. Só para o que dá para saber sem chamar o serviço. */
  check?: (value: string) => string | null
}

/** `ok: null` é uma etapa que não chegou a rodar. */
export type Check = { label: string; ok: boolean | null; note: string }
/** `credential` e `domain` querem dizer que o que foi digitado não serve: não é salvo. Nos outros casos, salva com aviso. */
export type Problem = { kind: 'missing' | 'credential' | 'domain' | 'pending' | 'permission' | 'model' | 'billing' | 'request' | 'busy' | 'network'; message: string; detail: string | null }
export type TestResult = { ok: boolean; checks: Check[]; problem: Problem | null }

export type Status = {
  state: 'disconnected' | 'connected' | 'attention' | 'paused'
  message: string | null
  detail: string | null
  /** Credencial em uso. `console`: salva pelo Super Admin. `server`: variável de ambiente ou login feito na máquina. */
  source: 'console' | 'server' | null
  /** Credencial que existe no servidor, em uso ou não. */
  server_credential: string | null
  checked_at: string | null
  /** Desligada por configuração do servidor: o Console não consegue ativar. */
  locked: boolean
}
