"use server";

import { headers } from "next/headers";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { escritaDeAdminOuRecusa } from "@/lib/auth/escritaDeAdminOuRecusa";
import { decimalParaMicros } from "@/lib/channels/meta/custo-da-meta";
import { respostaParaOperador } from "@/lib/erros/para-operador";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { createAdminClient } from "@/lib/supabase/admin";

export type PrecoDaMetaResult = { ok: true } | { ok: false; error: string; details?: unknown };

/**
 * A tabela de preços da Meta (F3.6), digitada pelo super-admin.
 *
 * De PLATAFORMA, como `platform_meta_app`: RLS ligada, zero policies e grants
 * revogados de anon/authenticated (migration 9803). O admin client é o único
 * caminho, e só depois de `escritaDeAdminOuRecusa()` — o mesmo portão de
 * `updateMetaApp.ts`, que recusa o super-admin somente leitura.
 *
 * O preço vale A PARTIR de `vigente_desde`: a Meta muda a tabela de tempos em
 * tempos, e trocar o preço antigo por cima reescreveria o custo dos meses que
 * já passaram. Mudança de preço é linha nova com data nova.
 */
const precoSchema = z.object({
  categoria: z.string().trim().min(1).max(60),
  pais: z
    .string()
    .trim()
    .transform((v) => (v === "" ? "*" : v.toUpperCase()))
    .pipe(z.string().regex(/^(\*|[A-Z]{2})$/)),
  moeda: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.string().regex(/^[A-Z]{3}$/)),
  preco: z.string(),
  vigente_desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export type PrecoDaMetaInput = z.input<typeof precoSchema>;

async function auditar(
  actorUserId: string,
  action: "platform_meta_precos.saved" | "platform_meta_precos.deleted",
  id: string | null,
  metadata: Record<string, unknown>,
) {
  const cabecalhos = await headers();
  await audit({
    action,
    actorUserId,
    resourceType: "platform_meta_precos",
    resourceId: id,
    requestId: cabecalhos.get("x-request-id") ?? undefined,
    ip: ipDoCliente(cabecalhos) ?? undefined,
    userAgent: cabecalhos.get("user-agent") ?? undefined,
    actingAsPlatformAdmin: true,
    metadata,
  });
}

export async function salvarPrecoDaMeta(input: PrecoDaMetaInput): Promise<PrecoDaMetaResult> {
  const portao = await escritaDeAdminOuRecusa();
  if (!portao.ok) return portao;

  const lido = precoSchema.safeParse(input);
  if (!lido.success) return { ok: false, error: "validation_failed", details: lido.error.flatten() };
  const precoMicros = decimalParaMicros(lido.data.preco);
  if (precoMicros === null) return { ok: false, error: "preco_invalido" };

  const linha = {
    categoria: lido.data.categoria,
    pais: lido.data.pais,
    moeda: lido.data.moeda,
    preco_micros: precoMicros,
    vigente_desde: lido.data.vigente_desde,
    updated_at: new Date().toISOString(),
  };
  // Mesma categoria, país e data: corrige o que foi digitado errado, não duplica.
  const { data, error } = await createAdminClient()
    .from("platform_meta_precos")
    .upsert(linha, { onConflict: "categoria,pais,vigente_desde" })
    .select("id")
    .single();
  if (error) return respostaParaOperador(error, { contexto: "[meta.precos] falha ao gravar preço" });

  await auditar(portao.ctx.user.id, "platform_meta_precos.saved", (data as { id: string }).id, {
    categoria: linha.categoria,
    pais: linha.pais,
    moeda: linha.moeda,
    preco_micros: linha.preco_micros,
    vigente_desde: linha.vigente_desde,
  });
  return { ok: true };
}

export async function apagarPrecoDaMeta(id: string): Promise<PrecoDaMetaResult> {
  const portao = await escritaDeAdminOuRecusa();
  if (!portao.ok) return portao;
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "validation_failed" };

  const { data, error } = await createAdminClient()
    .from("platform_meta_precos")
    .delete()
    .eq("id", id)
    .select("categoria, pais, moeda, preco_micros, vigente_desde");
  if (error) return respostaParaOperador(error, { contexto: "[meta.precos] falha ao apagar preço" });
  // Zero linhas apagadas não é sucesso: outra aba já tinha apagado, e a tela diria "apagado" sem efeito.
  if (!data || data.length === 0) return { ok: false, error: "not_found" };

  await auditar(portao.ctx.user.id, "platform_meta_precos.deleted", id, { ...data[0] });
  return { ok: true };
}
