# App Review da Meta: os dois vídeos e o que escrever

Para quem é dono do app da Meta que conecta números oficiais a esta instalação. Sem esta revisão, o
botão "Conectar com o Facebook" só funciona para quem tem papel no app (administrador, desenvolvedor,
testador). Com ela aprovada, qualquer empresa cliente conecta o próprio número.

A gravação e o envio são seus: a Meta pede a conta do dono do app, e nada aqui é automatizável.

Fonte: página "App Review" da documentação de Solution Providers da Meta
(developers.facebook.com → WhatsApp → Solution providers → App Review), lida em 17/12/2026. Confira
lá antes de enviar, porque a Meta muda essa página sem aviso.

## O que pedir

| Permissão | Acesso | Pedir? |
|---|---|---|
| `whatsapp_business_messaging` | Avançado | Sim |
| `whatsapp_business_management` | Avançado | Sim |
| `whatsapp_business_manage_events` | — | **Não.** Só serve para Marketing Messages API com Conversions API, que o CRM não usa |

Pedir permissão que o app não usa é, segundo a própria Meta, um motivo comum de recusa.

## Antes de gravar

1. Um número oficial conectado ao CRM pela tela de conexão, com os campos do webhook assinados. A
   lista dos campos e onde marcá-los está em
   [`whatsapp-oficial-webhook.md`](whatsapp-oficial-webhook.md); a fonte única é a constante
   `CAMPOS_DO_WEBHOOK_DA_META`. Sem o campo `messages`, o vídeo 1 mostra a mensagem saindo, mas o
   CRM não vê a entrega.
2. Um celular com WhatsApp que **não** seja o número conectado, para receber a mensagem.
3. Gravador de tela ligado. Print não vale: a Meta só aceita gravação de tela (ou de câmera).

## Vídeo 1: `whatsapp_business_messaging`

O que a Meta quer ver: o app enviando uma mensagem para um número de WhatsApp, e o WhatsApp (web ou
celular) recebendo e mostrando essa mensagem.

Roteiro, cerca de 1 minuto:

1. Abra o CRM já logado, na **Caixa de entrada**.
2. Clique em **Iniciar conversa**, digite o número do celular de teste e escolha o número oficial em
   "Por qual número".
3. Como o contato é novo, o painel pede um modelo: escolha um modelo aprovado, confira a prévia e
   clique em **Criar conversa**.
4. Mostre a bolha do modelo na conversa.
5. Corte para o celular de teste (ou o WhatsApp Web dele): a mesma mensagem chegou.
6. Responda pelo celular e volte ao CRM: a resposta aparece na conversa, e agora a caixa de texto
   está liberada. Mande uma mensagem livre e mostre que ela chega ao celular.

Texto para o campo de descrição (em inglês, que é o que o revisor lê):

> Our CRM lets small businesses answer their customers on WhatsApp from a shared inbox. Agents and
> an AI assistant reply to incoming messages, and the business can start a conversation with an
> approved message template when the 24-hour customer service window is closed. The video shows an
> agent starting a conversation with a template from the inbox, the message arriving on the
> customer's WhatsApp, the customer's reply arriving in the inbox, and a free-form reply sent inside
> the open window.

## Vídeo 2: `whatsapp_business_management`

O que a Meta quer ver: o app (ou o WhatsApp Manager) criando um modelo de mensagem.

Roteiro, cerca de 1 minuto:

1. No CRM, abra **Modelos** (`/app/modelos`) e clique para criar um modelo novo.
2. Siga o passo a passo: escolha a categoria, escreva o texto com um campo (por exemplo, o nome do
   cliente), veja a prévia e envie para aprovação.
3. Mostre o modelo na lista com o status "Em análise".
4. Abra o WhatsApp Manager da conta conectada e mostre o mesmo modelo lá.

Texto para o campo de descrição:

> Businesses that connect their WhatsApp Business Account to our CRM through Embedded Signup manage
> their message templates from inside the CRM. We use whatsapp_business_management to create,
> list, edit and delete templates, read their approval status and quality, and register our webhook
> on the customer's account. The video shows a business creating a template in the CRM, the template
> appearing as "in review", and the same template in WhatsApp Manager.

## Regras que derrubam o pedido

- Um vídeo por permissão. Duas permissões no mesmo vídeo podem ser recusadas.
- Toda permissão pedida precisa de vídeo **e** descrição; faltando um dos dois, é recusa.
- Pedido salvo como rascunho não é analisado: é preciso clicar em enviar.
- A Meta diz que a resposta leva, em média, 24 horas.

## Depois da aprovação

Conecte um número de uma conta que não seja a sua pelo botão "Conectar com o Facebook" e confira que
o número aparece em Conexões e recebe mensagem. Antes da aprovação, a Meta devolve o erro 200 em
chamadas a contas que não são da sua empresa.
