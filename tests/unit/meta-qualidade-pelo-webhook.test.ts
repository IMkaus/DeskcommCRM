import { createHmac } from "node:crypto";

import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

/**
 * F3.2 — a Meta avisa que a qualidade ou o limite mudou
 * (`phone_number_quality_update`, `business_capability_update`): o cache de 1 h
 * da qualidade do número do TOKEN é zerado, e a próxima rodada lê na fonte.
 * A organização e a sessão vêm do token do path, nunca do corpo.
 */

const ESTADO = vi.hoisted(() => ({ banco: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ESTADO.banco }));

import type * as Session from "@/lib/channels/meta/session";
import { parseMetaWebhook, type MetaWebhookEnvelope } from "@/lib/channels/meta/webhook";

const envelope = (field: string, value: Record<string, unknown>): MetaWebhookEnvelope => ({
  object: "whatsapp_business_account",
  entry: [{ id: "WABA", changes: [{ field, value }] }],
});

describe("parseMetaWebhook — qualidade e limite do número", () => {
  it("phone_number_quality_update vira number_quality_changed", () => {
    const e = parseMetaWebhook(
      envelope("phone_number_quality_update", {
        display_phone_number: "5511999990001",
        event: "DOWNGRADE",
        current_limit: "TIER_250",
      }),
    );
    expect(e).toEqual([{ kind: "number_quality_changed", wabaId: "WABA" }]);
  });

  it("business_capability_update também", () => {
    const e = parseMetaWebhook(envelope("business_capability_update", { max_daily_conversation_per_phone: 1000 }));
    expect(e).toEqual([{ kind: "number_quality_changed", wabaId: "WABA" }]);
  });
});

describe("rota do webhook oficial — zera o cache da qualidade", () => {
  const SEGREDO = "segredo_do_app";

  it("⭐ zera meta_quality_checked_at de todo número da WABA do token, na mesma org; de outra conta, não", async () => {
    const updates: { tabela: string; patch: unknown; filtros: [string, unknown][] }[] = [];
    ESTADO.banco = {
      from(tabela: string) {
        const filtros: [string, unknown][] = [];
        let patch: unknown = null;
        const q: Record<string, unknown> = {};
        Object.assign(q, {
          select: () => q,
          update: (p: unknown) => ((patch = p), q),
          eq: (c: string, v: unknown) => (filtros.push([c, v]), q),
          is: () => q,
          then: (ok: (r: unknown) => unknown) => {
            if (patch) updates.push({ tabela, patch, filtros: [...filtros] });
            return ok({ data: [], error: null });
          },
        });
        return q;
      },
    };
    vi.resetModules();
    vi.doMock("@/lib/channels/meta/session", async (original) => ({
      ...(await original<typeof Session>()),
      metaSessionByWebhookToken: vi.fn(async () => ({
        id: "sess-a",
        organizationId: "org-1",
        wabaId: "WABA",
        phoneNumberId: "PNID",
      })),
    }));
    vi.doMock("@/lib/channels/meta/app", () => ({
      appDaMeta: vi.fn(async () => ({ appSecret: SEGREDO, verifyToken: "v" })),
    }));
    const { POST } = await import("@/app/api/v1/webhooks/meta/[token]/route");

    const entregar = async (waba: string) => {
      const corpo = JSON.stringify({
        object: "whatsapp_business_account",
        entry: [{ id: waba, changes: [{ field: "phone_number_quality_update", value: { event: "DOWNGRADE" } }] }],
      });
      const assinatura = createHmac("sha256", SEGREDO).update(corpo, "utf8").digest("hex");
      const r = await POST(
        new NextRequest("http://localhost/api/v1/webhooks/meta/token-do-teste", {
          method: "POST",
          body: corpo,
          headers: { "x-hub-signature-256": `sha256=${assinatura}` },
        }),
        { params: Promise.resolve({ token: "token-do-teste" }) } as never,
      );
      return r.status;
    };

    expect(await entregar("WABA")).toBe(200);
    const zerou = updates.filter((u) => u.tabela === "channel_sessions");
    expect(zerou).toEqual([
      {
        tabela: "channel_sessions",
        patch: { meta_quality_checked_at: null },
        filtros: [
          ["organization_id", "org-1"],
          ["meta_waba_id", "WABA"],
        ],
      },
    ]);

    updates.length = 0;
    expect(await entregar("OUTRA_WABA")).toBe(200);
    expect(updates.filter((u) => u.tabela === "channel_sessions")).toEqual([]);
  });
});
