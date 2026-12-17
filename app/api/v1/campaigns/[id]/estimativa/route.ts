/**
 * GET /api/v1/campaigns/:id/estimativa — quanto falta para a campanha terminar
 * (F3.4b). A conta é de `estimarTermino`; a montagem, de
 * `lib/campanhas/estimativa-da-campanha.ts`, com as mesmas peças que a rodada
 * usa para decidir se manda.
 *
 * Só leitura e sem valor em dinheiro. A organização vem da autenticação; a
 * campanha alheia responde igual à inexistente.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { fail, ok } from "@/lib/api/wrappers";
import { estimativaDaCampanha } from "@/lib/campanhas/estimativa-da-campanha";
import type { Estimativa } from "@/lib/campanhas/estimativa";
import type { EstimativaNaApi } from "@/hooks/campanhas/useCampanhas";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid();

/** Só aqui há o que estimar. Pausada fica de fora: parada não tem prazo. */
const COM_ENVIO_PELA_FRENTE = new Set(["ready", "scheduled", "running"]);


function paraApi(e: Estimativa): EstimativaNaApi {
  if (e.tipo !== "estimado") return { tipo: e.tipo };
  return {
    tipo: "estimado",
    minutos: e.minutos,
    termina_em: e.terminaEm.toISOString(),
    fora_da_janela_agora: e.foraDaJanelaAgora,
    esbarra_no_limite_meta: e.esbarraNoLimiteMeta,
  };
}

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "campaigns",
    role: "manager",
    scope: "mcp:read",
  });
  if (!authz.ok) return authz.response;
  const teto = await tetoDeEscritaDoToken(authz, "campaigns_estimativa", requestId);
  if (teto) return teto;
  const t = (texto: string) => traduzir(texto, authz.idioma ?? IDIOMA_PADRAO);

  const id = idSchema.safeParse((await ctx.params).id);
  if (!id.success) {
    return fail("campanha_nao_encontrada", t("Campanha não encontrada."), 404, { requestId });
  }

  const { data: campanha, error } = await authz.supabase
    .from("campaigns")
    .select(
      "id, organization_id, status, channel_session_id, message_mode, velocidade, ritmo_por_minuto, intervalo_segundos, intervalo_max_segundos, janela_inicio_hora, janela_fim_hora, teto_diario, teto_horario",
    )
    .eq("organization_id", authz.organizationId)
    .eq("id", id.data)
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!campanha) {
    return fail("campanha_nao_encontrada", t("Campanha não encontrada."), 404, { requestId });
  }
  if (!COM_ENVIO_PELA_FRENTE.has(campanha.status)) {
    return ok({ estimativa: { tipo: "nada" } satisfies EstimativaNaApi }, { requestId });
  }

  try {
    const e = await estimativaDaCampanha(authz.supabase, createAdminClient(), campanha, new Date());
    return ok({ estimativa: paraApi(e) }, { requestId });
  } catch (err) {
    return fail("internal_error", err instanceof Error ? err.message : "estimativa_falhou", 500, { requestId });
  }
}
