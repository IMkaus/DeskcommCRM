/**
 * GET /api/v1/campaigns/:id/vendas — as vendas atribuídas à campanha (F3.5).
 *
 * A conta mora no banco (`fn_vendas_da_campanha`, migration 9802): último toque,
 * janela de `atribuicao_dias` e a separação entre quem respondeu antes de fechar
 * e quem não respondeu. A função é `security invoker` — com cookie, cada papel
 * soma só os negócios que a RLS de `crm_leads` lhe mostra. Com Bearer o client
 * é de serviço, e o que corta é a organização passada explicitamente, que vem
 * do token e nunca do pedido.
 *
 * Valor sempre em centavos e por moeda: duas moedas nunca se somam.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { fail, ok } from "@/lib/api/wrappers";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid();

export type VendasPorMoeda = {
  currency: string | null;
  vendas_com_resposta: number;
  valor_com_resposta_cents: number;
  vendas_sem_resposta: number;
  valor_sem_resposta_cents: number;
};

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
  const teto = await tetoDeEscritaDoToken(authz, "campaigns_vendas", requestId);
  if (teto) return teto;
  const t = (texto: string) => traduzir(texto, authz.idioma ?? IDIOMA_PADRAO);

  const id = idSchema.safeParse((await ctx.params).id);
  if (!id.success) {
    return fail("campanha_nao_encontrada", t("Campanha não encontrada."), 404, { requestId });
  }

  const supabase = authz.supabase;
  const { data: campanha, error: erroDaCampanha } = await supabase
    .from("campaigns")
    .select("id, atribuicao_dias")
    .eq("organization_id", authz.organizationId)
    .eq("id", id.data)
    .maybeSingle();
  if (erroDaCampanha) return fail("internal_error", erroDaCampanha.message, 500, { requestId });
  if (!campanha) {
    // Campanha de outra organização responde igual à inexistente: não revela que existe.
    return fail("campanha_nao_encontrada", t("Campanha não encontrada."), 404, { requestId });
  }

  const { data, error } = await supabase.rpc("fn_vendas_da_campanha", {
    p_organization_id: authz.organizationId,
    p_campaign_id: id.data,
  });
  if (error) return fail("internal_error", error.message, 500, { requestId });

  // bigint chega como número ou texto conforme o driver; a tela recebe número.
  const moedas: VendasPorMoeda[] = ((data ?? []) as Array<Record<string, unknown>>).map((l) => ({
    currency: (l.currency as string | null) ?? null,
    vendas_com_resposta: Number(l.vendas_com_resposta ?? 0),
    valor_com_resposta_cents: Number(l.valor_com_resposta_cents ?? 0),
    vendas_sem_resposta: Number(l.vendas_sem_resposta ?? 0),
    valor_sem_resposta_cents: Number(l.valor_sem_resposta_cents ?? 0),
  }));

  return ok(
    { atribuicao_dias: (campanha as { atribuicao_dias: number }).atribuicao_dias, moedas },
    { requestId },
  );
}
