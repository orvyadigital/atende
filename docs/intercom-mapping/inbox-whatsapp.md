# Inbox com WhatsApp

Observado em 31/12/2026, na conta de teste, com a conversa de demonstração do WhatsApp. Só navegação e abertura de menus: nenhuma mensagem foi enviada e nada foi alterado. A conta não tem um número de WhatsApp conectado, então a lista de modelos e o envio real não puderam ser vistos.

## O que foi observado

| Área | Comportamento |
|---|---|
| Lista | Ao passar o mouse, o avatar vira caixa de seleção e surgem **Fechar** e **⋯** antes do horário. O menu tem Adiar, Atribuir e Prioridade (Urgente, Alto, Médio, Baixo, Sem prioridade) |
| Mensagem | Ao passar o mouse, aparece uma barra branca arredondada na borda inferior direita do balão: ⋯, Copiar, Marcar mensagem e Fixar. Botões de 24 px, barra de 30 px, sombra leve |
| Menu da mensagem | Procurar ações, Acionar conector de dados, Adicionar marcação, Copiar link, Excluir |
| Rodapé do balão | Ícone do canal antes do horário |
| Compositor | O seletor mostra o canal com o ícone (**WhatsApp**, `R`) e **Comentário** (`N`). Ao lado, em cinza, o nome da origem |
| Prazo de 24 horas | No lugar do texto, um aviso cinza (raio de 12 px, 16 px de respiro) explica o limite, com **Saiba mais** e **Escolha o modelo** |
| Escolha do modelo | Janela "Inserir modelo do WhatsApp", com navegação por setas, Enter e Esc |
| Cabeçalho | Prioridade, IA, ⋯, ticket, adiar e fechar. Prioridade abre uma lista com busca |
| Menu da conversa | Mesclar, Nova conversa, Exportar como texto e PDF, Exibir eventos, horários no fuso do cliente, Recolher mensagens do bot |
| Menu lateral | Visões prontas por canal: Messenger, Email, WhatsApp & Social, Phone & SMS, Tickets |

## O que foi trazido para o Atende

| Recurso | Onde |
|---|---|
| Ações rápidas na lista e seleção no lugar do avatar | `ConvRow`, em `Inbox.tsx` |
| Barra da mensagem: mais ações, copiar, marcar e fixar | `PartTools`, em `Thread.tsx` |
| Copiar link, com destaque da mensagem ao abrir | `?m=<id>` na rota da conversa |
| Mensagens fixadas no topo da conversa | `.pins`; coluna `parts.pinned_at` |
| Tag em mensagem, que também entra na conversa | tabela `part_tags` |
| Excluir mensagem, com cancelamento se ainda estiver na fila | `services/parts.ts` |
| Prioridade em cinco níveis | `conversations.priority`, de 0 a 4 |
| Seletor de canal com ícone e aviso de 24 horas | `Composer` |
| Escolha de modelo com busca, teclado e prévia | `TemplateModal`, em `WhatsApp.tsx` |
| Caixas por canal | menu **Canais** da Inbox |

## O que é diferente, de propósito

- Excluir mensagem de outra pessoa é só para administradores. O Atende avisa que, no WhatsApp e no e-mail, o cliente continua com a cópia dele.
- Cada canal tem a própria caixa. O original junta WhatsApp e redes sociais.
- Ficaram de fora: conector de dados, avaliações de QA e horários no fuso do cliente, que dependem de recursos que o Atende não tem.
