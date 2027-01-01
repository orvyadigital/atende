# Atende

Plataforma de atendimento multi-tenant: Inbox em tempo real, Agente IA, workflows, base de conhecimento, relatórios, mensagens proativas, widget de chat e Console Admin.

## Rodar

Requer Node.js 24 ou mais novo. Não precisa de Docker nem de banco externo.

```powershell
npm install; npm run build; npm start
```

Na primeira vez, o banco é criado em `data/atende.db` já com dados de demonstração.

| Endereço | O quê |
|---|---|
| http://localhost:3000 | App |
| http://localhost:3000/admin | Console Admin |
| http://localhost:3000/demo/orvalho-cafe | Site de exemplo com o widget |
| http://localhost:3000/help/orvalho-cafe | Central de ajuda pública |

## Acessos de demonstração

Senha de todos: `atende-demo-2027` (definida em `server/seed.ts`).

| E-mail | Papel |
|---|---|
| super@atende.example | Super Admin |
| beatriz@orvalho.example | Administradora da Orvalho Café; também agente na Nimbus Contábil |
| rafael@orvalho.example | Agente da Orvalho Café |
| thiago@nimbus.example | Administrador da Nimbus Contábil |
| juliana@vitta.example | Administradora da Clínica Vitta (plano Essencial, em teste) |

**Antes de publicar:** use `SEED=0` ou troque a senha com `DEMO_PASSWORD`, sirva por HTTPS e ligue `COOKIE_SECURE=1`. Guarde `data/secret.key` em um backup separado do banco, ou defina `ATENDE_SECRET_KEY`: é o que abre as credenciais das integrações.

## IA generativa

O Agente IA, o Copiloto, o Operador e a revisão de texto usam o Claude (`claude-opus-5-6`). Para conectar, abra **Console Admin > Integrações > Anthropic**, cole a chave da API, teste e salve. Vale na hora, sem reiniciar. O passo a passo da chave e o modelo para novas integrações estão em [docs/modulos/integracoes.md](docs/modulos/integracoes.md).

Também dá para conectar pela máquina, sem o Console:

```
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

A chave pode ficar em um arquivo `.env` (veja `.env.example`), que não vai para o git. Se houver uma chave salva no Console, ela vale mais.

- **Sem conexão, em caso de falha ou no limite do mês**, a busca por palavras responde no lugar.
- **Privacidade:** as conversas, os artigos liberados e, no Operador, os números da operação são enviados à Anthropic. O Claude Opus 5.6 exige retenção de dados por 30 dias. Cada conta pode desligar em Agente IA > Implantar.
- **Artigos internos** só entram nos pedidos do Copiloto e do Operador, nunca nas respostas ao cliente.
- **Custo:** cada plano tem um limite mensal de usos, ajustável por conta no Console, que também mostra tokens e custo estimado.

## Comandos

| Comando | Faz |
|---|---|
| `npm run dev` | API com recarga e Vite em http://localhost:5173 |
| `npm test` | Testes de isolamento, papéis, conversas, automação, integrações, e-mail, WhatsApp e API |
| `npm run db:migrate` | Aplica migrations pendentes |
| `npm run db:reset` | **Apaga tudo**, inclusive as credenciais das integrações, e recria os dados de demonstração (pare o servidor antes) |

## Estrutura

```
server/
  app.ts, index.ts     Fastify, segurança, arquivos estáticos, agendador
  migrations/          Esquema SQL versionado
  lib/                 Sessão e papéis, tempo real (SSE), validação, cofre de credenciais
  services/            Conversas, automação, IA (llm.ts), busca de conhecimento, webhooks
    integrations/      Integrações da plataforma: contrato, catálogo e uma por arquivo
  routes/              Uma rota por módulo; admin.ts e integrations.ts são o Console
  seed.ts              Dados de demonstração
client/
  src/pages/           Telas do app, Console e central de ajuda
  src/components/      Casca, gráficos e componentes base
  src/brands/          Logotipos oficiais das integrações
  src/widget.tsx       Interface do widget (roda em iframe)
  public/widget.js     Código que o cliente instala no site
tests/                 Testes de API com banco em memória
docs/intercom-mapping/ Mapeamento, tokens e arquitetura
docs/modulos/          Como cada módulo funciona
```

## API

Crie um token em Configurações > Tokens de API e envie em `Authorization: Bearer`.

- `GET|POST /api/v1/contacts`
- `GET /api/v1/conversations`
- `POST /api/v1/messages` com `email`, `name`, `channel`, `subject`, `body` e, para continuar uma conversa, `conversation_id`

## Limites atuais

- **E-mail:** envia e recebe depois de conectado em **Console Admin > Integrações > Hostinger Mail**, com uma caixa por conta. Passo a passo em [docs/modulos/integracoes.md](docs/modulos/integracoes.md). Campanhas por e-mail ainda não são enviadas.
- **WhatsApp:** por QR Code (servidor WAHA), Coexistência ou Cloud API. O Super Admin ativa no Console, e cada conta conecta os números em Configurações > WhatsApp. A API oficial exige endereço público com HTTPS. Grupos, reações e campanhas ficam de fora.
- **Outros canais externos** (Instagram, telefone): entram pela API. Não há conexão direta com fornecedores, então as respostas nesses canais ficam no Atende e não chegam ao cliente. Webhooks permitem fazer essa ponte.
- **O Agente IA não executa ações** nem consulta pedidos ou contas: ele explica pelo conteúdo da base ou transfere.
- **Cobrança:** planos e limites são aplicados, mas não há pagamento.
- **SQLite** atende um servidor só. Para várias instâncias, migre para PostgreSQL e troque o SSE em memória por um barramento.
