# Arquitetura do Atende

## Multi-tenant

Banco único com coluna `tenant_id` em toda tabela operacional. O `tenant_id` **nunca** vem do cliente: sai da sessão do agente, da chave do widget ou do token de API. As rotas filtram por ele, e um ID de outro tenant devolve 404. Os testes em `tests/` cobrem esse isolamento.

Um usuário global pode participar de vários tenants (`memberships`) e trocar pelo menu do usuário.

| Papel | Alcance |
|---|---|
| Super Admin | `/admin`; acessa qualquer tenant por *impersonate*, com aviso na tela e registro em auditoria |
| Tenant Admin | Tudo do tenant, inclusive configurações e membros |
| Agent | Inbox, contatos, conhecimento, relatórios; não altera configurações |

Suspender um tenant bloqueia login dos membros, widget, central de ajuda e API na requisição seguinte.

## Console Admin

Dashboard, contas (criar, editar, plano, limites, flags, suspender, impersonar), usuários (criar, papéis, redefinir acesso), planos, integrações da plataforma (ver [integracoes.md](../modulos/integracoes.md)), onboarding, auditoria e status do sistema.

## Planos, limites e flags

O limite de assentos vale na criação de membros; o de conversas é mensal e aparece no Console. As flags `workflows`, `ai_agent`, `outbound`, `workforce`, `api` e `sla` vêm do plano e podem ser sobrescritas por tenant. São verificadas no servidor.

## Tempo real

SSE por tenant para agentes e por conversa para o widget. Um agendador interno acorda conversas adiadas, retoma workflows em espera e marca SLA estourado.
