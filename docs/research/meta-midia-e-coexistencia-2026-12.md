# Meta WhatsApp: mídia em modelo e coexistência (lido em 14/12/2026)

Complementa [`meta-cloud-api-2026-12.md`](meta-cloud-api-2026-12.md). Fonte: páginas oficiais de
developers.facebook.com, lidas por WebFetch em 14/12/2026. `WA/` =
`https://developers.facebook.com/documentation/business-messaging/whatsapp/`. **LIDO** é o que a
página diz; **INFERÊNCIA** é nossa; o resto está na lista NÃO CONFIRMADO no fim. O leitor de páginas
resume o texto: onde o dado for crítico, confira a literalidade antes de codar contra ele.

## A. Mídia em modelo

**A1. Formatos de cabeçalho.** LIDO: TEXT (1 parâmetro, até 60), IMAGE, VIDEO, GIF, DOCUMENT e
LOCATION (só UTILITY/MARKETING; lat/long no envio). GIF é mp4 até 3,5 MB e só existe na Marketing
Messages API. **Áudio não aparece como formato em nenhuma página lida** (ausência, não proibição
expressa). Carrossel de mídia: só MARKETING, 2 a 10 cartões, cabeçalho de cartão `image` ou
`video`, corpo do cartão até 160. Em mensagem de marketing com mídia, o texto é truncado em 3
linhas e a Meta pode aplicar filtros às imagens.
Fontes: https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates/components ·
`WA/templates/template-media.md` · `WA/templates/marketing-templates/media-card-carousel-templates.md` ·
`WA/marketing-messages/send-marketing-messages.md`

**A2. Criar com mídia.** LIDO: toda mídia de cabeçalho sobe pela Resumable Upload API, e o handle
vai em `example.header_handle`. Passos (https://developers.facebook.com/docs/graph-api/guides/upload):
1. `POST /<APP_ID>/uploads?file_name&file_length&file_type&access_token` → `upload:<SESSION_ID>`;
2. `POST /upload:<SESSION_ID>` com `file_offset: 0`, `Authorization: OAuth <token>` e o binário →
   `{ h }`, o handle;
3. `GET /upload:<SESSION_ID>` devolve o `file_offset` para retomar.

Tipos aceitos na página do upload: PDF, JPEG, PNG e MP4. A página fala em **User access token**.
INFERÊNCIA: o `h` é o handle, não um media id de `/PHONE_ID/media`.
Limites do envio comum (`WA/business-phone-numbers/media`), que **não** são o limite de criação:
imagem 5 MB (JPEG, PNG), vídeo 16 MB (MP4 H.264+AAC), documento 100 MB, áudio 16 MB. Media id da
API vale 30 dias; o de webhook, 7; a URL de download, 5 minutos.

**A3. Leitura.** LIDO: no GET de `message_templates`, o HEADER de mídia traz
`example.header_handle: ["https://scontent.whatsapp.net/v/t61..."]`, uma URL.

**A4. Envio.** LIDO: a mídia do cabeçalho vai por `id` (recomendado, de `/PHONE_ID/media`) ou
`link` (servidor público). INFERÊNCIA: o parâmetro de mídia é exigido no envio (o exemplo existe
para a revisão).

**A5. Edição.** LIDO: a edição substitui todos os componentes (o omitido some). INFERÊNCIA: trocar
a mídia = reenviar o HEADER com um handle novo.

## B. Coexistência (app WhatsApp Business + Cloud API no mesmo número)

Fonte principal: `WA/embedded-signup/onboarding-business-app-users.md`.

**B6. Entrada.** LIDO: `extras.featureType = "whatsapp_business_app_onboarding"` no launch; na v5
do Embedded Signup vem ligado por padrão (desliga com
`features: [{ name: "whatsapp_business_app_onboarding", enabled: false }]`). App do cliente
2.24.17 ou superior. Parceiro Tech Provider com Embedded Signup e webhook que processe os payloads.
Ao entrar, os apps companheiros são desvinculados; até 4 voltam, exceto WhatsApp para Windows e
WearOS.

**B7. Webhooks.**
- `smb_message_echoes`: mensagem enviada pelo app do celular ou companheiro
  (`message_echoes[]` com `from`, `to`, `id`, `timestamp`, `type` e o objeto do tipo). A Meta pede
  que o parceiro mostre esses ecos no histórico.
- `history`: até **180 dias** antes do onboarding, em fases (0: dia 0–1; 1: 1–90; 2: 90–180),
  `threads[].messages[]`; media id só para mídia dos últimos 14 dias; grupos fora. Recusa do
  negócio chega como erro 2593109.
- `smb_app_state_sync`: contatos (`action: add|remove`, `full_name`, `first_name`, `phone_number`
  que pode faltar).
- Pedir o sync: `POST /<PHONE_NUMBER_ID>/smb_app_data` com `sync_type` `smb_app_state_sync` ou
  `history`. **Até 24h depois do onboarding, uma vez por tipo**; depois disso só refazendo o
  onboarding.

**B8. Limites.** Vazão fixa de **20 mensagens/s**. No app: mensagens temporárias, ver uma vez e
localização ao vivo desativadas nas conversas 1:1; listas de transmissão viram somente leitura;
grupos não sincronizam. Mensagem enviada pelo app é gratuita. **A janela de 24h só abre com
mensagem do usuário recebida depois do onboarding**; mensagem enviada pelo app não abre nem
prorroga janela.

**B9. Saída.** Deregister não funciona nesse modo. O cliente desconecta no app (Configurações >
Conta > Business Platform), o que gera `account_update` com `PARTNER_REMOVED`. Trocar de aparelho,
reinstalar ou re-registrar gera `ACCOUNT_OFFBOARDED` (envio pela Cloud API suspenso) e, em
minutos, `ACCOUNT_RECONNECTED` se o cliente não desmarcar o opt-in
(`WA/embedded-signup/reconnect-offboarded-coexistence-clients.md`). O histórico não sincroniza de
novo.

## NÃO CONFIRMADO
1. Áudio proibido em modelo (só não aparece como formato).
2. Tamanho máximo de IMAGE/VIDEO/DOCUMENT no cabeçalho de modelo.
3. Validade do handle de upload; se o token do Embedded Signup (System User de integração) serve na
   Resumable Upload em vez do User token. **Risco principal da mídia em modelo.**
4. Se a URL `scontent` do GET é baixável e por quanto tempo.
5. Se o parâmetro de mídia é obrigatório no envio.
6. Se a edição troca a mídia.
7. Carrossel de produto e catálogo.
8. Restrição de país ou idade do número para coexistência.
9. Formato de `disconnection_info` e efeito do `PARTNER_REMOVED` sobre modelos e limites.
10. Nome do evento do Embedded Signup que distingue onboarding por coexistência.
