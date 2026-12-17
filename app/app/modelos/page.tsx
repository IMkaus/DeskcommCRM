import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { ListaDeModelos } from "@/components/modelos/ListaDeModelos";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { supportWriteError } from "@/lib/impersonate/support";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Modelos de mensagem" };

export default async function ModelosPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  // O mesmo piso da rota: ler é do atendente, escrever é de quem administra.
  if (ROLE_RANK[activeOrg.role] < ROLE_RANK.agent) redirect("/403");
  const podeAlterar =
    ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin && !supportWriteError(user.support, activeOrg.orgId);
  return <ListaDeModelos podeAlterar={podeAlterar} />;
}
