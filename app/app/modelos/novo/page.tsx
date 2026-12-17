import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { EditorDeModelo } from "@/components/modelos/EditorDeModelo";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { supportWriteError } from "@/lib/impersonate/support";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Novo modelo" };

export default async function NovoModeloPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (ROLE_RANK[activeOrg.role] < ROLE_RANK.admin || supportWriteError(user.support, activeOrg.orgId)) redirect("/403");
  return (
    <div className="space-y-6 p-6">
      <h1 className="text-2xl font-semibold tracking-tight">{traduzir("Novo modelo", user.idioma)}</h1>
      <EditorDeModelo />
    </div>
  );
}
