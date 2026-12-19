import { describe, expect, it, vi } from "vitest";

const resposta = vi.hoisted(() => ({ data: null as unknown, error: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const b: Record<string, unknown> = {};
    for (const m of ["from", "select", "eq", "is", "order", "limit"]) b[m] = () => b;
    b.maybeSingle = async () => ({ ...resposta });
    return b;
  },
}));

import { metaSessionForOrg } from "./session";

describe("metaSessionForOrg", () => {
  it("⭐ leitura que falha LANÇA: banco fora do ar não é «sem conexão oficial»", async () => {
    resposta.error = { code: "57014", message: "timeout" };
    await expect(metaSessionForOrg("org-1")).rejects.toThrow(/channel_sessions: timeout/);
  });

  it("controle: sem erro e sem linha, é mesmo «sem conexão»", async () => {
    resposta.error = null;
    expect(await metaSessionForOrg("org-1")).toBeNull();
  });
});
