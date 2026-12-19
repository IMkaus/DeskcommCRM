import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

/**
 * A campanha parou sozinha: a Central avisa, porque ninguém pediu a pausa.
 *
 * Quem chama garante UMA vez por pausa: só a transição `running` → `paused`
 * devolve a linha que entra aqui.
 *
 * A referência é a CAMPANHA, nunca a conexão: a vigia do canal
 * (`lib/channels/health.ts`) fecha e reescreve todo aviso aberto que aponta para
 * a conexão, e a pausa sumiria da Central quando o número voltasse — com a
 * campanha ainda parada.
 */
export async function avisarPausaDaCampanha(
  admin: SupabaseClient,
  campanha: { id: string; organization_id: string; name: string },
  detalhe: string | null,
): Promise<void> {
  const { error } = await admin.from("agent_inbox_items").insert({
    organization_id: campanha.organization_id,
    kind: "channel_number_alert",
    severity: "warn",
    title: "Uma campanha pausou sozinha",
    body: `A campanha "${campanha.name}" parou de enviar. ${detalhe ?? "Abra a campanha para ver o motivo."}`,
    ref_kind: "campaign",
    ref_id: campanha.id,
  });
  if (error) logger.warn("[campanha] aviso da pausa não foi aberto", { campanha: campanha.id, motivo: error.message });
}
