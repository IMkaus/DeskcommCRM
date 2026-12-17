/**
 * GET /api/v1/campaigns/:id/estimativa (F3.4b). A conta é de `estimarTermino`
 * (testada à parte); aqui se prova a rota: organização da autenticação,
 * campanha alheia 404 sem estimar, campanha sem envio pela frente não estima,
 * e a resposta sai em snake_case com a data em ISO.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "./route";

const ORG = "22222222-2222-4222-8222-222222222222";
const CAMPANHA = "33333333-3333-4333-8333-333333333333";

const estado = vi.hoisted(() => ({
  campanha: null as null | Record<string, unknown>,
  estimar: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/campanhas/estimativa-da-campanha", () => ({ estimativaDaCampanha: estado.estimar }));
vi.mock("@/lib/api/auth-dual", () => ({
  tetoDeEscritaDoToken: vi.fn(async () => null),
  resolveAuthDual: vi.fn(async () => ({
    ok: true,
    organizationId: ORG,
    idioma: "pt-BR",
    actor: { type: "user", id: "u1" },
    supabase: {
      from: () => {
        const filtros: Array<[string, unknown]> = [];
        const c = {
          select: () => c,
          eq: (coluna: string, valor: unknown) => {
            filtros.push([coluna, valor]);
            return c;
          },
          maybeSingle: async () => {
            const k = estado.campanha;
            const casa = k && filtros.every(([col, v]) => k[col] === v);
            return { data: casa ? k : null, error: null };
          },
        };
        return c;
      },
    },
  })),
}));

const chamar = (id = CAMPANHA) =>
  GET(new NextRequest(`http://localhost/api/v1/campaigns/${id}/estimativa`), { params: Promise.resolve({ id }) });

beforeEach(() => {
  estado.estimar.mockReset();
  estado.campanha = { id: CAMPANHA, organization_id: ORG, status: "running", channel_session_id: "s1" };
});

describe("GET /api/v1/campaigns/:id/estimativa", () => {
  it("devolve a estimativa em snake_case", async () => {
    estado.estimar.mockResolvedValue({
      tipo: "estimado",
      minutos: 25,
      terminaEm: new Date("2026-12-17T13:25:00Z"),
      foraDaJanelaAgora: false,
      esbarraNoLimiteMeta: true,
    });
    const res = await chamar();
    expect(res.status).toBe(200);
    expect((await res.json()).data.estimativa).toEqual({
      tipo: "estimado",
      minutos: 25,
      termina_em: "2026-12-17T13:25:00.000Z",
      fora_da_janela_agora: false,
      esbarra_no_limite_meta: true,
    });
  });

  it("campanha de outra organização é 404 e não estima", async () => {
    estado.campanha = { ...estado.campanha, organization_id: "44444444-4444-4444-8444-444444444444" };
    const res = await chamar();
    expect(res.status).toBe(404);
    expect(estado.estimar).not.toHaveBeenCalled();
  });

  it("campanha concluída não tem o que estimar", async () => {
    estado.campanha = { ...estado.campanha, status: "completed" };
    const res = await chamar();
    expect((await res.json()).data.estimativa).toEqual({ tipo: "nada" });
    expect(estado.estimar).not.toHaveBeenCalled();
  });

  it("falha na conta vira 500, não prazo inventado", async () => {
    estado.estimar.mockRejectedValue(new Error("destinatários da campanha: boom"));
    const res = await chamar();
    expect(res.status).toBe(500);
  });
});
