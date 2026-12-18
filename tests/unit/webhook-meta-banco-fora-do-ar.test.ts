import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Banco fora do ar NÃO é token desconhecido.
 *
 * A busca da sessão descartava o `error` e devolvia `null`: com o banco
 * reiniciando, a entrega da Meta recebia 404 "unknown webhook token" e nada ia
 * para o log. Visto na bancada em 18/12/2026, com a conexão criada segundos antes.
 */
const resposta = vi.hoisted(() => ({
  valor: { data: null, error: null } as { data: unknown; error: { code: string; message: string } | null },
}));
const erro = vi.hoisted(() => vi.fn());

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const q: Record<string, unknown> = {};
    for (const m of ["from", "select", "eq", "is"]) q[m] = () => q;
    q.maybeSingle = async () => resposta.valor;
    return q;
  },
}));
vi.mock("@/lib/logger", () => ({ logger: { error: erro, warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

import { GET, POST } from "@/app/api/v1/webhooks/meta/[token]/route";

const TOKEN = "token-de-teste-do-webhook-meta";
const ctx = { params: Promise.resolve({ token: TOKEN }) } as never;
const pedido = {
  text: async () => "{}",
  headers: new Headers(),
  nextUrl: new URL("http://localhost/api/v1/webhooks/meta/x"),
} as never;

beforeEach(() => erro.mockClear());

describe("webhook da Meta com a busca da conexão falhando", () => {
  it.each([["POST", POST], ["GET", GET]] as const)("%s responde 503 e deixa rastro sem o token", async (_m, rota) => {
    resposta.valor = { data: null, error: { code: "57P03", message: "the database system is in recovery mode" } };
    const res = await rota(pedido, ctx);
    expect(res.status).toBe(503);
    expect(erro).toHaveBeenCalled();
    expect(JSON.stringify(erro.mock.calls)).toContain("57P03");
    expect(JSON.stringify(erro.mock.calls)).not.toContain(TOKEN);
  });

  it.each([["POST", POST], ["GET", GET]] as const)("%s com token que não existe continua 404", async (_m, rota) => {
    resposta.valor = { data: null, error: null };
    expect((await rota(pedido, ctx)).status).toBe(404);
  });
});
