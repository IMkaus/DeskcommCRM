import { beforeEach, describe, expect, it, vi } from "vitest";

import { EscritaDePlatformAdminNegada } from "@/lib/auth/recusa-de-escrita-de-admin";

/**
 * F3.6 — a tabela de preços da Meta só muda pelo portão de escrita do
 * super-admin, com trilha de auditoria; e apagar zero linhas não é sucesso.
 */

const USUARIO = "11111111-1111-4111-8111-111111111111";
const ID = "22222222-2222-4222-8222-222222222222";

let negar = false;
let apagadas: Record<string, unknown>[] = [];
const gravacoes: { valores: Record<string, unknown>; opcoes: unknown }[] = [];

vi.mock("@/lib/auth/requirePlatformAdmin", () => ({
  requirePlatformAdminEscrita: async () => {
    if (negar) throw new EscritaDePlatformAdminNegada("forbidden_scope");
    return { user: { id: USUARIO } };
  },
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => {
      if (tabela !== "platform_meta_precos") throw new Error(`tabela inesperada: ${tabela}`);
      return {
        upsert: (valores: Record<string, unknown>, opcoes: unknown) => {
          gravacoes.push({ valores, opcoes });
          return { select: () => ({ single: async () => ({ data: { id: ID }, error: null }) }) };
        },
        delete: () => ({ eq: () => ({ select: async () => ({ data: apagadas, error: null }) }) }),
      };
    },
  }),
}));

const audit = vi.fn(async (_e: { action: string; metadata?: Record<string, unknown> }) => undefined);
vi.mock("@/lib/audit", () => ({ audit: (e: { action: string; metadata?: Record<string, unknown> }) => audit(e) }));

const entrada = { categoria: "marketing", pais: "br", moeda: "usd", preco: "0,0625", vigente_desde: "2026-12-01" };

beforeEach(() => {
  negar = false;
  apagadas = [];
  gravacoes.length = 0;
  audit.mockClear();
});

describe("salvarPrecoDaMeta", () => {
  it("grava em micros, normaliza país e moeda, upsert pela vigência e audita", async () => {
    const { salvarPrecoDaMeta } = await import("@/app/actions/settings/precosDaMeta");
    expect(await salvarPrecoDaMeta(entrada)).toEqual({ ok: true });
    expect(gravacoes[0]?.valores).toMatchObject({ categoria: "marketing", pais: "BR", moeda: "USD", preco_micros: 62500, vigente_desde: "2026-12-01" });
    expect(gravacoes[0]?.opcoes).toEqual({ onConflict: "categoria,pais,vigente_desde" });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "platform_meta_precos.saved", actorUserId: USUARIO, resourceId: ID }));
  });

  it("super-admin somente leitura é recusado e nada é gravado nem auditado", async () => {
    negar = true;
    const { salvarPrecoDaMeta } = await import("@/app/actions/settings/precosDaMeta");
    expect(await salvarPrecoDaMeta(entrada)).toMatchObject({ ok: false, error: "forbidden_scope" });
    expect(gravacoes).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it.each([
    [{ preco: "abc" }, "preco_invalido"],
    [{ preco: "-1" }, "preco_invalido"],
    [{ pais: "BRA" }, "validation_failed"],
    [{ vigente_desde: "01/12/2026" }, "validation_failed"],
  ])("recusa %j sem gravar", async (troca, erro) => {
    const { salvarPrecoDaMeta } = await import("@/app/actions/settings/precosDaMeta");
    expect(await salvarPrecoDaMeta({ ...entrada, ...troca })).toMatchObject({ ok: false, error: erro });
    expect(gravacoes).toEqual([]);
  });
});

describe("apagarPrecoDaMeta", () => {
  it("apagar zero linhas é not_found, sem auditoria", async () => {
    const { apagarPrecoDaMeta } = await import("@/app/actions/settings/precosDaMeta");
    expect(await apagarPrecoDaMeta(ID)).toEqual({ ok: false, error: "not_found" });
    expect(audit).not.toHaveBeenCalled();
  });

  it("apaga e audita o que foi apagado", async () => {
    apagadas = [{ categoria: "marketing", pais: "BR", moeda: "USD", preco_micros: 62500, vigente_desde: "2026-12-01" }];
    const { apagarPrecoDaMeta } = await import("@/app/actions/settings/precosDaMeta");
    expect(await apagarPrecoDaMeta(ID)).toEqual({ ok: true });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "platform_meta_precos.deleted", resourceId: ID, metadata: expect.objectContaining({ preco_micros: 62500 }) }),
    );
  });

  it("id que não é uuid não chega ao banco", async () => {
    const { apagarPrecoDaMeta } = await import("@/app/actions/settings/precosDaMeta");
    expect(await apagarPrecoDaMeta("1")).toEqual({ ok: false, error: "validation_failed" });
  });
});
