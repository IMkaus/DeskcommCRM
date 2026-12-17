/**
 * F2.7 — importa, FORA da resposta do webhook, uma conversa do histórico do app
 * WhatsApp Business (coexistência). O webhook `history` pode trazer centenas de
 * conversas num corpo só; a rota só enfileira um `meta.history_thread` por
 * conversa e responde 200, e este consumidor grava cada uma pelo importador
 * (`./historico-do-app.ts`), que não abre janela nem dispara o agente.
 *
 * ⚠️ Service role: a organização vem da LINHA do evento (carimbada pela rota a
 * partir do token do path), nunca do payload. A sessão é conferida nessa
 * organização antes de qualquer escrita.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { createAdminClient } from "@/lib/supabase/admin";

import { ARCHIVED_AT, queryTolerantToMissingArchived } from "../archived";
import { CHANNEL_PROVIDER_META } from "../capabilities";
import { importarConversaDoHistorico } from "./historico-do-app";

export const EVENTO_FIO_DO_HISTORICO = "meta.history_thread";
const CONSUMER_KEY = "meta.historico_do_app";

const PayloadDoFio = z.object({
  channel_session_id: z.string().min(1),
  display_phone: z.string().nullable(),
  contato: z.string().nullable(),
  mensagens: z.array(
    z.object({
      id: z.string().min(1),
      from: z.string().nullable(),
      timestamp: z.number(),
      type: z.string(),
      body: z.string().nullable(),
    }),
  ),
});

const resultado = (status: HandlerResult["status"], detail?: string): HandlerResult => ({
  consumer_key: CONSUMER_KEY,
  status,
  ...(detail ? { detail } : {}),
});

export async function tratarFioDoHistorico(
  row: EventRow,
  deps: { admin?: SupabaseClient; importar?: typeof importarConversaDoHistorico } = {},
): Promise<HandlerResult> {
  const p = PayloadDoFio.safeParse(row.payload);
  if (!p.success) return resultado("skipped", "payload_invalido");

  const admin = deps.admin ?? createAdminClient();
  const base = () =>
    admin
      .from("channel_sessions")
      .select("id")
      .eq("organization_id", row.organization_id)
      .eq("id", p.data.channel_session_id)
      .eq("provider", CHANNEL_PROVIDER_META);
  const { data, error } = await queryTolerantToMissingArchived(
    () => base().is(ARCHIVED_AT, null).maybeSingle(),
    () => base().maybeSingle(),
  );
  if (error) return resultado("error", `sessao: ${error.message}`);
  if (!data) return resultado("skipped", "sessao_inexistente");

  try {
    const desfecho = await (deps.importar ?? importarConversaDoHistorico)(admin, {
      organizationId: row.organization_id,
      channelSessionId: p.data.channel_session_id,
      displayPhone: p.data.display_phone,
      contato: p.data.contato,
      mensagens: p.data.mensagens,
    });
    if (desfecho.status === "ignorada") return resultado("skipped", desfecho.motivo);
    return resultado("ok", `gravadas=${desfecho.gravadas} existentes=${desfecho.existentes}`);
  } catch (e) {
    return resultado("error", e instanceof Error ? e.message : String(e));
  }
}

export const historicoDoAppHandler: EventHandler = {
  key: CONSUMER_KEY,
  // Só grava no banco (não fala com o cliente nem chama terceiro): numa empresa
  // suspensa o histórico chega igual, e a conversa importada não dispara nada.
  naOrgParada: "roda",
  events: [EVENTO_FIO_DO_HISTORICO],
  handle: (row) => tratarFioDoHistorico(row),
};
