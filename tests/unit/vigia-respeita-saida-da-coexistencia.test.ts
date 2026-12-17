import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * F2.8 — A VARREDURA NÃO RELIGA O QUE A META DERRUBOU.
 *
 * Depois de `ACCOUNT_OFFBOARDED`, o `GET /{phone_number_id}` da sonda oficial
 * segue respondendo 200: a conta existe, só não envia pela Cloud API. Sem a
 * guarda, a rodada seguinte gravava `WORKING` por cima, apagava o motivo e
 * trocava o aviso específico pelo genérico. A rota do cron roda de verdade
 * aqui, com a sonda dublada na rede.
 */

const SEGREDO = "segredo-do-vigia-da-coexistencia";

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_CRON_SECRET: SEGREDO, INTERNAL_SECRET: "" },
}));

vi.mock("@/lib/channels/meta/credentials", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  resolveMetaCreds: async () => ({ token: "token-de-teste", source: "session" as const }),
}));

const sincronizou = vi.fn();
vi.mock("@/lib/channels/health", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sincronizarSaudeDaConexao: (...args: unknown[]) => {
    sincronizou(...args);
    return Promise.resolve("sem_mudanca");
  },
}));

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

let linhas: Array<Record<string, unknown>> = [];
const updates: Array<{ tabela: string; patch: Record<string, unknown> }> = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => {
      const cadeia: Record<string, unknown> = {};
      for (const m of ["select", "is", "eq"]) cadeia[m] = () => cadeia;
      cadeia.order = () => cadeia;
      cadeia.update = (patch: Record<string, unknown>) => {
        updates.push({ tabela, patch });
        return cadeia;
      };
      cadeia.range = async () => ({ data: linhas, error: null });
      cadeia.maybeSingle = async () => ({ data: null, error: null });
      return cadeia;
    },
  }),
}));

function sessao(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "sess-oficial",
    organization_id: "org-1",
    status: "FAILED",
    status_reason: "meta_conta:ACCOUNT_OFFBOARDED",
    display_name: "Comercial",
    phone_number: "+5511999990001",
    archived_at: null,
    provider: "meta_cloud",
    waha_session_name: null,
    meta_phone_number_id: "PNID",
    zernio_account_id: null,
    datafy_phone_number_id: null,
    ...over,
  };
}

async function rodar() {
  const { GET } = await import("@/app/api/v1/cron/channel-health/route");
  const res = await GET({ headers: new Headers({ authorization: `Bearer ${SEGREDO}` }) } as never);
  return res.status;
}

const patchesDaSessao = () => updates.filter((u) => u.tabela === "channel_sessions").map((u) => u.patch);

beforeEach(() => {
  vi.clearAllMocks();
  linhas = [];
  updates.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ display_phone_number: "5511999990001" }), { status: 200 })),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a varredura e a sessão que a Meta tirou da coexistência", () => {
  it("⭐ sonda responde de pé: o status, o motivo e o aviso ficam como o evento deixou", async () => {
    linhas = [sessao()];

    expect(await rodar()).toBe(200);

    const patches = patchesDaSessao();
    expect(patches.some((p) => "status" in p), "a varredura religou a sessão").toBe(false);
    expect(patches.some((p) => "status_reason" in p), "a varredura apagou o motivo").toBe(false);
    expect(sincronizou).not.toHaveBeenCalled();
  });

  it("sessão caída por outro motivo segue a varredura de sempre", async () => {
    linhas = [sessao({ status_reason: null })];

    await rodar();

    expect(patchesDaSessao().some((p) => p.status === "WORKING")).toBe(true);
    expect(sincronizou).toHaveBeenCalledOnce();
  });
});
