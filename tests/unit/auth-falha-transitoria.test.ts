/**
 * Supabase fora do ar NÃO é "deslogado".
 *
 * Em 14/12/2026 (12:02–12:08) o Auth do Supabase respondeu 504/522. O proxy
 * tratava isso como sessão ausente e mandava para o login, que voltava para o
 * app, que esperava o timeout de novo: a tela girava sem fim. Agora a falha
 * transitória vira uma página "o servidor está lento" que tenta sozinha.
 */
import { describe, expect, it, vi } from "vitest";

import { comTetoDoAuth, ehFalhaTransitoria, respostaDeServidorLento, TETO_DO_AUTH_MS } from "@/lib/auth/falha-transitoria";

describe("ehFalhaTransitoria", () => {
  it.each([
    ["504 do gateway", { name: "AuthRetryableFetchError", status: 504 }],
    ["522 da Cloudflare", { name: "AuthApiError", status: 522 }],
    ["timeout de rede (status 0)", { name: "AuthRetryableFetchError", status: 0 }],
    ["500 do Auth", { name: "AuthApiError", status: 500 }],
  ])("%s é transitória", (_n, erro) => {
    expect(ehFalhaTransitoria(erro)).toBe(true);
  });

  it.each([
    ["sem sessão", { name: "AuthSessionMissingError", status: 400 }],
    ["token inválido", { name: "AuthApiError", status: 401 }],
    ["usuário apagado", { name: "AuthApiError", status: 403 }],
    ["sem erro", null],
  ])("%s NÃO é transitória — segue para o login", (_n, erro) => {
    expect(ehFalhaTransitoria(erro)).toBe(false);
  });
});

describe("respostaDeServidorLento", () => {
  it("API recebe 503 em JSON, com Retry-After", async () => {
    const res = respostaDeServidorLento("/api/v1/contacts", "req-1");
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("5");
    expect(res.headers.get("x-request-id")).toBe("req-1");
    expect(await res.json()).toEqual({
      error: { code: "service_unavailable", message: expect.any(String) },
    });
  });

  it("tela recebe 503 em HTML que se recarrega sozinho, sem mandar para o login", async () => {
    const res = respostaDeServidorLento("/app/inbox", "req-2");
    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("location")).toBeNull();
    const html = await res.text();
    expect(html).toContain("O servidor está lento");
    expect(html).toMatch(/http-equiv="refresh" content="5"/);
  });
});

describe("comTetoDoAuth", () => {
  it("põe o teto de 10 s por cima do fetch que o proxy já usa", async () => {
    const base = vi.fn<typeof fetch>(async () => new Response("ok"));
    await comTetoDoAuth(base)("https://supabase.exemplo/auth/v1/user", { method: "GET" });
    const init = base.mock.calls[0]![1] as RequestInit;
    expect(init.method).toBe("GET");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(TETO_DO_AUTH_MS).toBe(10_000);
  });

  it("respeita o sinal de quem chamou", async () => {
    const base = vi.fn<typeof fetch>(async () => new Response("ok"));
    const proprio = new AbortController().signal;
    await comTetoDoAuth(base)("https://supabase.exemplo/auth/v1/user", { signal: proprio });
    expect((base.mock.calls[0]![1] as RequestInit).signal).toBe(proprio);
  });
});
