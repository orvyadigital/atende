# Modelo de dados

## Conversa (formato observado)

`GET /ember/inbox/conversations/:id` — apenas nomes de campos, sem dados:

- Identidade: `id`, `title`, `company_id`, `brand_name`, `help_center_id`, `external_reference`
- Estado: `state` (`open|snoozed|closed`), `priority`, `snoozed_until`, `waiting_since`, `next_breach_time`, `merged_into_conversation_id`
- Pessoas: `user_summary`, `participant_summaries[]`, `admin_assignee`, `team_assignee`, `handovered_to`, `ai_agent_identity`
- Canal: `channel{initial,current}`, `can_reply_to_user`, `is_inbound_conversation`
- Ticket: `ticket_type`, `ticket_state`, `ticket_custom_state_id`, `ticket_id`, `ticket_category`, `linked_customer_ticket_ids`
- Marcação: `attributes[{descriptor,value}]`, `taggings`, `conversation_sla_states`
- Leitura: `last_seen_by_user_at`, `last_seen_by_admin_at`
- Conteúdo: `renderable_parts[]`

### Partes do stream

Toda mudança vira uma parte ordenada, com `renderable_type` numérico e `renderable_data`:

| Tipo | Significado (deduzido dos campos) |
|---|---|
| 3 | Nota ou comentário de membro (`admin_summary`, `blocks`, `uploads`, `edited_at`) |
| 5 | Atribuição (`assigned_to`, `assigned_from`, `assigning_entity`) |
| 6 | Mudança de estado (`change`, `reason`, `changed_by_entity`) |
| 12 | E-mail do cliente (`channel`, `subject`, `blocks`, `inbound_email`) |
| 14 | Atributo alterado (`attribute_summary`, `value`, `source`) |
| 84 | Contexto de empresa |

## Endpoints observados

`/ember/inbox/conversations` (lista com `inbox_type`, `count`, `sort_field`, `sort_direction` e seleção de campos), `/:id`, `/:id/stream`, `/:id/mark_as_read`, `/:id/list_linked_tickets`, `/for_user`, `/ember/inbox/inboxes`, `/inbox_folders`, `/sidebar_sections`, `/ticket_custom_states`, `/smart_replies`, `/copilot`, `/away_status_reasons`, `/admins/team_memberships`, `/ember/conversation_attributes/descriptors`, `/ember/user_presence.json`, `/ember/app_conversation_capacity_limits`, `/ember/nexus_config` (configuração do canal em tempo real), `/teammate_app/attributes`, `/teammate_app/inbox/conversations/:id/followers`.

## Entidades e equivalentes no Atende

```mermaid
erDiagram
  TENANT ||--o{ MEMBERSHIP : possui
  USER ||--o{ MEMBERSHIP : participa
  PLAN ||--o{ TENANT : limita
  TENANT ||--o{ TEAM : possui
  TEAM }o--o{ USER : agrupa
  TENANT ||--o{ COMPANY : possui
  COMPANY ||--o{ CONTACT : emprega
  CONTACT ||--o{ CONVERSATION : inicia
  CONVERSATION ||--o{ PART : contem
  CONVERSATION }o--o{ TAG : marcada
  CONVERSATION }o--o| SLA_POLICY : segue
  TENANT ||--o{ MACRO : possui
  TENANT ||--o{ WORKFLOW : possui
  WORKFLOW ||--o{ WORKFLOW_RUN : executa
  TENANT ||--o{ COLLECTION : organiza
  COLLECTION ||--o{ ARTICLE : contem
  TENANT ||--o{ CAMPAIGN : envia
  TENANT ||--o{ WEBHOOK : notifica
```

| Intercom | Atende (tabela) |
|---|---|
| App / Workspace | `tenants` |
| Admin / Teammate | `users` + `memberships` |
| Team inbox | `teams`, `team_members` |
| User / Lead | `contacts` (`type`) |
| Company | `companies` |
| Conversation / Ticket | `conversations` (`is_ticket`, `ticket_state`) |
| Conversation part | `parts` (`comment`, `note`, `event`) |
| Tag, Macro, SLA, View | `tags`, `macros`, `sla_policies`, `views` |
| Workflow | `workflows`, `workflow_runs` |
| Article, Collection | `articles`, `collections` |
| Outbound message | `campaigns` |
| Webhook, access token | `webhooks`, `api_tokens` |

Canais do produto original: Messenger, e-mail, telefone, WhatsApp, SMS, Slack, Discord, Telegram, Microsoft Teams, Instagram e Facebook.
