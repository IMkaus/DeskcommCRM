// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Supabase fora do ar NÃO é "deslogado" (fork Scalium, 14/12/2026).
 *
 * Com o Auth em 504/522 o `getUser()` devolve `user: null` com erro, e o proxy
 * mandava para o login — que voltava ao app, que esperava de novo: a tela
 * girava sem fim. Agora a falha transitória responde 503 ("o servidor está
 * lento", tenta sozinho); a falta de sessão de verdade segue para o login.
 */
const auth = vi.hoisted(() => ({ erro: null as { name: string; status: number } | null }));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: null }, error: auth.erro }) },
  }),
}));
vi.mock("@/lib/branding/saida", () => ({
  marcaDaSaida: async () => ({ nome: "CRM" }),
}));

async function abrir(url: string) {
  const { proxy } = await import("@/proxy");
  const { NextRequest } = await import("next/server");
  return proxy(new NextRequest(url, { headers: { "sec-fetch-mode": "navigate", "sec-fetch-site": "same-origin" } }));
}

beforeEach(() => {
  auth.erro = null;
});

describe("proxy: Auth do Supabase fora do ar", () => {
  it("tela: 503 que tenta de novo sozinho, sem mandar para o login", async () => {
    auth.erro = { name: "AuthRetryableFetchError", status: 504 };
    const r = await abrir("https://crm.exemplo/app/inbox");
    expect(r.status).toBe(503);
    expect(r.headers.get("location")).toBeNull();
    expect(await r.text()).toContain("O servidor está lento");
  });

  it("API: 503 em JSON com Retry-After, não 401", async () => {
    auth.erro = { name: "AuthApiError", status: 522 };
    const r = await abrir("https://crm.exemplo/api/v1/inbox/counts");
    expect(r.status).toBe(503);
    expect(r.headers.get("retry-after")).toBe("5");
    expect((await r.json()).error.code).toBe("service_unavailable");
  });

  it("token inválido (401) continua indo para o login", async () => {
    auth.erro = { name: "AuthApiError", status: 401 };
    const r = await abrir("https://crm.exemplo/app/inbox");
    expect(r.status).toBe(307);
    expect(r.headers.get("location")).toContain("/login");
  });

  it("sem sessão nenhuma continua indo para o login", async () => {
    const r = await abrir("https://crm.exemplo/app/inbox");
    expect(r.status).toBe(307);
  });
});
