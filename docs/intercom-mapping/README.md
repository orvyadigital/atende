# Mapeamento funcional: Intercom → Atende

Levantamento feito em 31/12/2026 numa conta de teste, por navegação real no Chrome, estilos computados e inspeção de rede.

| Arquivo | Conteúdo |
|---|---|
| [navigation.md](navigation.md) | Rotas, menus, módulos e configurações |
| [design-system.md](design-system.md) | Cores, tipografia, medidas, componentes e UX |
| [tokens.json](tokens.json) | Os mesmos tokens em formato legível por máquina |
| [flows.md](flows.md) | Ciclo de vida da conversa, workflows, atalhos e fluxos |
| [data-model.md](data-model.md) | Entidades, relacionamentos e endpoints observados |
| [inbox-whatsapp.md](inbox-whatsapp.md) | Inbox com WhatsApp: o que foi observado e o que foi trazido |
| [rebranding.md](rebranding.md) | O que muda de nome e o que não foi copiado |
| [atende-architecture.md](atende-architecture.md) | Multi-tenant, RBAC e Console Admin do Atende |

## Cobertura e limites

- **Observado diretamente:** Inbox (lista, tabela, conversa, detalhes, copiloto, paleta de comandos), Contatos, Conhecimento, Relatórios, Saídas, Agente de IA, Workflows (gatilhos e editor), Força de Trabalho, índice completo de Configurações e o widget de chat.
- **Observado só pela tela inicial:** Séries, SCIM, faturamento, objetos personalizados, conectores de dados, voz e canais sociais. O escopo vem dos rótulos e descrições do menu.
- **Bloqueado pelo plano de teste:** SLAs e Painel em tempo real mostram uma tela de upgrade. O comportamento deles no Atende é projeto próprio.
- **Inferido:** tudo que está marcado como _(inferido)_. O mapeamento não cobre 100% dos modais e validações do produto.
- **Resíduos na conta de teste:** uma nota interna ("Nota interna de teste") e um adiamento até o dia seguinte na conversa de demonstração "Email", e um workflow em rascunho sem título.
