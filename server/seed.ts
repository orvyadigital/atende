import { get, insert, now, run, tx, update, type Row } from './db.ts'
import { hashPassword } from './lib/auth.ts'
import { DEFAULT_SETTINGS } from './routes/admin.ts'

/** Senha única dos usuários de demonstração. Troque ou remova antes de publicar. */
export const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'atende-demo-2027'

// Gerador com semente fixa: o banco de demonstração sai sempre igual.
let s = 20270101
const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 }
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1))
const one = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
const plus = (iso: string, min: number) => new Date(Math.min(Date.parse(iso) + min * 60_000, Date.now() - 30_000)).toISOString()

const PEOPLE = 'Helena Prado,Caio Mendonça,Lívia Tavares,Otávio Rezende,Marina Falcão,Davi Sampaio,Bruna Coutinho,Igor Valença,Sofia Lacerda,Renan Queiroz,Alice Bittencourt,Tomás Arruda,Isadora Pires,Murilo Fontes,Clara Antunes,Enzo Barreto,Yasmin Rocha,Vicente Leal,Nina Carvalho,Gustavo Peixoto,Laura Meireles,Samuel Dantas,Elisa Vasques,Raul Siqueira,Manuela Braga,Fábio Teles,Cecília Moura,André Pacheco,Luna Figueira,Pedro Salgado,Rafaela Brito,Joaquim Nery'.split(',')
const CITIES = ['São Paulo', 'Curitiba', 'Recife', 'Belo Horizonte', 'Porto Alegre', 'Salvador', 'Florianópolis', 'Goiânia', 'Fortaleza', 'Campinas']
const mail = (n: string, d: string) => `${n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(' ', '.')}@${d}`

type Topic = { tag: string; subject: string; msgs: [string, string, string?, string?]; note?: string; article?: number; ticket?: boolean }
type Space = {
  name: string; slug: string; plan: string; status?: string; color: string; greeting: string; members: [string, string, string, string][]; teams: [string, string, string, number[]][]
  tags: [string, string][]; companies: [string, string, string, number, string, number][]; collections: [string, string, string][]; articles: [number, string, string, string, string?][]
  topics: Topic[]; macros: [string, string, Row[]][]; volume: number
}

const SPACES: Space[] = [
  {
    name: 'Orvalho Café', slug: 'orvalho-cafe', plan: 'pro', color: '#1f4d3a', greeting: 'Olá, tudo bem? ☕', volume: 150,
    members: [['Beatriz Nogueira', 'beatriz@orvalho.example', 'admin', 'Líder de atendimento'], ['Rafael Monteiro', 'rafael@orvalho.example', 'agent', 'Especialista em pedidos'], ['Camila Duarte', 'camila@orvalho.example', 'agent', 'Assinaturas'], ['Diego Farias', 'diego@orvalho.example', 'agent', 'Atacado']],
    teams: [['Pedidos e entregas', '📦', 'balanced', [1, 2]], ['Assinaturas', '🔁', 'round_robin', [2, 0]], ['Atacado', '🏪', 'manual', [3]]],
    tags: [['Entrega atrasada', 'orange'], ['Troca', 'purple'], ['Assinatura', 'blue'], ['Atacado', 'teal'], ['Elogio', 'green'], ['Dúvida de preparo', 'yellow']],
    companies: [['Padaria Aurora', 'padariaaurora.example', 'Atacado Plus', 24, 'Alimentação', 3200], ['Hotel Mirante', 'hotelmirante.example', 'Atacado Plus', 85, 'Hotelaria', 5400], ['Coworking Trama', 'trama.example', 'Atacado', 40, 'Serviços', 1800], ['Livraria Página Um', 'paginaum.example', 'Atacado', 12, 'Varejo', 950]],
    collections: [['Pedidos e entregas', 'Prazos, rastreio e problemas com a entrega', '📦'], ['Assinatura', 'Como funciona, pausas e cancelamento', '🔁'], ['Preparo do café', 'Receitas e moagem', '☕'], ['Uso interno', 'Procedimentos da equipe', '🔒']],
    articles: [
      [0, 'Qual é o prazo de entrega?', 'Prazos por região e como acompanhar', 'O prazo de entrega começa a contar depois da torra, que acontece toda terça e quinta.\n\n- **Sudeste:** 2 a 4 dias úteis\n- **Sul e Centro-Oeste:** 3 a 6 dias úteis\n- **Norte e Nordeste:** 5 a 9 dias úteis\n\n## Como acompanhar\n\nVocê recebe o código de rastreio por e-mail assim que o pacote sai da torrefação. O código pode levar até 24 horas para aparecer no site da transportadora.'],
      [0, 'Meu pedido chegou com problema, e agora?', 'Troca de café errado, avariado ou faltando', 'Se o café chegou errado, aberto ou faltando algum item, mandamos outro sem custo. Você tem 7 dias depois do recebimento para avisar.\n\nEnvie pelo chat uma foto do pacote e o número do pedido. A troca sai na próxima torra e você não precisa devolver o café.'],
      [0, 'Formas de pagamento', 'Pix, cartão e boleto', 'Aceitamos Pix, cartão de crédito em até 3 vezes sem juros e boleto à vista.\n\nO boleto leva até 2 dias úteis para compensar. O pedido entra na torra depois da confirmação do pagamento.'],
      [1, 'Como pausar ou pular uma entrega da assinatura', 'Pausar por até 3 meses sem perder o preço', 'Entre em **Minha conta > Assinatura** e escolha **Pausar**. Você pode pausar a assinatura por até 3 meses e o preço continua o mesmo.\n\nPara pular só uma entrega, use **Pular próxima**. Faça isso até a segunda-feira antes da torra.'],
      [1, 'Como cancelar a assinatura', 'Sem multa e sem fidelidade', 'Você pode cancelar a assinatura quando quiser, sem multa. Entre em **Minha conta > Assinatura > Cancelar** e confirme.\n\nSe uma entrega já foi torrada, ela ainda será enviada e cobrada. As próximas ficam canceladas na hora.'],
      [1, 'Trocar o café ou a moagem da assinatura', 'Mude o sabor a cada entrega', 'Em **Minha conta > Assinatura > Preferências** você troca o café, a quantidade e a moagem. A mudança vale para a próxima torra se for feita até segunda-feira.'],
      [2, 'Receita de café coado para duas xícaras', 'Proporção, temperatura e tempo', 'Use 30 g de café com moagem média e 450 ml de água a 93 °C.\n\n1. Escalde o filtro.\n2. Molhe o pó com 60 ml de água e espere 40 segundos.\n3. Despeje o restante em três etapas.\n\nO tempo total deve ficar entre 3 e 4 minutos. Se ficar amargo, engrosse a moagem.'],
      [2, 'Como guardar o café para durar mais', 'Validade e armazenamento', 'Guarde o café no próprio pacote, bem fechado, longe de luz e calor. Não coloque na geladeira: a umidade tira o aroma.\n\nEm grãos, ele fica no melhor ponto por até 60 dias depois da torra. Moído, por até 20 dias.'],
      [3, 'Política de cortesia para atrasos', 'Quando oferecer desconto ou reenvio', 'Atraso de até 3 dias úteis: peça desculpas e ofereça 10% na próxima compra.\n\nAtraso acima de 5 dias úteis: reenvie o pedido sem custo e marque a conversa com **Entrega atrasada**. Acima de R$ 400, confirme com a liderança.', 'internal'],
    ],
    topics: [
      { tag: 'Entrega atrasada', subject: 'Pedido não chegou', msgs: ['Oi! Fiz um pedido na semana passada e ainda não chegou. Conseguem ver o que aconteceu?', 'Oi! Vi aqui que o pacote ficou parado na transportadora. Já abri um chamado e te dou um retorno ainda hoje.', 'Obrigada, fico no aguardo. É presente, então estou um pouco preocupada.', 'Boa notícia: ele saiu para entrega agora de manhã. Se não chegar até as 18h, enviamos outro amanhã.'], note: 'Transportadora confirmou extravio parcial na rota. Se não entregar hoje, reenviar.' },
      { tag: 'Troca', subject: 'Veio o café errado', msgs: ['Pedi o moído para coador e veio em grãos. Dá para trocar?', 'Claro! Mandamos o moído na torra de quinta, sem custo. Pode ficar com os grãos.', 'Que ótimo, muito obrigado!'], ticket: true },
      { tag: 'Assinatura', subject: 'Pausar assinatura', msgs: ['Vou viajar em janeiro. Consigo pausar a assinatura?', 'Consegue sim! Pausei a sua por 30 dias e o preço continua o mesmo quando você voltar.', 'Perfeito, valeu!'], article: 3 },
      { tag: 'Dúvida de preparo', subject: 'Café amargo', msgs: ['Meu café coado está ficando amargo. Qual moagem vocês recomendam?', 'Experimente uma moagem um pouco mais grossa e água a 93 °C. Quer que eu mude a moagem da sua assinatura?', 'Quero sim, por favor.'], article: 6 },
      { tag: 'Atacado', subject: 'Tabela para revenda', msgs: ['Temos uma padaria e queremos servir o café de vocês. Como funciona o atacado?', 'Que legal! O atacado começa em 5 kg por mês, com treinamento da equipe incluso. Posso te ligar para entender o volume?', 'Pode, prefiro à tarde.'], note: 'Potencial de 12 kg/mês. Mandar amostra da torra média antes da ligação.' },
      { tag: 'Elogio', subject: 'Que café bom', msgs: ['Só passando para dizer que o último lote estava maravilhoso!', 'Que mensagem boa de ler! Vou contar para o time da torra. 💚'] },
    ],
    macros: [['Pedido atrasado', 'Oi, {{nome}}! Sinto muito pelo atraso. Já falei com a transportadora e te atualizo por aqui até o fim do dia.', [{ action: 'priority', on: true }]], ['Troca sem custo', 'Oi, {{nome}}! Vamos mandar outro pacote na próxima torra, sem custo. Pode ficar com o que chegou.', []], ['Encerrar com agradecimento', 'Obrigado pelo contato, {{nome}}! Se precisar de algo, é só chamar.', [{ action: 'close' }]]],
  },
  {
    name: 'Nimbus Contábil', slug: 'nimbus-contabil', plan: 'growth', color: '#2b4c9b', greeting: 'Bem-vindo à Nimbus', volume: 90,
    members: [['Thiago Azevedo', 'thiago@nimbus.example', 'admin', 'Gerente de suporte'], ['Patrícia Lemos', 'patricia@nimbus.example', 'agent', 'Suporte fiscal'], ['Beatriz Nogueira', 'beatriz@orvalho.example', 'agent', 'Consultora']],
    teams: [['Suporte fiscal', '🧾', 'balanced', [1, 2]], ['Financeiro', '💳', 'manual', [0]]],
    tags: [['Nota fiscal', 'blue'], ['Erro no sistema', 'red'], ['Cobrança', 'orange'], ['Integração', 'purple']],
    companies: [['Estúdio Marola', 'marola.example', 'Profissional', 9, 'Design', 390], ['Transportes Ipê', 'transportesipe.example', 'Empresarial', 62, 'Logística', 1290], ['Ótica Lume', 'oticalume.example', 'Profissional', 14, 'Varejo', 390]],
    collections: [['Notas fiscais', 'Emissão, cancelamento e correção', '🧾'], ['Conta e cobrança', 'Planos, usuários e pagamento', '💳']],
    articles: [
      [0, 'Como emitir uma nota fiscal de serviço', 'Passo a passo da NFS-e', 'Abra **Notas > Nova nota**, escolha o cliente e o serviço e confira a alíquota. Clique em **Emitir**.\n\nA prefeitura costuma autorizar a nota em até 10 minutos. O PDF e o XML seguem por e-mail para o cliente automaticamente.'],
      [0, 'Como cancelar uma nota fiscal emitida', 'Prazos e motivo do cancelamento', 'Abra a nota e clique em **Cancelar nota**. O prazo varia por município: na maioria, vai até o dia 5 do mês seguinte.\n\nDepois do prazo, o cancelamento precisa ser pedido direto na prefeitura.'],
      [0, 'Erro "certificado digital vencido"', 'Renovar e enviar o novo certificado', 'Esse erro aparece quando o certificado A1 passou da validade de 12 meses. Renove com a sua certificadora e envie o novo arquivo em **Configurações > Certificado digital**.'],
      [1, 'Adicionar um usuário à conta', 'Convites e permissões', 'Em **Configurações > Usuários**, clique em **Convidar**. O plano Profissional inclui 3 usuários e o Empresarial, 10.'],
      [1, 'Segunda via do boleto da mensalidade', 'Onde baixar e como mudar o vencimento', 'O boleto da mensalidade fica em **Configurações > Cobrança > Faturas**. Você pode mudar o vencimento para os dias 5, 10 ou 20.'],
    ],
    topics: [
      { tag: 'Nota fiscal', subject: 'Nota não autorizada', msgs: ['A nota que emiti há uma hora continua como pendente. É normal?', 'A prefeitura está com instabilidade desde cedo. Sua nota está na fila e será autorizada assim que o serviço voltar.', 'Certo. Preciso enviar para o cliente hoje ainda.', 'Autorizada! O PDF acabou de ir para o e-mail do seu cliente.'] },
      { tag: 'Erro no sistema', subject: 'Relatório não abre', msgs: ['O relatório de faturamento de novembro dá erro quando tento abrir.', 'Consegui reproduzir aqui. Passei para o time de produto e te aviso assim que corrigirmos.'], note: 'Reproduzido com mais de 500 notas no período. Aberto chamado interno.', ticket: true },
      { tag: 'Cobrança', subject: 'Mudar vencimento', msgs: ['Consigo mudar o vencimento da mensalidade para o dia 20?', 'Consegue! Já alterei e vale a partir da próxima fatura.', 'Obrigado pela rapidez.'], article: 4 },
      { tag: 'Integração', subject: 'Integração com a loja', msgs: ['Vocês têm integração com loja virtual para emitir nota automática?', 'Temos, pela nossa API. Posso te mandar a documentação e um exemplo pronto?', 'Pode mandar, por favor.'] },
    ],
    macros: [['Instabilidade na prefeitura', 'Oi, {{nome}}! A prefeitura está instável e sua nota ficou na fila. Avisamos assim que for autorizada.', []], ['Pedir certificado', 'Oi, {{nome}}! Pode conferir a validade do certificado em Configurações > Certificado digital?', [{ action: 'snooze', minutes: 1440 }]]],
  },
  {
    name: 'Clínica Vitta', slug: 'clinica-vitta', plan: 'starter', status: 'trial', color: '#7a3e6d', greeting: 'Olá! Cuidamos de você', volume: 24,
    members: [['Juliana Castro', 'juliana@vitta.example', 'admin', 'Coordenadora'], ['Marcos Vidal', 'marcos@vitta.example', 'agent', 'Recepção']],
    teams: [['Recepção', '🗓️', 'round_robin', [0, 1]]], tags: [['Agendamento', 'blue'], ['Convênio', 'teal'], ['Remarcação', 'orange']], companies: [],
    collections: [['Consultas', 'Agendamento e preparo', '🗓️']],
    articles: [[0, 'Como remarcar uma consulta', 'Prazos e canais', 'Você pode remarcar a consulta até 24 horas antes, sem custo, pelo chat ou por telefone. Informe o nome completo do paciente e o melhor período.'], [0, 'Convênios aceitos', 'Planos atendidos e reembolso', 'Atendemos os convênios Saúde Mais, Vida Plena e Unisaúde. Para os demais, emitimos recibo para reembolso.']],
    topics: [{ tag: 'Agendamento', subject: 'Marcar consulta', msgs: ['Gostaria de marcar uma consulta com a dermatologista.', 'Temos horário na quarta às 10h ou na sexta às 15h. Qual prefere?', 'Sexta às 15h, por favor.', 'Marcado! Chegue 10 minutos antes.'] }, { tag: 'Convênio', subject: 'Convênio', msgs: ['Vocês atendem pelo convênio Vida Plena?', 'Atendemos sim! Traga a carteirinha e um documento com foto.'], article: 1 }],
    macros: [['Confirmar consulta', 'Olá, {{nome}}! Sua consulta está confirmada. Chegue 10 minutos antes.', []]],
  },
  { name: 'Pedal Livre', slug: 'pedal-livre', plan: 'starter', status: 'suspended', color: '#b3401a', greeting: 'Bora pedalar?', volume: 6, members: [['Aline Moraes', 'aline@pedal.example', 'admin', 'Sócia']], teams: [], tags: [['Aluguel', 'orange']], companies: [], collections: [], articles: [], macros: [], topics: [{ tag: 'Aluguel', subject: 'Aluguel de bicicleta', msgs: ['Qual o valor da diária da bicicleta elétrica?', 'A diária é R$ 90, com capacete incluso.'] }] },
]

export function seed() {
  tx(() => {
    const plans = Object.fromEntries(([
      ['starter', 'Essencial', 14900, 3, 300, { workflows: false, ai_agent: true, outbound: false, workforce: false, api: false, sla: false }],
      ['growth', 'Crescimento', 49900, 10, 3000, { workflows: true, ai_agent: true, outbound: true, workforce: false, api: true, sla: true }],
      ['pro', 'Avançado', 129900, 40, 20000, { workflows: true, ai_agent: true, outbound: true, workforce: true, api: true, sla: true }],
    ] as const).map(([key, name, price_cents, seat_limit, conversation_limit, features]) => [key, insert('plans', { key, name, price_cents, seat_limit, conversation_limit, ai_limit: { starter: 200, growth: 2000, pro: 10000 }[key], features })]))
    const password_hash = hashPassword(DEMO_PASSWORD)
    insert('users', { email: 'super@atende.example', name: 'Equipe Atende', password_hash, is_super_admin: 1, created_at: ago(60 * 24 * 120) })
    SPACES.forEach((sp, i) => space(sp, plans[sp.plan], password_hash, 110 - i * 25))
  })
}

function space(sp: Space, planId: number, password_hash: string, age: number) {
  const created = ago(60 * 24 * age)
  const t = insert('tenants', { slug: sp.slug, name: sp.name, status: sp.status ?? 'active', plan_id: planId, widget_key: `atw_demo_${sp.slug.replaceAll('-', '_')}`, onboarding: sp.status ? {} : { channels: true, team: true, articles: true, ai: true, widget: true }, trial_ends_at: sp.status === 'trial' ? ago(-60 * 24 * 9) : null, created_at: created, settings: { ...DEFAULT_SETTINGS, widget: { ...DEFAULT_SETTINGS.widget, color: sp.color, greeting: sp.greeting } } })
  const users = sp.members.map(([name, email, role, title]) => {
    const u = get('SELECT id FROM users WHERE email=?', email)?.id ?? insert('users', { email, name, password_hash, last_seen_at: ago(int(5, 2000)), created_at: created })
    insert('memberships', { tenant_id: t, user_id: u, role, title, created_at: created }); return u as number
  })
  const teams = sp.teams.map(([name, emoji, assignment, m]) => { const id = insert('teams', { tenant_id: t, name, emoji, assignment, created_at: created }); m.forEach((x) => run('INSERT INTO team_members VALUES (?,?)', id, users[x])); return id })
  const tags = Object.fromEntries(sp.tags.map(([name, color]) => [name, insert('tags', { tenant_id: t, name, color, created_by: users[0], created_at: created })]))
  const vip = insert('tags', { tenant_id: t, name: 'VIP', color: 'yellow', created_by: users[0], created_at: created })
  const companies = sp.companies.map(([name, domain, plan, size, industry, monthly_spend]) => insert('companies', { tenant_id: t, name, domain, plan, size, industry, monthly_spend, created_at: created }))
  const collections = sp.collections.map(([name, description, icon], position) => insert('collections', { tenant_id: t, name, description, icon, position }))
  const articles = sp.articles.map(([c, title, description, body, audience]) => insert('articles', { tenant_id: t, collection_id: collections[c], title, description, body, status: 'published', audience: audience ?? 'public', author_id: users[0], views: int(40, 900), helpful: int(10, 90), unhelpful: int(0, 9), created_at: created, updated_at: ago(int(1000, 80_000)) }))
  if (articles.length) insert('articles', { tenant_id: t, collection_id: collections[0], title: 'Horário de atendimento em feriados', body: 'Rascunho: confirmar as datas com a equipe.', status: 'draft', author_id: users[0], created_at: ago(3000), updated_at: ago(400) })
  for (const [name, body, actions] of sp.macros) insert('macros', { tenant_id: t, name, body, actions, uses: int(3, 60), created_by: users[0], created_at: created })
  const slas = sp.volume > 50 ? [insert('sla_policies', { tenant_id: t, name: 'Padrão', first_reply_minutes: 60, next_reply_minutes: 240, close_minutes: 2880, created_at: created }), insert('sla_policies', { tenant_id: t, name: 'Prioritário', first_reply_minutes: 15, next_reply_minutes: 60, close_minutes: 480, created_at: created })] : []
  const ticket = insert('ticket_types', { tenant_id: t, name: 'Solicitação do cliente', category: 'customer', emoji: '🎫', description: 'Pedidos que precisam de acompanhamento', created_at: created })
  insert('ticket_types', { tenant_id: t, name: 'Tarefa interna', category: 'backoffice', emoji: '🛠️', description: 'Trabalho de outras áreas', created_at: created })
  update('tenants', { id: t }, { settings: { ...DEFAULT_SETTINGS, widget: { ...DEFAULT_SETTINGS.widget, color: sp.color, greeting: sp.greeting }, ai: { ...DEFAULT_SETTINGS.ai, enabled: sp.articles.length > 0, handoff_team_id: teams[0] ?? null } } })

  const contacts = PEOPLE.slice(0, Math.min(PEOPLE.length, Math.ceil(sp.volume / 4) + 4)).map((name, i) => {
    const co = companies.length && i % 3 === 0 ? i / 3 % companies.length : -1
    const id = insert('contacts', { tenant_id: t, type: i % 4 === 3 ? 'lead' : 'user', name, email: mail(name, co >= 0 ? sp.companies[co][1] : 'correio.example'), phone: `+55 11 9${int(1000, 9999)}-${int(1000, 9999)}`, company_id: co >= 0 ? companies[co] : null, external_id: i % 4 === 3 ? null : `cli_${1000 + i}`, city: one(CITIES), country: 'Brasil', browser: one(['Chrome', 'Safari', 'Firefox', 'Edge']), os: one(['Windows', 'macOS', 'Android', 'iOS']), sessions: int(1, 80), owner_id: i % 5 === 0 ? one(users) : null, created_at: ago(int(2, age * 24) * 60), last_seen_at: ago(int(3, i % 6 === 5 ? 90_000 : 20_000)) })
    if (i % 9 === 0) run('INSERT INTO contact_tags VALUES (?,?)', id, vip)
    return id
  })
  insert('contact_notes', { tenant_id: t, contact_id: contacts[0], user_id: users[0], body: 'Prefere contato por escrito, de manhã.', created_at: ago(9000) })

  for (let n = 0; n < sp.volume; n++) conversation(n)
  // Quem escreveu há pouco também foi visto há pouco.
  run('UPDATE contacts SET last_seen_at=max(coalesce(last_seen_at,\'\'), coalesce((SELECT max(p.created_at) FROM parts p JOIN conversations c ON c.id=p.conversation_id WHERE c.contact_id=contacts.id AND p.author_type=\'contact\'),\'\')) WHERE tenant_id=?', t)
  run('UPDATE contacts SET created_at=min(created_at, coalesce((SELECT min(created_at) FROM conversations WHERE contact_id=contacts.id), created_at)) WHERE tenant_id=?', t)
  function conversation(n: number) {
    const topic = sp.topics[n % sp.topics.length]; const contact = contacts[int(0, contacts.length - 1)]
    const recent = n >= sp.volume - Math.min(22, Math.ceil(sp.volume / 4)); let mins = recent ? int(8, 2600) : int(3000, 60 * 24 * 58)
    // Concentra o volume no horário comercial de Brasília (12h às 21h em UTC).
    if (!recent) { const d = new Date(Date.now() - mins * 60_000); d.setUTCHours(int(11, 21)); mins = Math.max(1500, (Date.now() - +d) / 60_000) }
    const start = ago(mins); const channel = one(['chat', 'chat', 'chat', 'email', 'whatsapp', 'whatsapp', 'instagram'] as const)
    const aiArticle = topic.article !== undefined && !recent && rnd() < 0.6 ? topic.article : -1
    const state = recent ? one(['open', 'open', 'open', 'open', 'snoozed', 'closed'] as const) : rnd() < 0.96 ? 'closed' : 'open'
    const agent = one(users); const assigned = state !== 'open' || rnd() < 0.68
    const upTo = aiArticle >= 0 ? 1 : recent && state === 'open' ? int(1, topic.msgs.length) : topic.msgs.length
    const conv = insert('conversations', { tenant_id: t, number: 1001 + n, contact_id: contact, channel, subject: channel === 'email' ? topic.subject : null, state, priority: rnd() < 0.12 ? 3 : 0, team_id: teams.length && rnd() < 0.8 ? teams[n % teams.length] : null, created_at: start, updated_at: start })
    let at = start, firstReply: string | null = null, waiting: string | null = null
    const part = (type: string, author_type: string, author_id: number | null, body: string, extra: Row = {}) => insert('parts', { tenant_id: t, conversation_id: conv, type, author_type, author_id, body, created_at: at, ...extra })
    for (let i = 0; i < upTo; i++) {
      const byContact = i % 2 === 0
      if (i) at = plus(at, byContact ? int(4, 90) : int(2, 45))
      if (!byContact && i === 1 && assigned) part('event', 'user', agent, '', { event: 'assigned', data: { to: agent } })
      part('comment', byContact ? 'contact' : 'user', byContact ? contact : agent, topic.msgs[i]!)
      if (byContact) waiting ??= at; else { waiting = null; firstReply ??= at }
    }
    if (aiArticle >= 0) {
      at = plus(at, 0.1); part('comment', 'bot', null, sp.articles[aiArticle][3].split('\n\n')[0].replaceAll('**', ''), { data: { ai: true, sources: [{ id: articles[aiArticle], title: sp.articles[aiArticle][1], audience: 'public' }] } })
      at = plus(at, 3); part('comment', 'contact', contact, 'Resolveu, obrigado!'); waiting = null
    }
    if (topic.note && upTo > 1 && rnd() < 0.7) {
      at = plus(at, 2); const other = users[(users.indexOf(agent) + 1) % users.length]; const p = part('note', 'user', agent, `${topic.note} @${sp.members[users.indexOf(other)][0]}`)
      run('INSERT INTO mentions VALUES (?,?,?)', p, conv, other)
    }
    if (rnd() < 0.9 && tags[topic.tag]) run('INSERT INTO conversation_tags VALUES (?,?)', conv, tags[topic.tag])
    let closed: string | null = null
    if (state === 'closed') { at = plus(at, int(3, 200)); closed = at; waiting = null; part('event', aiArticle >= 0 ? 'bot' : 'user', aiArticle >= 0 ? null : agent, '', { event: 'state', data: { from: 'open', to: 'closed' } }) }
    const until = state === 'snoozed' ? ago(-int(120, 4000)) : null
    if (until) { at = plus(at, 5); part('event', 'user', agent, '', { event: 'state', data: { from: 'open', to: 'snoozed', until } }) }
    const sla = slas.length && rnd() < 0.5 ? one(slas) : null; const target = sla === slas[1] ? 15 : 60
    const breached = !!sla && (firstReply ? Date.parse(firstReply) - Date.parse(start) > target * 60_000 : !!waiting && Date.now() - Date.parse(waiting) > target * 60_000)
    const isTicket = !!topic.ticket && rnd() < 0.6
    update('conversations', { id: conv }, {
      assignee_id: aiArticle < 0 && assigned ? agent : null, ai_status: aiArticle >= 0 ? 'resolved' : topic.article !== undefined && rnd() < 0.5 ? 'escalated' : 'none', first_reply_at: firstReply, waiting_since: waiting, closed_at: closed, snoozed_until: until, updated_at: at,
      is_ticket: isTicket, ticket_type_id: isTicket ? ticket : null, ticket_state: isTicket ? (state === 'closed' ? 'resolved' : 'in_progress') : null, sla_id: sla, sla_breached: breached, sla_due_at: sla && waiting && !breached ? new Date(Date.parse(waiting) + target * 60_000).toISOString() : null,
      rating: closed && rnd() < 0.45 ? one([5, 5, 5, 4, 4, 3, 2] as const) : null,
    })
    if (rnd() < 0.6) run('INSERT OR IGNORE INTO conversation_reads VALUES (?,?,?)', conv, users[0], now())
  }

  if (sp.volume > 50) {
    insert('views', { tenant_id: t, name: 'WhatsApp e Instagram', filters: { channel: ['whatsapp', 'instagram'] }, created_by: users[0], created_at: created })
    insert('views', { tenant_id: t, name: 'Prioridade alta', filters: { priority: true }, created_by: users[0], created_at: created })
    const st = (i: number, type: string, x: Row = {}) => ({ id: `s${i}`, type, ...x })
    const wf = (name: string, trigger: string, status: string, position: number, steps: Row[], extra: Row = {}) => insert('workflows', { tenant_id: t, name, trigger, status, position, steps: JSON.stringify(steps), runs: status === 'live' ? int(40, 400) : 0, created_at: created, updated_at: ago(int(500, 9000)), ...extra })
    wf('Triagem com Agente IA', 'first_message', 'live', 0, [st(1, 'sla', { sla_id: slas[0] }), st(2, 'branch', { field: 'message', value: 'urgente,reclamação,procon', then: [st(3, 'priority'), st(4, 'assign_team', { team_id: teams[0] }), st(5, 'message', { body: 'Entendi a urgência, {{nome}}. Uma pessoa da equipe já vai te atender.' })], else: [st(6, 'ai_answer')] })], { channels: JSON.stringify(['chat']) })
    wf('Priorizar avaliações baixas', 'rated', 'live', 1, [st(1, 'branch', { field: 'rating', value: '1,2', then: [st(2, 'priority'), st(3, 'note', { body: 'Avaliação baixa. Vale um contato da liderança.' })], else: [] })])
    wf('Lembrete após resposta', 'agent_reply', 'draft', 2, [st(1, 'wait', { minutes: 1440 }), st(2, 'message', { body: 'Oi, {{nome}}! Conseguiu ver nossa última mensagem?' })])
    const live = insert('campaigns', { tenant_id: t, name: 'Boas-vindas a novos visitantes', type: 'chat', status: 'live', subject: 'Boas-vindas', body: 'Oi, {{nome}}! 👋 Se tiver qualquer dúvida, é só responder por aqui.', audience: 'new', created_by: users[0], created_at: created, updated_at: ago(8000) })
    contacts.slice(0, 18).forEach((c, i) => insert('campaign_deliveries', { campaign_id: live, contact_id: c, sent_at: ago(9000 + i * 300), opened_at: i % 3 ? ago(8900 + i * 300) : null, replied_at: i % 5 === 1 ? ago(8800 + i * 300) : null }))
    insert('campaigns', { tenant_id: t, name: 'Novidades do mês', type: 'news', status: 'live', subject: 'Atendimento agora também no sábado', body: 'A partir deste mês, nossa equipe responde pelo chat aos sábados, das 9h às 13h.', audience: 'all', created_by: users[0], created_at: created, updated_at: ago(5000) })
    insert('campaigns', { tenant_id: t, name: 'Reativar clientes inativos', type: 'email', status: 'draft', subject: 'Sentimos sua falta', body: 'Oi, {{nome}}! Faz um tempo que você não aparece. Podemos ajudar em algo?', audience: 'users', created_by: users[0], created_at: ago(4000), updated_at: ago(900) })
    for (const key of ['email', 'whatsapp', 'instagram']) run('INSERT INTO integrations VALUES (?,?,1,?)', t, key, '{}')
    const monday = new Date(); monday.setHours(0, 0, 0, 0); monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7)
    for (let d = 0; d < 5; d++) users.forEach((u, i) => { const at = (h: number) => new Date(+monday + d * 864e5 + h * 36e5).toISOString(); const h = 8 + i; insert('shifts', { tenant_id: t, user_id: u, activity: one(['chat', 'email']), starts_at: at(h), ends_at: at(h + 4) }); insert('shifts', { tenant_id: t, user_id: u, activity: 'break', starts_at: at(h + 4), ends_at: at(h + 5) }); insert('shifts', { tenant_id: t, user_id: u, activity: d === 2 && i === 0 ? 'training' : 'chat', starts_at: at(h + 5), ends_at: at(h + 8) }) })
  }
  insert('audit_logs', { tenant_id: t, actor: 'Sistema', action: 'tenant.created', target: sp.name, created_at: created })
  if (sp.status === 'suspended') insert('audit_logs', { tenant_id: t, actor: 'Equipe Atende', action: 'tenant.suspended', target: sp.name, meta: { motivo: 'Pagamento em atraso' }, created_at: ago(6000) })
}
