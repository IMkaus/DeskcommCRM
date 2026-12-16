/**
 * GET /api/v1/channel-sessions/caidas — as conexões fora do ar AGORA.
 *
 * Existe para a faixa vermelha do topo (`ConexaoCaidaBanner`). A faixa é
 * montada no layout de `/app`, e o Next reaproveita o layout na navegação: sem
 * perguntar de novo, ela seguia dizendo "desconectado" depois da reconexão até
 * alguém dar F5 (14/12/2026). A consulta é a MESMA do layout
 * (`listarConexoesCaidas`), para os dois nunca discordarem do que é "caída".
 *
 * Só leitura. A organização vem do cookie, nunca do pedido.
 */
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { orgAtivaDaApi } from "@/lib/auth/require-role";
import { loadAuthUser } from "@/lib/auth/server";
import { listarConexoesCaidas } from "@/lib/channels/health";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const user = await loadAuthUser();
  if (!user) return fail("unauthenticated", "Auth required.", 401, { requestId });
  const ativa = await orgAtivaDaApi(user, requestId);
  if (!ativa.ok) return ativa.response;
  const activeOrg = ativa.org;
  if (!activeOrg) return fail("forbidden_tenant", "Nenhuma organização ativa.", 403, { requestId });

  const caidas = await listarConexoesCaidas(createAdminClient(), activeOrg.orgId);
  return ok(caidas, { requestId });
}
