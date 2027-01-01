# Fluxos funcionais

## Ciclo de vida da conversa

```
criação ──► open ──► snoozed ──(prazo ou nova mensagem)──► open
              │                                              ▲
              └──► closed ──(cliente responde / reabrir)─────┘
```

| Ação | Efeito observado |
|---|---|
| Abrir | `mark_as_read`; carrega stream, tickets vinculados, seguidores e copiloto |
| Nota interna (`N`) | Composer fica amarelo; parte do tipo 3 no stream; prévia da lista ganha barra amarela |
| Responder (`R`) | Mensagem pública; exibe o canal ao lado do modo |
| Adiar (`Z`) | Modal com Hoje mais tarde, Amanhã, Segunda, Uma semana, Um mês, Personalizado; aceita texto livre ("1 hora"). `state=snoozed`, evento no stream, sai da contagem de abertas, toast com **Desfazer** |
| Fechar (`Ctrl Shift Y`) | Botão primário preto no cabeçalho |
| Reabrir (`Ctrl Shift O`) | Volta para open |
| Atribuir (`A`) | Titular e inbox de equipe são campos independentes |
| Prioridade (`P`), ticket, participantes, mesclar, exportar | Menu "Mais opções" |

Mudanças chegam em tempo real: após a nota, o cliente refaz a lista com os motivos `pinned_conversation_event` e `inbox_contents_changed_event`.

**Painel de detalhes:** Titular, Inbox de equipe; Links (rastreador, back-office, conversas paralelas); Atributos (título de IA, ID, criado, empresa, marca, assunto, seguidores, CX Score); dados do usuário; conversas recentes; notas; tags.

**Copiloto:** aba ao lado de Detalhes; responde com base no conhecimento, inclusive artigos internos. As conversas com ele são privadas do agente.

## Paleta de comandos (`Ctrl K`)

Navegar até; Escrever resposta `R`; Usar macro `#`; Copiloto `Ctrl /`; Redigir com IA `Ctrl J`; Acionar workflow `W`; Pesquisar `Ctrl P`; Mesclar `Ctrl Shift M`; Converter em ticket; Fechar; Adiar; Anexo; Imagem; Atribuir; Prioridade `P`; Ir para `G`; Modo escuro; Nova conversa `C`; Layout `L`; Tags; Macros; Atalhos `?`; Participantes; Emoji `:`; GIF.

Navegação: `J`/`K` próxima/anterior; `Ctrl ↑/↓` topo/fundo; `Shift S` muda estado; `T` marca pessoa; `Shift T` marca mensagem; `Ctrl Shift Z` adia até amanhã.

## Workflows

Gatilhos agrupados em: Início da conversa, Durante a conversa, Processo interno, Voltado para o cliente, Somente ticket.

- Início: visita página; clica em elemento; abre nova conversa; **envia a primeira mensagem**; fluxo reutilizável.
- Durante: cliente envia mensagem; membro envia mensagem; estado alterado; classificação recebida; atribuição de equipe alterada; cliente não responde.
- Interno: também membro não responde e comentário adicionado.

Editor: canvas com cartão de gatilho (canais, público, agendamento) ligado a caminhos de etapas. Barra inferior com lista de caminhos, zoom, mão e organização. Estados: rascunho e ativo; "Ativar" fica desabilitado até o fluxo estar completo. Etapas vistas: agente de IA responde, tempo de resposta, coletar dados, mensagem, marcar conversa.

## Contatos

Segmentos à esquerda; filtros por atributo como pílulas; tabela com colunas configuráveis (nome, visto por último, tipo, primeira visita, cadastro, sessões, cidade); ações em massa (mensagem, tag); visão de mapa. O perfil tem três colunas: detalhes e notas, atividade, eventos e conteúdo recentes.

## Relatórios

Faixa de filtros (período, filtros, fuso), linha de KPIs com variação contra o período anterior e gráficos: novas conversas por tempo e canal, respostas, encerradas × reabertas, abertas e pausadas, distribuição horária. Cada cartão tem Detalhar e menu.

## Widget de chat

Lançador circular de 48 px no canto inferior direito, painel de cerca de 400 px. Abas: Início, Mensagens, Ajuda, Notícias, Tarefas. A conversa mostra o agente, texto de expectativa de resposta, compositor com anexo, emoji, GIF e voz. A configuração inclui conteúdo, aparência, prévia ao vivo, visitantes × usuários e tema claro/escuro.

## Onboarding e estados vazios

Boas-vindas com teste de 14 dias → Operador inicia o chat "Getting started" ou o usuário opta por checklist. Módulos vazios trazem um banner com título, texto, ação e ilustração, dispensável. Listas vazias usam ícone de linha + frase curta. Conversas `[Demo]` pré-criadas mostram cada canal.
