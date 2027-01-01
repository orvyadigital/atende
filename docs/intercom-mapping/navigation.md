# Arquitetura de informação e navegação

## Casca do aplicativo

Três níveis, da esquerda para a direita:

1. **Navegação principal** (196 px, fixável/recolhível): módulos no topo, utilitários no rodapé.
2. **Navegação do módulo** (cerca de 230 px): título do módulo, botão de criar e lista de seções.
3. **Área de trabalho**: um ou mais painéis brancos com cantos arredondados sobre o fundo `#eff0eb`, com 8 px de respiro.

## Navegação principal

| Módulo | Rota | Papel |
|---|---|---|
| Início | `/getting-started` | Checklist de ativação |
| Operador | `/operator` | Assistente de IA da conta: chats, rotinas, artefatos, personalização |
| Inbox | `/inbox` | Atendimento |
| Agente de IA | `/automation/fin-ai-agent/*` | Treinar, testar, implantar, analisar; workflows |
| Conhecimento | `/knowledge-hub/*` | Fontes, conteúdo, central de ajuda |
| Relatórios | `/reports/*` | Painéis e métricas |
| Saídas | `/outbound/*` | Mensagens proativas e séries |
| Contatos | `/users/*` | Pessoas, empresas, conversas |
| Força de Trabalho | `/workforce` | Escalas, previsão, desempenho |

Rodapé: Pesquisar (`Ctrl K`), indicações, atalho para o Messenger, convidar equipe, Configurações, Perfil.

**Menu do usuário:** status (modo ausente, canais), área de trabalho (troca de workspace), tema, idioma, ajuda, indicação, sair.

## Inbox

- **Fixas:** Pesquisar, Sua caixa de entrada, Menções, Criado por você, Tudo, Não atribuído, Spam, Painel. Cada uma exibe a contagem de abertas.
- **Seção do agente de IA:** Todas, Resolvido, Necessita de contribuição, Escalonamento e transferência, Pendente, Spam.
- **Inboxes de equipe** e **Visões** personalizadas (filtros salvos).
- Rodapé: Gerenciar.
- Rotas: `/inbox/admin/:id`, `/inbox/shared/{mentions,created_by_you,all,unassigned}`, `/inbox/team/:id` _(inferido)_, `/inbox/view/:id`, `/dashboard`, `/inbox/search`. O sufixo `/conversation/:id` abre a conversa e `?view=List|Table` alterna o layout.

## Demais módulos

| Módulo | Seções |
|---|---|
| Agente de IA | Primeiros passos; Operador; Treinar; Teste; Implantar (Conversa, E-mail, Voz); Análise; Configurações; Changelog; Workflows; Automações simples; Studio |
| Conhecimento | Fontes (Todas, Agente de IA, Copiloto, Central de ajuda); Conteúdo (Artigos: snippets, públicos, internos, documentos); Central de ajuda |
| Relatórios | Informações de IA; Visão geral; Todos (28 prontos); Seus; Favoritos; Tópicos; Filtros salvos; Métricas personalizadas; Exportação; Programações; pastas IA e automação, Suporte ao vivo, Proativo |
| Saídas | Mensagens; Séries; Configurações; modelos de chat, e-mail e tour |
| Contatos | Pessoas (All users, All leads, Active, New); Empresas; Conversas |
| Força de Trabalho | Minha programação; Pessoal; Previsão; Desempenho; Configurar (fluxos, tipos de atividade, calendário, modelos) |

## Configurações (57 páginas)

| Grupo | Páginas |
|---|---|
| Área de trabalho | Geral, Membros da equipe, Proprietários, Horário de expediente, Indicações, Marcas, Segurança, Multilíngue |
| Assinatura | Faturamento, Utilização |
| Canais | Todos, Messenger, E-mail, Telefone, WhatsApp, Switch, Slack, Discord, Telegram, Microsoft Teams, Agentes pessoais, SMS, Canais sociais |
| Inbox | Inboxes da equipe, Atribuições, Macros, Personalizações, Tickets, SLAs |
| IA e automação | Agente de IA, Públicos, Voz, IA da Inbox, Automação |
| Integrações | App Store, Conectores de dados, Conexões, API do agente, Central do desenvolvedor |
| Dados | Tags, Pessoas, Empresas, Conversas, Objetos personalizados, Importações e exportações, Tópicos |
| Central de ajuda | Centrais existentes, Todas as centrais |
| Saída | Inscrições, Feeds de notícias, Rótulos, Personalização, Modelos de e-mail |
| Pessoal | Detalhes, Segurança da conta, Notificações, Visível para você, Tokens de API, Acesso à conta, Multilíngue, Atalhos |

Abas relevantes: **Membros** (Membros, Convidado, Funções, SCIM, Registros de atividade); **Messenger** (Widget, Destaque, SDKs, Conversas, Geral, Instalar, Segurança); **Atribuições** (Geral, Volume de trabalho, Atribuição de membro); **Macros** (Macros, Pastas, Utilização); **Tickets** (Tipos, Estados, Portal do cliente).

Permissões: a tabela de membros mostra status, lugar (assento), acesso ao Copiloto, permissão ("Acesso completo") e 2FA. Papéis personalizados ficam na aba Funções.
