import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * A CONFERÊNCIA AO VIVO NO GOOGLE: um instante antes de gravar, pergunta se o intervalo está livre.
 *
 * Fecha o ponto cego de até 15 minutos da cópia local (o barbeiro bota "dentista 15h" direto no
 * Google e a sincronização ainda não passou). Falha ABERTA por decisão do dono do produto: se o
 * Google não responde em 2,5 s, a marcação segue. Perder o cliente por um soluço do Google é pior
 * que o risco que a cópia local já cobre.
 */
vi.mock("@/lib/agenda/google/sync-executor", () => ({
  tokenForConnection: vi.fn(async () => "token-de-teste"),
}));

const { conferirIntervaloNoGoogle } = await import("@/lib/agenda/google/livre-no-google");
const { tokenForConnection } = await import("@/lib/agenda/google/sync-executor");

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const DONO = "bbbbbbbb-0000-4000-8000-00000000000b";
const DE = new Date("2030-01-15T13:00:00.000Z");
const ATE = new Date("2030-01-15T13:30:00.000Z");

type Linha = Record<string, unknown>;
let conexoes: Linha[];
let calendarios: Linha[];
let consultasAoBanco: string[];

function banco(): SupabaseClient {
  const tabela = (nome: string) => {
    const cadeia: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in"]) cadeia[m] = () => cadeia;
    cadeia.then = (r: (v: unknown) => unknown) => {
      consultasAoBanco.push(nome);
      return r({ data: nome === "calendar_connections" ? conexoes : calendarios, error: null });
    };
    return cadeia;
  };
  return { from: tabela } as unknown as SupabaseClient;
}

function resposta(corpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });
}

const args = (transport: typeof fetch) => ({
  admin: banco(), organizationId: ORG, ownerUserId: DONO, de: DE, ate: ATE, transport,
});

beforeEach(() => {
  vi.clearAllMocks();
  conexoes = [{ id: "conn-1" }];
  calendarios = [{ external_calendar_id: "cal-a@group.calendar.google.com" }];
  consultasAoBanco = [];
});

describe("conferirIntervaloNoGoogle", () => {
  it("o Google devolve ocupado no intervalo: 'ocupado'", async () => {
    const transport = vi.fn(async () =>
      resposta({ calendars: { "cal-a@group.calendar.google.com": { busy: [{ start: DE.toISOString(), end: ATE.toISOString() }] } } }),
    );
    await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({ resultado: "ocupado" });
  });

  it("pergunta só os calendários que contam como conflito, com a janela exata", async () => {
    const transport = vi.fn(async () => resposta({ calendars: { "cal-a@group.calendar.google.com": { busy: [] } } }));
    await conferirIntervaloNoGoogle(args(transport as never));
    const [url, init] = transport.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://www.googleapis.com/calendar/v3/freeBusy");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      timeMin: DE.toISOString(),
      timeMax: ATE.toISOString(),
      items: [{ id: "cal-a@group.calendar.google.com" }],
    });
  });

  it("nada ocupado: 'livre'", async () => {
    const transport = vi.fn(async () => resposta({ calendars: { "cal-a@group.calendar.google.com": { busy: [] } } }));
    await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({ resultado: "livre" });
  });

  it("sem conexão do Google, não há o que conferir: 'livre', e nem pergunta ao Google", async () => {
    conexoes = [];
    const transport = vi.fn();
    await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({ resultado: "livre" });
    expect(transport).not.toHaveBeenCalled();
  });

  it("conexão sem calendário que conte como conflito: 'livre'", async () => {
    calendarios = [];
    const transport = vi.fn();
    await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({ resultado: "livre" });
    expect(transport).not.toHaveBeenCalled();
  });

  // ─── FALHA ABERTA: cada um destes devolve 'nao_conferido', nunca 'ocupado' e nunca lança ───
  it("HTTP 500 do Google: nao_conferido", async () => {
    const transport = vi.fn(async () => resposta({ error: { code: 500 } }, 500));
    await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toMatchObject({ resultado: "nao_conferido" });
  });

  it("o Google não responde dentro do prazo: nao_conferido", async () => {
    const transport = vi.fn(async (_url: string, init?: RequestInit) =>
      new Promise<Response>((_res, rej) => {
        init?.signal?.addEventListener("abort", () => rej(new DOMException("timeout", "TimeoutError")));
      }),
    );
    const r = await conferirIntervaloNoGoogle({ ...args(transport as never), prazoMs: 20 });
    expect(r).toMatchObject({ resultado: "nao_conferido" });
  });

  it("token morto (a conexão pede reconexão): nao_conferido", async () => {
    vi.mocked(tokenForConnection).mockRejectedValueOnce(new Error("Reconecte a conta Google para continuar."));
    const transport = vi.fn();
    await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toMatchObject({ resultado: "nao_conferido" });
    expect(transport).not.toHaveBeenCalled();
  });

  it("resposta malformada: nao_conferido", async () => {
    const transport = vi.fn(async () => resposta({ calendars: "isto não é um objeto" }));
    await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toMatchObject({ resultado: "nao_conferido" });
  });

  it("o Google acusa erro NO calendário (ex.: notFound) e não traz ocupação: nao_conferido, não 'livre'", async () => {
    const transport = vi.fn(async () =>
      resposta({ calendars: { "cal-a@group.calendar.google.com": { busy: [], errors: [{ reason: "notFound" }] } } }),
    );
    await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toMatchObject({ resultado: "nao_conferido" });
  });

  it("um calendário ocupado vence um que falhou: 'ocupado'", async () => {
    calendarios = [{ external_calendar_id: "a" }, { external_calendar_id: "b" }];
    const transport = vi.fn(async () =>
      resposta({
        calendars: {
          a: { busy: [], errors: [{ reason: "notFound" }] },
          b: { busy: [{ start: DE.toISOString(), end: ATE.toISOString() }] },
        },
      }),
    );
    await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({ resultado: "ocupado" });
  });
});
