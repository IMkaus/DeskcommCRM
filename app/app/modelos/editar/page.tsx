import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { EditorDeModelo } from "@/components/modelos/EditorDeModelo";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { nomeLegivel } from "@/lib/channels/meta/apresentacao-do-modelo";
import { traduzir } from "@/lib/i18n/dicionario";
import { supportWriteError } from "@/lib/impersonate/support";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Editar modelo" };

export default async function EditarModeloPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (ROLE_RANK[activeOrg.role] < ROLE_RANK.admin || supportWriteError(user.support, activeOrg.orgId)) redirect("/403");
  const { name, language } = await searchParams;
  if (typeof name !== "string" || typeof language !== "string") redirect("/app/modelos");
  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{traduzir("Editar modelo", user.idioma)}</h1>
        <p className="break-words text-sm text-text-muted">{nomeLegivel(name)}</p>
      </div>
      <EditorDeModelo alvo={{ name, language }} />
    </div>
  );
}
