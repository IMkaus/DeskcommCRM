/**
 * POST /api/v1/contacts/:id/reiniciar (manager+) — o agente esquece o contato.
 *
 * Apaga conversa, mensagens, memória do agente, negócio e follow-up do contato
 * e MANTÉM a ficha, para o mesmo número voltar a ser atendido como novo.
 * Agenda, ledger anti-banimento e campanhas não são tocados (ver
 * `lib/contacts/reiniciar-contato.ts`).
 *
 * Usa o client de serviço para tirar o follow-up (o trigger não deixa uma sessão
 * de usuário fazê-lo). Por isso: `organization_id` sai da sessão, o contato é
 * conferido na organização ANTES de qualquer delete, e o 404 não toca nada.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, noContent } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ReinicioBloqueado, reiniciarContato } from "@/lib/contacts/reiniciar-contato";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "id inválido.", 400, { requestId });

  const authz = await requireRole("manager", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const orgId = authz.org.orgId;

  // Existência na organização, com o client do usuário (RLS) e filtro explícito.
  const supabase = await createClient();
  const { data: contato, error: selErr } = await supabase
    .from("contacts")
    .select("id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (selErr) return fail("internal_error", t("Erro ao reiniciar o contato."), 500, { requestId });
  if (!contato) return fail("not_found", t("Contato não encontrado."), 404, { requestId });

  try {
    const { apagados } = await reiniciarContato(createAdminClient(), { orgId, contactId: id });
    await audit({
      action: "contact.reset",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "contact",
      resourceId: id,
      requestId,
      metadata: { actor_type: "user", apagados },
    });
    return noContent(requestId);
  } catch (err) {
    if (err instanceof ReinicioBloqueado) {
      return fail(
        "state_conflict",
        err.motivo === "entrega_pendente"
          ? t("Há um convite de reunião ainda para ser enviado a este contato. Espere o envio e tente de novo.")
          : t("O agente está respondendo este contato agora. Espere alguns segundos e tente de novo."),
        409,
        { requestId },
      );
    }
    await audit({
      action: "contact.reset_failed",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "contact",
      resourceId: id,
      requestId,
      metadata: { actor_type: "user", erro: err instanceof Error ? err.message : "desconhecido" },
    });
    return fail("internal_error", t("Não foi possível reiniciar o contato. Tente de novo."), 500, {
      requestId,
    });
  }
}
