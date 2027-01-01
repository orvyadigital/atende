# Integrações

O Atende tem dois níveis de integração, e cada um tem a sua tela:

| Tela | Quem configura | Vale para | Tabela |
|---|---|---|---|
| Console Admin > Integrações | Super Admin | Todas as contas | `platform_integrations` |
| Configurações > Canais e integrações | Administrador da conta | Só aquela conta | `integrations` |

Este documento trata do primeiro. Hoje há cinco integrações: **Anthropic** (IA), **Hostinger Mail** (e-mail) e três formas de conectar o **WhatsApp**.

## Estados

| Estado | Significa |
|---|---|
| Não conectada | Não há credencial no Console nem no servidor |
| Conectada | A última verificação ou o último uso deu certo |
| Requer atenção | Há credencial, mas algo impede o uso. A página explica o motivo |
| Pausada | O Super Admin desligou. A credencial continua salva |

O uso real também muda o estado. Uma chave revogada vira aviso na primeira falha, e três falhas seguidas de qualquer tipo também. Depois de uma queda do serviço, a conexão volta sozinha em até um minuto.

## Credenciais

- Ficam cifradas no banco (AES-256-GCM). A chave mestra fica fora dele, em `data/secret.key` ou na variável `ATENDE_SECRET_KEY`.
- Depois de salvas, a tela só mostra o começo e o fim. Elas não aparecem em respostas da API nem na auditoria.
- Salvar sempre testa antes. Uma credencial recusada não é salva, e a anterior continua valendo. Queda do serviço ou falta de crédito não impedem de salvar: a integração fica em "Requer atenção".
- A credencial do Console vale mais que a do servidor. Ao removê-la, volta a valer a do servidor, se houver.

**Backup:** guarde `data/secret.key` separado do banco. Sem ele, as credenciais salvas não abrem e precisam ser coladas de novo.

## Anthropic

1. Abra [API keys](https://platform.claude.com/keys/api-keys) no Claude Console e clique em **Create key**.
2. Em **Scope**, escolha um workspace. Chaves com escopo **Organization** são recusadas, porque exigem um cabeçalho que o Atende não envia.
3. Em **Linked account**, prefira uma conta de serviço: a chave não para de funcionar quando alguém sai da empresa.
4. Se definir validade em **Expires**, anote a data. A chave vencida passa a ser recusada e precisa ser trocada.
5. No Atende, abra Console Admin > Integrações > Anthropic, cole a chave, teste e salve.

O teste confere a chave, o modelo e uma resposta curta, no mesmo formato de pedido que o app usa. Custa menos de US$ 0,01.

## Hostinger Mail

É o canal de e-mail, pela [Mail API da Hostinger](https://docs.hostinger.com/emails/mail-api). O que a equipe, as automações e o Agente IA respondem em conversas do canal **E-mail** chega ao cliente, e a resposta dele volta para a mesma conversa. Notas internas nunca saem.

### Conectar

1. No hPanel, abra **E-mails**, o domínio e **Agentic Mail > API access**. Crie um token com as ações SMTP/IMAP, para todas as caixas ou só as que o Atende vai usar. Ele aparece uma vez só. O token da API geral da Hostinger não funciona aqui.
2. No Atende, abra Console Admin > Integrações > Hostinger Mail, cole o token, teste e salve.
3. Na mesma página, em **Caixas e contas**, escolha qual conta atende cada caixa. Sem isso, nada é enviado nem recebido.

Cada conta usa uma caixa, e cada caixa atende uma conta. O token alcança só as caixas de um domínio: contas com e-mail em outro domínio ainda não são atendidas ao mesmo tempo.

### Envio

- A mensagem entra numa fila no banco (tabela `emails`), na mesma transação que grava a resposta, e sai em seguida pela caixa da conta. A cópia fica na pasta de enviados da caixa.
- Queda, limite do plano ou token recusado não perdem a mensagem: ela espera até 23 horas.
- A API aceita o envio sem devolver identificação. O Atende procura a cópia nos enviados, que traz a identificação e diz se um envio incerto chegou a sair. Assim, uma queda no meio não duplica a mensagem.
- A Hostinger não avisa que a mensagem foi entregue. A situação para em **Enviado** e só muda se o servidor do cliente devolver: nesse caso, a conversa reabre, com o motivo e o botão **Tentar de novo**.
- Endereços de demonstração (`.example`, `example.com`) não são enviados. Os anexos somam até 18 MB.

### Recebimento

- O servidor olha a caixa de entrada a cada 20 segundos, sem webhook. Funciona também em `localhost`. Mensagens que já estavam na caixa, ou que caíram no lixo eletrônico, não entram.
- O Atende não apaga, não move nem marca mensagens como lidas.
- A resposta acha a conversa pela identificação da mensagem respondida ou, sem ela, pelo mesmo assunto em conversa dos últimos 30 dias. Só vale para o e-mail do próprio contato: outra pessoa abre uma conversa nova.
- O histórico citado fica recolhido em **Mensagens anteriores**. O HTML recebido nunca é exibido, só o texto.
- Anexos aceitos: imagem, áudio, vídeo, PDF, texto e Office, até 25 MB. Os outros são citados na mensagem.
- Respostas automáticas entram sem acionar IA nem workflows. Mensagem nova reprovada no DMARC vai para Spam.

O código está em [email.ts](../../server/services/email.ts) (fila e recebimento), [hostinger.ts](../../server/services/integrations/hostinger.ts) (API e estado) e [mailtext.ts](../../server/lib/mailtext.ts) (leitura do texto).

## WhatsApp

No Console, as três formas ficam em um card só, **WhatsApp**, que abre a página com as opções. O Super Admin ativa as que quiser. Depois, o administrador de cada conta conecta os próprios números em **Configurações > WhatsApp**. Uma conta pode ter vários números, de tipos diferentes.

| | QR Code (WAHA) | Coexistência | Cloud API |
|---|---|---|---|
| API oficial da Meta | Não | Sim | Sim |
| Número continua no celular | Sim | Sim, no WhatsApp Business | Não |
| Escrever depois de 24 horas sem resposta | Livre | Só modelo aprovado | Só modelo aprovado |
| Precisa de endereço público com HTTPS | Não | Sim | Sim |
| Custo por mensagem | Nenhum | Modelos, cobrados pela Meta | Modelos, cobrados pela Meta |
| Risco | O WhatsApp pode bloquear o número | Regras da Meta | Regras da Meta |

### Cloud API

**No Console** (Integrações > WhatsApp > Cloud API):

1. Crie um app em [developers.facebook.com](https://developers.facebook.com/apps) com o produto WhatsApp.
2. Informe o **ID do app**, a **chave secreta** (Configurações do app > Básico) e o **endereço público** do Atende, com HTTPS. Para testar no seu computador, use um túnel, como o Cloudflare Tunnel.
3. Para liberar a conexão interativa, crie uma configuração em Login do Facebook para Empresas, com a variação Cadastro Incorporado do WhatsApp, e informe o **ID da configuração**. O domínio do Atende precisa estar nos domínios permitidos do login.

Ao salvar, o Atende avisa a Meta do endereço sozinho. Para conectar números de outras empresas, a Meta exige que o app seja aprovado como Provedor de Tecnologia.

**Na conta**, há dois jeitos:

- **Pela Meta:** uma janela da Meta pede o login, a conta do WhatsApp e o número. O Atende troca o código pelo token, registra o número com o PIN informado e liga o recebimento. Exige abrir o Atende por HTTPS.
- **Manual:** ID do número, ID da conta do WhatsApp Business e um token permanente, de usuário do sistema, com `whatsapp_business_messaging` e `whatsapp_business_management`. Se o token for de um app da própria empresa, informe também a chave secreta desse app.

### Coexistência

Usa o mesmo app da Meta da Cloud API, que precisa ser de um Provedor de Tecnologia. No Console, informe o ID da configuração de login, que pode ser o mesmo. A conexão é sempre pela janela da Meta, confirmada no app WhatsApp Business.

O que a equipe responde no celular aparece na conversa como "Pelo celular" e tira a IA do atendimento. O histórico de até 6 meses só pode ser pedido na hora de conectar: entra em conversas fechadas, sem acionar automações. A agenda do celular só dá nome a quem conversa, sem criar contatos.

Modelos de configuração da Meta costumam gerar tokens de 60 dias. O Atende avisa uma semana antes do vencimento.

### QR Code com WAHA

O [WAHA](https://waha.devlike.pro/docs/overview/quick-start/) é um servidor separado, gratuito, que roda em Docker. Use a versão 2026.6.1 ou mais nova: as anteriores limitavam os números na edição gratuita. Como o Atende já usa a porta 3000, rode o WAHA em outra, como `-p 3010:3000`, e guarde a pasta `/app/.sessions` em um volume, para não ler o QR Code de novo a cada reinício.

No Console, informe o endereço e a chave da API (`WAHA_API_KEY`). Os eventos chegam por uma conexão ao vivo aberta pelo Atende, então não é preciso configurar webhook nem endereço público. Depois de uma queda, o Atende busca o que faltou nas 50 conversas mais recentes de cada número.

### Como funciona por dentro

- **Conversa:** mensagem nova entra na conversa aberta da pessoa naquele número, ou reabre a que foi fechada há menos de 24 horas. Depois disso, começa outra.
- **Contato:** é reconhecido pelo telefone, com ou sem o nono dígito, e pelos identificadores do WhatsApp, que pode esconder o telefone.
- **Envio:** fila no banco, em ordem por conversa. Limite de velocidade e número desconectado esperam até 23 horas. Se a conexão cair no meio do envio, a mensagem é marcada como incerta em vez de repetida, para não duplicar.
- **Arquivos recebidos:** imagem, áudio, vídeo, PDF, texto e Office, até 25 MB. Os demais são citados na mensagem.
- **Segurança:** tokens cifrados no banco. Avisos da Meta só valem com a assinatura do app. O arquivo do WAHA é sempre buscado no servidor cadastrado, com o endereço do aviso ignorado.
- **Fora do escopo por enquanto:** grupos, reações, chamadas, campanhas e modelos com arquivo ou link variável.

O código está em [whatsapp.ts](../../server/services/whatsapp.ts) (números, fila e recebimento), [meta.ts](../../server/services/integrations/meta.ts) e [waha.ts](../../server/services/integrations/waha.ts).

## Como adicionar uma integração

1. Crie `server/services/integrations/<chave>.ts` com um objeto do tipo `Integration`. O contrato está em [types.ts](../../server/services/integrations/types.ts), e [anthropic.ts](../../server/services/integrations/anthropic.ts) serve de modelo. Se ela for a primeira do grupo, acrescente o grupo em `Category`.
2. Inclua o objeto em `CATALOG`, em [index.ts](../../server/services/integrations/index.ts). O card, a página, as rotas e a auditoria já funcionam a partir daí.
3. Salve o logotipo oficial em `client/src/brands/<chave>.svg`, com a origem em comentário. Use `fill="currentColor"` nos logotipos de uma cor só, para funcionar no tema escuro.
4. Se a integração tiver um bloco próprio, como o uso e o custo da Anthropic, registre-o em `EXTRA`, em [AdminIntegrations.tsx](../../client/src/pages/AdminIntegrations.tsx).
5. Cubra com testes contra um servidor local que imita o fornecedor, como em [integrations.test.ts](../../tests/integrations.test.ts), [email.test.ts](../../tests/email.test.ts) e [whatsapp.test.ts](../../tests/whatsapp.test.ts): credencial boa, recusada e serviço fora do ar.

Se for mais uma forma de conectar o mesmo serviço, como no WhatsApp, use o mesmo `group` nas integrações e dê a cada uma um nome curto em `short`. Elas passam a dividir um card, e o logotipo usado é o do grupo.

Em `fields`, marque com `secret: true` o que é segredo: depois de salvo, só aparece mascarado. Campos comuns, como um domínio, aparecem inteiros e podem ser alterados sem colar o segredo de novo.

O pacote [simple-icons](https://simpleicons.org) tem os logotipos de Instagram, Telegram, Stripe, Mercado Pago, HubSpot, Jira, Zapier, Shopify e Google Analytics. Slack, OpenAI e Twilio não estão nele: pegue no site da marca.
