/**
 * F2.7 — importa UMA conversa do histórico do app WhatsApp Business.
 *
 * Roda no worker (`workers/meta-historico-do-app.handler.ts`), fora da resposta
 * do webhook `history`. Grava como o importador do histórico do QR
 * (`lib/channels/historico/rodada.ts`) grava, com as mesmas peças do banco:
 *
 *   - `fn_titular_apagado_a_pedido` antes de tudo, falhando FECHADO: importar na
 *     dúvida desfaria um apagamento pedido pelo titular (LGPD);
 *   - contato por `fn_upsert_wa_contact` com o telefone canônico, e conversa por
 *     `fn_upsert_wa_conversation_importada`, que não reabre nem distribui;
 *   - mensagens com `metadata.historico_importado = "true"`, que o banco já
 *     respeita (sem evento, demanda, revisão, rodízio, notificação);
 *   - `sent_at` original; a conversa NÃO é carimbada (`fn_mark_conversation_message`
 *     não é chamada), então a janela de 24 h não abre;
 *   - dedup por `external_id` consultado antes; a unicidade é adiável e não serve
 *     de árbitro de `ON CONFLICT`, então o 23505 no lote manda linha a linha.
 *
 * Mídia antiga não é trazida: a linha vira texto "Mídia anterior não disponível".
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ehNumeroInternoDeAviso } from "@/lib/escalacao/numero-interno-de-aviso";

import { canonicalPhoneBR } from "../phone-variants";
import type { MensagemDoHistorico } from "./webhook";

export const MIDIA_ANTERIOR_INDISPONIVEL = "Mídia anterior não disponível";

/** Quantos `external_id` cabem numa consulta `in (...)` sem estourar a URL. */
const IDS_POR_CONSULTA = 200;

export interface ConversaDoHistorico {
  organizationId: string;
  channelSessionId: string;
  displayPhone: string | null;
  contato: string | null;
  mensagens: MensagemDoHistorico[];
}

export type DesfechoDaConversa =
  | { status: "importada"; gravadas: number; existentes: number }
  | {
      status: "ignorada";
      motivo: "vazia" | "grupo" | "sem_telefone" | "titular_apagado" | "numero_interno_de_aviso";
    };

const digitos = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");

function erro(etapa: string, e: { message?: string } | null | undefined): Error {
  return new Error(`${etapa}: ${e?.message ?? "sem resposta"}`);
}

export async function importarConversaDoHistorico(
  admin: SupabaseClient,
  c: ConversaDoHistorico,
): Promise<DesfechoDaConversa> {
  if (c.mensagens.length === 0) return { status: "ignorada", motivo: "vazia" };
  if (c.contato?.includes("@g.us")) return { status: "ignorada", motivo: "grupo" };

  const negocio = digitos(c.displayPhone);
  const doContato = (m: MensagemDoHistorico) => !negocio || digitos(m.from) !== negocio;
  const numero = digitos(c.contato) || digitos(c.mensagens.find((m) => m.from && doContato(m))?.from);
  if (!numero) return { status: "ignorada", motivo: "sem_telefone" };
  const telefone = canonicalPhoneBR(`+${numero}`);

  const { data: apagado, error: erroApagado } = await admin.rpc("fn_titular_apagado_a_pedido" as never, {
    p_org: c.organizationId,
    p_telefone: telefone,
    p_lid: null,
  } as never);
  if (erroApagado) throw erro("fn_titular_apagado_a_pedido", erroApagado);
  if (typeof apagado !== "boolean") throw erro("fn_titular_apagado_a_pedido", { message: "resposta sem booleano" });
  if (apagado) return { status: "ignorada", motivo: "titular_apagado" };

  if (await ehNumeroInternoDeAviso(admin, c.organizationId, { kind: "phone", phone: telefone, lid: null })) {
    return { status: "ignorada", motivo: "numero_interno_de_aviso" };
  }

  const { data: contactId, error: erroContato } = await admin.rpc("fn_upsert_wa_contact" as never, {
    p_org: c.organizationId,
    p_kind: "phone",
    p_phone: telefone,
    p_lid: null,
    p_chat_id: numero,
    p_notify: null,
  } as never);
  if (erroContato || !contactId) throw erro("fn_upsert_wa_contact", erroContato);

  const ultima = Math.max(...c.mensagens.map((m) => m.timestamp));
  const { data: conversationId, error: erroConversa } = await admin.rpc(
    "fn_upsert_wa_conversation_importada" as never,
    {
      p_org: c.organizationId,
      p_contact: contactId as string,
      p_session: c.channelSessionId,
      p_last_message_at: new Date(ultima * 1000).toISOString(),
    } as never,
  );
  if (erroConversa || !conversationId) throw erro("fn_upsert_wa_conversation_importada", erroConversa);

  // Dedup: o que o webhook ao vivo (ou uma reentrega deste pedaço) já gravou.
  const ids = [...new Set(c.mensagens.map((m) => m.id))];
  const ja = new Set<string>();
  for (let i = 0; i < ids.length; i += IDS_POR_CONSULTA) {
    const { data, error } = await admin
      .from("messages")
      .select("external_id")
      .eq("organization_id", c.organizationId)
      .in("external_id", ids.slice(i, i + IDS_POR_CONSULTA));
    if (error) throw erro("messages_consulta", error);
    for (const l of (data ?? []) as Array<{ external_id: string | null }>) if (l.external_id) ja.add(l.external_id);
  }

  let existentes = 0;
  const vistos = new Set<string>();
  const novas: Record<string, unknown>[] = [];
  for (const m of c.mensagens) {
    if (ja.has(m.id) || vistos.has(m.id)) {
      existentes++;
      continue;
    }
    vistos.add(m.id);
    const saida = !doContato(m);
    const ehTexto = m.type === "text";
    novas.push({
      organization_id: c.organizationId,
      conversation_id: conversationId as string,
      channel_session_id: c.channelSessionId,
      contact_id: contactId as string,
      external_id: m.id,
      direction: saida ? "outbound" : "inbound",
      status: saida ? "sent" : "delivered",
      sent_via: "external_device",
      type: "text",
      body: ehTexto ? m.body : m.body ? `${MIDIA_ANTERIOR_INDISPONIVEL}\n${m.body}` : MIDIA_ANTERIOR_INDISPONIVEL,
      sent_at: new Date(m.timestamp * 1000).toISOString(),
      metadata: {
        historico_importado: "true",
        ...(ehTexto ? {} : { media_status: "indisponivel", raw_type: m.type }),
      },
    });
  }
  if (novas.length === 0) return { status: "importada", gravadas: 0, existentes };

  const { error: erroLote } = await admin.from("messages").insert(novas as never);
  if (!erroLote) return { status: "importada", gravadas: novas.length, existentes };
  if ((erroLote as { code?: string }).code !== "23505") throw erro("messages_insert", erroLote);

  let gravadas = 0;
  for (const linha of novas) {
    const { error } = await admin.from("messages").insert(linha as never);
    if (!error) gravadas++;
    else if ((error as { code?: string }).code === "23505") existentes++;
    else throw erro("messages_insert", error);
  }
  return { status: "importada", gravadas, existentes };
}
