# Webhook do WhatsApp oficial: os campos que o app da Meta assina

Para quem configura o app da Meta que conecta números oficiais a esta instalação. Faz-se uma vez por
app, e de novo quando a lista abaixo crescer numa atualização (o fragmento da versão avisa).

## O que já é automático

Ao conectar um número, a instalação aponta o webhook **daquele número** para cá (URL de callback e
token de verificação). A tela de conexão mostra se deu certo ("Webhook registrado pela instalação")
ou o motivo de não ter dado, com "Tentar de novo".

O que a instalação **não** faz sozinha: escolher **quais eventos** o app recebe. Essa escolha é do
app, no painel da Meta, e sem ela o número envia, mas não recebe resposta nem status.

## Onde marcar

1. Em developers.facebook.com, abra o app → **WhatsApp** → **Configuração** (ou **Webhooks**, objeto
   *WhatsApp Business Account*).
2. Em **Campos do webhook**, clique em **Assinar** em cada campo da lista abaixo.

## Os campos

A lista vale para todo número da instalação. Campo que a conta não usa não custa nada: sem
coexistência com o app WhatsApp Business, a Meta não manda `smb_*` nem `history`.

| Campo | O que o CRM faz com ele |
|---|---|
| `messages` | Mensagens recebidas e o status das enviadas (enviada, entregue, lida, falhou) |
| `message_template_status_update` | Modelo aprovado, rejeitado, pausado ou desativado |
| `template_category_update` | A Meta trocou a categoria de um modelo |
| `message_template_quality_update` | A qualidade de um modelo mudou |
| `smb_message_echoes` | O que a empresa manda pelo app WhatsApp Business (coexistência) |
| `smb_app_state_sync` | Contatos criados ou editados no app (coexistência) |
| `history` | O histórico de conversas do celular, importado uma vez (coexistência) |
| `account_update` | O número saiu da coexistência ou foi reconectado |
| `phone_number_quality_update` | Nada: a qualidade e o limite de envio do número são lidos direto da Meta, no máximo uma vez por hora, quando uma campanha vai enviar |
| `business_capability_update` | Nada: o limite de envio também vem da leitura direta, não deste aviso |

A fonte desta lista é `CAMPOS_DO_WEBHOOK_DA_META`, em `lib/channels/meta/campos-do-webhook.ts`; a tela
de conexão mostra a mesma constante, e `tests/unit/campos-do-webhook-da-meta.test.ts` reprova quando
esta tabela e a constante divergem.

## Como conferir

Mande uma mensagem do seu celular para o número conectado: ela tem de aparecer na Caixa de entrada.
Depois responda pelo CRM e confira que a bolha passa de "enviada" para "entregue". Se a mensagem não
chega, o campo `messages` não está assinado ou o webhook do número não foi registrado (veja a tela de
conexão).
