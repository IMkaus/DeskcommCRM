import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * F2.7 — a varredura de 5 em 5 minutos refaz o pedido de contatos e histórico
 * do app WhatsApp Business que falhou, até 24 h da conexão. A rota do cron roda
 * de verdade; só a sincronização é dublada. Uma sincronização que lança não
 * pode derrubar a saúde da conexão nem a rodada.
 */

const SEGREDO = "segredo-do-vigia-da-sincronizacao";

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_CRON_SECRET: SEGREDO, INTERNAL_SECRET: "" },
}));
vi.mock("@/lib/channels/meta/credentials", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  resolveMetaCreds: async () => ({ token: "token-de-teste", source: "session" as const }),
}));
const sincronizouSaude = vi.fn();
vi.mock("@/lib/channels/health", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sincronizarSaudeDaConexao: (...args: unknown[]) => {
    sincronizouSaude(...args);
    return Promise.resolve("sem_mudanca");
  },
}));
const sincronizarDados = vi.fn(async (..._a: unknown[]) => ({ pedidos: 1, falhas: 0, vencidos: 0 }));
vi.mock("@/lib/channels/meta/sincronizacao-do-app", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  sincronizarDadosDoApp: (...a: unknown[]) => sincronizarDados(...a),
}));
vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

let linhas: Array<Record<string, unknown>> = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const cadeia: Record<string, unknown> = {};
      for (const m of ["select", "is", "eq", "order", "update"]) cadeia[m] = () => cadeia;
      cadeia.range = async () => ({ data: linhas, error: null });
      cadeia.maybeSingle = async () => ({ data: null, error: null });
      return cadeia;
    },
  }),
}));

const HA = (ms: number) => new Date(Date.now() - ms).toISOString();

function sessao(metaSync: unknown, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "sess-oficial",
    organization_id: "org-1",
    status: "WORKING",
    status_reason: null,
    display_name: "Comercial",
    phone_number: "+5511999990001",
    archived_at: null,
    provider: "meta_cloud",
    waha_session_name: null,
    meta_phone_number_id: "PNID",
    zernio_account_id: null,
    datafy_phone_number_id: null,
    metadata: metaSync === undefined ? {} : { meta_sync: metaSync },
    ...over,
  };
}

async function rodar() {
  const { GET } = await import("@/app/api/v1/cron/channel-health/route");
  const res = await GET({ headers: new Headers({ authorization: `Bearer ${SEGREDO}` }) } as never);
  return { status: res.status, corpo: (await res.json()) as { data: Record<string, number> } };
}

beforeEach(() => {
  vi.clearAllMocks();
  linhas = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ display_phone_number: "5511999990001" }), { status: 200 })),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("a varredura retoma a sincronização do app", () => {
  it("pedido que falhou dentro das 24 h é refeito", async () => {
    linhas = [
      sessao({
        onboarding_em: HA(60 * 60_000),
        smb_app_state_sync: { pedido_em: HA(60 * 60_000), estado: "pedido", erro: null },
        history: { pedido_em: HA(60 * 60_000), estado: "erro", erro: "timeout" },
      }),
    ];
    const { status, corpo } = await rodar();
    expect(status).toBe(200);
    expect(sincronizarDados).toHaveBeenCalledOnce();
    const alvo = sincronizarDados.mock.calls[0]![1] as Record<string, unknown>;
    expect(alvo).toMatchObject({ id: "sess-oficial", organization_id: "org-1", meta_phone_number_id: "PNID" });
    expect(corpo.data.sincronizacao_do_app).toBe(1);
    expect(sincronizouSaude).toHaveBeenCalledOnce();
  });

  it("sem pendência (tudo pedido, ou sessão sem coexistência) não pede nada", async () => {
    linhas = [
      sessao({
        onboarding_em: HA(60_000),
        smb_app_state_sync: { pedido_em: HA(60_000), estado: "pedido", erro: null },
        history: { pedido_em: HA(60_000), estado: "pedido", erro: null },
      }),
      sessao(undefined, { id: "sess-2" }),
    ];
    await rodar();
    expect(sincronizarDados).not.toHaveBeenCalled();
  });

  it("sincronização que lança não derruba a saúde da conexão", async () => {
    sincronizarDados.mockRejectedValueOnce(new Error("boom"));
    linhas = [sessao({ onboarding_em: HA(60_000), history: { pedido_em: HA(60_000), estado: "erro", erro: "x" } })];
    const { status, corpo } = await rodar();
    expect(status).toBe(200);
    expect(sincronizouSaude).toHaveBeenCalledOnce();
    expect(corpo.data.sincronizacao_do_app_falhou).toBe(1);
  });

  it("número fora do ar pela conta não pede sincronização", async () => {
    linhas = [
      sessao(
        { onboarding_em: HA(60_000), history: { pedido_em: HA(60_000), estado: "erro", erro: "x" } },
        { status: "FAILED", status_reason: "meta_conta:PARTNER_REMOVED" },
      ),
    ];
    await rodar();
    expect(sincronizarDados).not.toHaveBeenCalled();
  });
});
