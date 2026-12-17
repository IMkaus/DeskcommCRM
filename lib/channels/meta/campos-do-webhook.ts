/**
 * F2.10 — OS CAMPOS DO WEBHOOK QUE O CRM LÊ, numa constante só.
 *
 * Quem configura o app na Meta marca estes campos na assinatura do webhook do
 * WhatsApp. A tela de conexão do número oficial (`/api/v1/channels/official`,
 * `webhook.fields`) e o runbook `docs/runbooks/whatsapp-oficial-webhook.md`
 * mostram ESTA lista — um teste prende os três juntos.
 *
 * Campo que a conta não usa não custa nada: sem coexistência a Meta não manda
 * `smb_*` nem `history`, e campo que o CRM ainda não trata é ignorado pelo
 * webhook com 200.
 */
export const CAMPOS_DO_WEBHOOK_DA_META = [
  // Mensagens recebidas e status (enviada, entregue, lida, falhou).
  "messages",
  // Modelo aprovado, rejeitado, pausado; categoria trocada; qualidade.
  "message_template_status_update",
  "template_category_update",
  "message_template_quality_update",
  // Coexistência: o que a empresa manda e faz no app WhatsApp Business.
  "smb_message_echoes",
  "smb_app_state_sync",
  "history",
  // A conta e o número: saída da coexistência, qualidade e limite de envio.
  "account_update",
  "phone_number_quality_update",
  "business_capability_update",
] as const;
