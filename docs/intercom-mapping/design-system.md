# Design system observado

Valores lidos de `getComputedStyle` e das variáveis CSS em `:root`, tema claro, viewport 1536 × 639. Lista completa em [tokens.json](tokens.json).

## Cor

| Papel | Valor | Uso |
|---|---|---|
| Fundo do app | `#eff0eb` | Atrás dos painéis |
| Módulo / sutil | `#ffffff` / `#fbfbf9` | Conversa / listas e navegação do módulo |
| Texto | `#1a1a1a`, muted `#646462`, disabled `#81817e` | |
| Link | `#165fc6` | |
| Container neutro | `#f8f8f7`, ênfase `#f0f1ef` | Botões secundários, balões do cliente |
| Borda | `#e9eae6`, ênfase `#c6c9c0` | |
| Preenchimento neutro | `#222222`, hover `#525251` | Botão primário |
| Acento | `#ed621d`, hover `#de5612`, texto `#e35712` | Aba ativa, seleção, foco |
| Nota interna | `#feeeb9` / `#fee79a` | Composer e balão de nota |
| Sucesso / erro / upgrade | `#158613` / `#df2020` / `#5f4db2` | |
| Véu de modal | `#0000004d` | |

| Status | Tratamento |
|---|---|
| Aberto | Neutro, peso forte se não lido |
| Adiado | Ícone de lua |
| Fechado | Texto muted |
| Aguardando / SLA próximo | Pílula amarela |
| SLA estourado | Pílula vermelha |

## Tipografia

Inter variável (interface), JetBrains Mono (números de KPI), serifada exclusiva em telas de boas-vindas.

| Papel | Tamanho / linha / peso |
|---|---|
| Título de painel | 20 / 24 / 600, tracking −0,4 px |
| Corpo | 14 / 20 / 400 |
| Navegação e abas | 14 / 20 / 600 |
| Item de inbox | 13 / 19,5 / 600 |
| Metadados | 12–13 / 16 / 400 |

## Medidas

| Elemento | Valor |
|---|---|
| Navegação principal | 196 px, item 32 px, raio 8 |
| Navegação do módulo | 230–236 px, item 32 px, padding 12 |
| Lista de conversas | 370 px, linha 64 px, raio 12, padding 12 |
| Painel de detalhes | cerca de 300 px |
| Cabeçalho de painel | 64 px |
| Espaço entre módulos e borda | 8 px |
| Botão de ícone | 32 px, circular |
| Aba | 42 px, sublinhado 1,6 px em acento |

Raios: 4, 8, 12, 16 e pílula. Sombras, todas em `#14141426`: `0 1px 4px`, `0 4px 8px`, `0 8px 16px`; e `0 16px 32px #14141433`.

Lista, conversa e detalhes têm divisórias arrastáveis (`role="separator"`). Menu e detalhes podem ser recolhidos.

## Componentes

- **Botões:** pílula; primário preto, secundário cinza claro, destrutivo rosa com texto vermelho, upgrade roxo.
- **Item ativo:** fundo branco, borda de 1 px e sombra leve. Nunca cor chapada.
- **Avatares:** círculo com inicial em 8 cores (`avatar-*`), ponto verde de presença.
- **Modal de comandos:** 600 × 480 px, busca no topo, lista, rodapé com dicas de teclado.
- **Drawer:** desliza da direita (gatilho de workflow).
- **Toast:** canto inferior esquerdo, verde claro, com Desfazer e fechar.
- **Tooltip:** branco, com teclas em `kbd`.
- **Tabela:** cabeçalho muted com ordenação, linhas de 50 px separadas por borda.
- **Carregamento:** painel vazio e indicador circular. Skeletons não apareceram nas telas visitadas.

## Movimento

Cores: 150 ms `cubic-bezier(.4,0,.2,1)`. Largura da navegação: 75 ms.
