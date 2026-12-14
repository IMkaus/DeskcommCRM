# Meta WhatsApp Cloud API: o que a doc pública diz (acesso em 14/12/2026)

> Base da spec `docs/specs/whatsapp-oficial-templates-campanhas.md` (item F0.1 do plano
> `docs/superpowers/plans/2026-12-14-whatsapp-oficial-templates-campanhas.md`).
> Fonte: páginas públicas de developers.facebook.com lidas em 14/12/2026.
> `WA/` = `https://developers.facebook.com/documentation/business-messaging/whatsapp/`.
> O que a página não trouxe está marcado **NÃO CONFIRMADO**. Não preencher de memória.

## 1. Criar template
- `POST https://graph.facebook.com/v23.0/{WABA-ID}/message_templates`, com `Authorization: Bearer`.
- Campos: `name` (minúsculas, números e `_`, até 512 caracteres, único por idioma), `category`
  (`authentication` | `marketing` | `utility`), `language`, `parameter_format` (`named` |
  `positional`, padrão `positional`) e `components[]`.
- Parâmetros posicionais: `{{1}}`, com exemplos em `body_text` (array de arrays). Parâmetros
  nomeados: `{{first_name}}`, com exemplos em `body_text_named_params` (`param_name`, `example`).
  No envio, o nomeado usa `parameter_name`. **Todo parâmetro exige exemplo.**
- Limites: cabeçalho de texto até 60 caracteres e 1 parâmetro; corpo obrigatório, até 1.024
  caracteres; rodapé até 60 caracteres, sem parâmetro. Botões: até 10 no total; resposta rápida
  até 10 (texto até 25); URL até 2 (texto até 25, URL até 2.000, 1 variável no fim); telefone até 1
  (texto até 25, número até 20); copiar código até 1. As respostas rápidas ficam agrupadas, sem
  intercalar com os outros tipos.
- Cabeçalho de mídia (imagem, vídeo, GIF, documento) exige *handle* da Resumable Upload API.
  Localização só em utility ou marketing. Authentication: sem URL, mídia nem emoji, parâmetro de
  até 15 caracteres e botão OTP obrigatório.
- Até 100 templates criados por hora por conta.
- **NÃO CONFIRMADO:** o corpo da resposta da criação (`id`, `status`, `category`).
- Fontes: WA/templates/template-components;
  https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates/

## 2. Editar template (`POST /{TEMPLATE-ID}`)
- Editável nos status APPROVED, REJECTED e PAUSED. Campos: `category`, `components` e
  time-to-live.
- **A edição substitui todos os componentes:** o que for omitido some, exemplos inclusive.
- A categoria de um template aprovado não muda por edição.
- Limite: template aprovado aceita 10 edições em 30 dias e 1 a cada 24h; rejeitado ou pausado, sem
  limite. Depois da edição o template volta para análise.
- Fonte: WA/templates/template-management

## 3. Excluir template
- `DELETE /{WABA-ID}/message_templates?name=…` apaga o nome em todas as línguas.
  `?hsm_id=…&name=…` apaga só aquela língua. `hsm_ids` aceita até 100 IDs e não combina com
  `name`/`hsm_id`; se um ID for inválido, nada é apagado.
- Exige a permissão `whatsapp_business_management`; só com `whatsapp_business_messaging`, dá
  erro 200.
- Nome inexistente devolve erro. Template DISABLED não pode ser apagado.
- **O nome de um template aprovado e apagado fica bloqueado por 30 dias.**
- Com mensagens pendentes, o status vira PENDING_DELETION e a entrega é tentada por 30 dias.
- Template sem uso há 12 meses é arquivado e apagado 28 dias depois, se ninguém o desarquivar.
- Fonte: WA/templates/template-management

## 4. Webhooks de template
- `message_template_status_update` (WA/webhooks/reference/message_template_status_update):
  - `event`: APPROVED, REJECTED, DISABLED, ARCHIVED, UNARCHIVED, PAUSED ou FLAGGED.
  - `message_template_id`, `message_template_name`, `message_template_language` e
    `message_template_category`.
  - `reason`: `NONE` na aprovação, pode vir `null`; um valor citado é `INCORRECT_CATEGORY`.
  - `disable_info.disable_date` (em DISABLED). `other_info.title` e `description` (pausa e
    despausa: FIRST_PAUSE, SECOND_PAUSE, RATE_LIMITING_PAUSE, UNPAUSE, DISABLED).
  - `rejection_info.reason` e `rejection_info.recommendation` (em REJECTED com INVALID_FORMAT).
  - `entry[].id` é o WABA ID.
- `template_category_update` (WA/templates/template-categorization): no aviso prévio,
  `correct_category` e `new_category`; depois da mudança, `previous_category` e `new_category`.
  A recategorização de utility para marketing é avisada com 1 dia de antecedência, e passa a ser
  imediata quando a conta tem aviso de uso indevido (desde 16/04/2025).
- `message_template_quality_update` (WA/webhooks/reference/message_template_quality_update):
  `previous_quality_score` e `new_quality_score` (GREEN, YELLOW, RED ou UNKNOWN), mais id, nome e
  língua do template.
- **NÃO CONFIRMADO:** a lista completa de `reason` e o payload completo de
  `template_category_update`.

## 5. Categorias
- Marketing é a categoria ampla, e conteúdo misto ou pouco claro vira marketing. Utility precisa
  ser não promocional e ligada a uma ação ou pedido do usuário. Authentication é só OTP.
- Desde 09/04/2025, um template pedido como UTILITY que a Meta julga marketing é **aprovado como
  MARKETING** (status APPROVED). Pedido como marketing ou utility quando deveria ser
  authentication: fica REJECTED com `reason: INCORRECT_CATEGORY` (vale desde 01/12/2026).
- `allow_category_change`: a doc diz que não é mais necessário. **NÃO CONFIRMADO** se o campo é
  ignorado ou recusado. Decisão: não enviar.
- Pedido de revisão de categoria e apelação em até 60 dias.

## 6. Preço por mensagem
- Cobrança por mensagem desde 01/07/2025: só mensagem da empresa para o usuário, só quando
  entregue, e o preço varia por categoria e por país do destinatário.
- `statuses[].pricing` no webhook `messages` (WA/webhooks/reference/messages/status):
  `billable` (obsoleto), `pricing_model` (`PMP`), `type` (`regular`, `free_customer_service`,
  `free_entry_point`, `free_group_customer_service`), `category` (service, utility, marketing,
  authentication…) e `subtype` (`free_tier` ou `paid_exempt`). **`pricing` vem em `sent` ou em
  `delivered`/`read`, nunca nos dois.** Regra: "cobrada" = `type == "regular"`.
- `conversation`: a partir da v24.0, só aparece em conversa de free entry point.
- Moeda: BRL é uma das 16 moedas habilitadas desde 01/07/2026 (liberação gradual). A moeda é
  escolhida na criação da conta de mensagens e não muda depois; há uma Currency Migration API.
  Contas não BRL de clientes elegíveis no Brasil precisam migrar até 30/06/2027.
- **NÃO CONFIRMADO:** o nome do campo de moeda da WABA e o endpoint da Currency Migration API.
- Fontes: https://developers.facebook.com/docs/whatsapp/pricing ; WA/pricing

## 7. `pricing_analytics`
- `GET /{WABA-ID}/pricing_analytics` (referência:
  https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/pricing_analytics/).
- Obrigatórios: `start` e `end` (unix), `granularity` (`HALF_HOUR`, `DAILY` ou `MONTHLY`).
  Opcionais: `dimensions` (PHONE, COUNTRY, PRICING_TYPE, PRICING_CATEGORY, TIER), `metric_types`
  (VOLUME, COST), `country_codes`, `phone_numbers`, `pricing_categories`, `pricing_types` e
  `tiers`.
- Dá para quebrar por número, dia, categoria e país, **mas não por campanha**.
- Erros: 200008 (WABA sem números), 100 e 2500.
- **NÃO CONFIRMADO:** o formato da resposta, a moeda de `cost` e o intervalo máximo. Medir na
  primeira chamada real, antes de escrever o parser.

## 8. Qualidade e limite de mensagens
- `GET /{PHONE-NUMBER-ID}?fields=quality_rating,name_status,throughput,status,whatsapp_business_manager_messaging_limit`
  (WA/business-phone-numbers/phone-numbers; WA/messaging-limits).
- `name_status`: APPROVED, AVAILABLE_WITHOUT_REVIEW, DECLINED, EXPIRED, PENDING_REVIEW ou NONE.
- O limite é **do portfólio**, compartilhado entre os números. Campo preferido:
  `whatsapp_business_manager_messaging_limit` (ex.: `TIER_250`). `messaging_limit_tier` está
  obsoleto.
- Escada: começa em 250 destinatários únicos por 24h móveis; chega a 2.000 com o negócio
  verificado ou com 2.000 envios a números únicos em 30 dias; depois sobe sozinho para 10K, 100K e
  ilimitado, com qualidade alta e uso de metade do limite em 7 dias. Portfólio novo registra até 2
  números (20 com verificação ou limite de 2.000).
- **NÃO CONFIRMADO:** a definição dos valores de `quality_rating` (vistos: GREEN, NA, UNKNOWN) e
  de `throughput`.

## 9. Webhooks de conta e número
- `phone_number_quality_update`: `display_phone_number`, `event` (ONBOARDING ou
  THROUGHPUT_UPGRADE) e `max_daily_conversations_per_business` (TIER_50, TIER_250, TIER_2K,
  TIER_10K, TIER_100K, TIER_NOT_SET, TIER_UNLIMITED). `current_limit` e `old_limit` foram removidos
  em 02/2026. **NÃO CONFIRMADO:** eventos de queda de qualidade (FLAGGED, DOWNGRADE) neste
  webhook. A qualidade vem do GET de reconciliação.
- `business_capability_update`: `max_daily_conversations_per_business`,
  `max_phone_numbers_per_business` ou `max_phone_numbers_per_waba`. O exemplo da doc usa o inteiro
  `2000`, e o texto usa strings de tier: **aceitar os dois formatos.**
- `account_alerts`: `entity_type` (BUSINESS, PHONE_NUMBER ou CURRENT_STATUS_ID), `entity_id` e
  `alert_info` (`alert_severity` CRITICAL, WARNING ou INFORMATIONAL; `alert_status`;
  `alert_type`; `alert_description`).

## 10. Limite de templates
- 250 por WABA com o portfólio não verificado. 6.000 com o portfólio verificado e uma WABA com
  nome de exibição aprovado.

## 11. Códigos de erro de envio (WA/support/error-codes)
| Código | O que é | O que fazer |
|---|---|---|
| 131026 | Destinatário sem WhatsApp, sem aceitar os termos ou com app antigo | Falar por outro canal |
| 131047 | Janela de 24h fechada | Enviar template |
| 131048 | Envio restrito neste número por spam | Parar disparos e rever a qualidade |
| 131049 | Marketing retido pela Meta por saúde do ecossistema | Esperar 24h ou mais; reenviar não garante |
| 131050 | O usuário recusou marketing | Não reenviar |
| 131051 | Tipo de mensagem não suportado | — |
| 131056 | Limite de envios para o mesmo destinatário | Esperar e tentar de novo |
| 132000 | Número de variáveis diferente do template | Corrigir o mapeamento |
| 132001 | Template inexistente nessa língua ou não aprovado | Escolher template aprovado |
| 132015 | Template pausado por qualidade baixa | Editar e esperar a aprovação |
| 132016 | Template desativado de vez | Criar outro |
| 132018 | Variáveis inválidas no envio | Corrigir os valores |
| 130472 | Mensagem fora por experimento da Meta | — |

## 12. Tokens
- Token de System User: longa duração, com a expiração escolhida ao gerar (nunca expira ou 60
  dias renováveis, `set_token_expires_in_60_days`). O token de Business Integration System User
  (Embedded Signup) "não exige reautenticação futura".
- `debug_token` devolve `expires_at` (unix) e `is_valid`.
- **NÃO CONFIRMADO:** o valor de `expires_at` para token sem expiração (presume-se 0) e se o token
  do Embedded Signup expira. É o que o F0.2 mede.

## 13. Preço no Brasil
- O Brasil é um mercado próprio na tabela de preços. Há uma tabela por moeda (CSV e PDF) vigente
  desde 01/10/2026, e outra para 01/01/2027 já publicada.
- **NÃO CONFIRMADO:** os valores em BRL. Abrir o CSV de BRL em
  https://developers.facebook.com/docs/whatsapp/pricing e preencher a tabela padrão do
  super-admin com a data de vigência.

## Consequências para a spec
1. Edição substitui tudo: o editor sempre envia todos os componentes, nunca um *patch*.
2. Apagar um template aprovado bloqueia o nome por 30 dias: a tela avisa antes de confirmar.
3. Aprovado com 10 edições em 30 dias e 1 por 24h: a tela mostra quantas edições restam.
4. Utility julgado marketing é aprovado como MARKETING: a categoria da Meta chega no webhook de
   status, e é ela que se grava, não a pedida.
5. `pricing` chega em um único status: gravar uma vez por mensagem, de forma idempotente.
6. Conta em BRL não precisa de câmbio: o PTAX só entra quando a conta não for BRL.
7. `pricing_analytics` não separa por campanha: o painel do super-admin mostra o custo real por
   dia e número e a estimativa por campanha, cada um com o seu rótulo.
8. Queda de qualidade não é confirmada no webhook: o cron de reconciliação (GET) é a fonte
   principal, e o webhook só acelera.
