/**
 * GET /api/v1/campaigns/:id/vendas (F3.5). A conta é do banco
 * (`tests/invariants/vendas-da-campanha.test.ts`); aqui se prova a rota: a
 * organização vem da autenticação e nunca do pedido, campanha alheia é 404 sem
 * chamar a função, e o bigint do PostgREST chega à tela como número.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "./route";

const ORG = "22222222-2222-4222-8222-222222222222";
const CAMPANHA = "33333333-3333-4333-8333-333333333333";

const estado = vi.hoisted(() => ({
  campanha: null as null | { id: string; atribuicao_dias: number; organization_id: string },
  rpc: vi.fn(),
  filtros: [] as Array<[string, unknown]>,
}));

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
            estado.filtros.push([coluna, valor]);
            return c;
          },
          maybeSingle: async () => {
            const k = estado.campanha;
            const casa = k && filtros.every(([col, v]) => (k as Record<string, unknown>)[col] === v);
            return { data: casa ? k : null, error: null };
          },
        };
        return c;
      },
      rpc: estado.rpc,
    },
  })),
}));

const chamar = (id = CAMPANHA) =>
  GET(new NextRequest(`http://localhost/api/v1/campaigns/${id}/vendas`), { params: Promise.resolve({ id }) });

beforeEach(() => {
  estado.rpc.mockReset();
  estado.filtros.length = 0;
  estado.campanha = { id: CAMPANHA, atribuicao_dias: 7, organization_id: ORG };
});

describe("GET /api/v1/campaigns/:id/vendas", () => {
  it("chama a função com a organização da autenticação e devolve números", async () => {
    estado.rpc.mockResolvedValue({
      data: [
        {
          currency: "BRL",
          vendas_com_resposta: "2",
          valor_com_resposta_cents: "150000",
          vendas_sem_resposta: "1",
          valor_sem_resposta_cents: "9900",
        },
      ],
      error: null,
    });
    const res = await chamar();

    expect(res.status).toBe(200);
    expect(estado.rpc).toHaveBeenCalledWith("fn_vendas_da_campanha", {
      p_organization_id: ORG,
      p_campaign_id: CAMPANHA,
    });
    expect(estado.filtros).toContainEqual(["organization_id", ORG]);
    expect((await res.json()).data).toEqual({
      atribuicao_dias: 7,
      moedas: [
        {
          currency: "BRL",
          vendas_com_resposta: 2,
          valor_com_resposta_cents: 150_000,
          vendas_sem_resposta: 1,
          valor_sem_resposta_cents: 9_900,
        },
      ],
    });
  });

  it("campanha de outra organização: 404 e a função nem é chamada", async () => {
    estado.campanha = { id: CAMPANHA, atribuicao_dias: 7, organization_id: "outra" };
    const res = await chamar();

    expect(res.status).toBe(404);
    expect(estado.rpc).not.toHaveBeenCalled();
  });

  it("id que não é uuid: 404 sem consulta", async () => {
    const res = await chamar("nao-e-uuid");

    expect(res.status).toBe(404);
    expect(estado.rpc).not.toHaveBeenCalled();
    expect(estado.filtros).toEqual([]);
  });

  it("erro da função: 500, nunca lista vazia", async () => {
    estado.rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    const res = await chamar();

    expect(res.status).toBe(500);
  });
});
