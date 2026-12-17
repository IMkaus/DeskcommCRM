import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

/**
 * O desfecho do envio de UM destinatário de campanha — o que a rodada grava
 * depois que o handler devolveu a mensagem.
 *
 * ═══ Por que a guarda é `sending` + o `sending_at` da reserva ═══
 *
 * - `sending`: o ack pode ter chegado antes desta linha. No canal oficial o
 *   gatilho `fn_campanha_sincroniza_ack` casa pelo metadata no próprio
 *   `marcarEnviada`, adianta o status E grava o `message_id` (9801); escrever
 *   aqui por cima rebaixaria `delivered` para `sent`.
 * - `sending_at`: se a rodada demorou tanto que o resgate devolveu a linha à
 *   fila e outra rodada a reservou, este desfecho é de um envio velho e não
 *   pode sobrescrever a reserva nova.
 *
 * O `message_id` só pode ser gravado aqui (ou pelo gatilho): a coluna tem FK
 * para `messages`, e a linha só existe depois do envio.
 *
 * Erro do banco é logado, nunca engolido: a linha fica `sending` e o resgate de
 * órfãos a devolve à fila — mas alguém precisa saber por quê.
 */
export async function gravarDesfechoDoEnvio(
  admin: SupabaseClient,
  d: {
    destinatarioId: string;
    /** O `sending_at` gravado na reserva (ISO). */
    reservadoEm: string;
    messageId: string | null;
    falhou: boolean;
    codigo: string | null;
    detalhe: string | null;
    agora: Date;
  },
): Promise<void> {
  const { error } = await admin
    .from("campaign_recipients")
    .update({
      status: d.falhou ? "failed" : "sent",
      sent_at: d.falhou ? null : d.agora.toISOString(),
      last_error_code: d.falhou ? (d.codigo ?? "send_failed") : null,
      last_error_detail: d.falhou ? d.detalhe : null,
      message_id: d.messageId,
    })
    .eq("id", d.destinatarioId)
    .eq("status", "sending")
    .eq("sending_at", d.reservadoEm);
  if (error) {
    logger.warn("[campanha] desfecho do envio não gravado", {
      evento: "campanha.desfecho.escrita_falhou",
      destinatario: d.destinatarioId,
      motivo: error.message,
    });
  }
}
