import { describe, expect, it, vi } from "vitest";

import {
  LIMITE_PRESUMIDO,
  cacheDaQualidadeValido,
  conferirQualidade,
  lerLimite,
  lerQualidade,
  limiteDaOrganizacao,
  numerosOficiaisDaOrganizacao,
  qualidadeParaATela,
  todosOsNumerosVermelhos,
} from "./qualidade-do-numero";

describe("lerQualidade (F3.2)", () => {
  it.each([
    ["GREEN", "GREEN"],
    ["yellow", "YELLOW"],
    ["RED", "RED"],
    ["UNKNOWN", "desconhecida"],
    ["NA", "desconhecida"],
    [undefined, "desconhecida"],
    [42, "desconhecida"],
    ["PURPLE", "desconhecida"],
  ])("%j → %s", (entrada, esperado) => {
    expect(lerQualidade(entrada)).toBe(esperado);
  });
});

describe("lerLimite", () => {
  it.each([
    ["TIER_250", 250],
    ["TIER_1K", 1000],
    ["TIER_2K", 2000],
    ["TIER_10K", 10000],
    ["TIER_100K", 100000],
    ["TIER_UNLIMITED", Number.POSITIVE_INFINITY],
    [{ current_limit: "TIER_1K" }, 1000],
    ["TIER_NOVO", null],
    [null, null],
    [undefined, null],
  ])("%j → %s", (entrada, esperado) => {
    expect(lerLimite(entrada)).toBe(esperado);
  });
});

describe("limiteDaOrganizacao", () => {
  it("vale o MENOR entre os números", () => {
    expect(limiteDaOrganizacao([1000, 250, 10000])).toEqual({ limite: 250, presumido: false });
  });
  it("nenhum conhecido: assume 250 e diz que presumiu", () => {
    expect(limiteDaOrganizacao([null, null])).toEqual({ limite: LIMITE_PRESUMIDO, presumido: true });
    expect(LIMITE_PRESUMIDO).toBe(250);
  });
  it("desconhecido conta como 250 presumido ao lado de um conhecido maior", () => {
    expect(limiteDaOrganizacao([1000, null])).toEqual({ limite: 250, presumido: true });
  });
  it("conhecido menor que o presumido vence sem presunção", () => {
    expect(limiteDaOrganizacao([100, null])).toEqual({ limite: 100, presumido: false });
  });
});

describe("cacheDaQualidadeValido", () => {
  const agora = new Date("2026-12-17T12:00:00Z");
  it("vale por 1 hora", () => {
    expect(cacheDaQualidadeValido("2026-12-17T11:00:01Z", agora)).toBe(true);
    expect(cacheDaQualidadeValido("2026-12-17T11:00:00Z", agora)).toBe(false);
    expect(cacheDaQualidadeValido(null, agora)).toBe(false);
  });
});

// ─── conferirQualidade: cache, leitura da fonte e falha aberta ───

type Linha = Record<string, unknown>;

function adminFalso(linha: Linha | null) {
  const updates: Linha[] = [];
  const admin = {
    from: (tabela: string) => {
      if (tabela !== "channel_sessions") throw new Error(`tabela inesperada: ${tabela}`);
      const filtros: Record<string, unknown> = {};
      const q = {
        select: () => q,
        eq: (col: string, v: unknown) => {
          filtros[col] = v;
          return q;
        },
        maybeSingle: async () => ({ data: linha, error: null }),
        update: (u: Linha) => {
          updates.push(u);
          return { eq: () => ({ eq: async () => ({ error: null }) }) };
        },
      };
      return q;
    },
  };
  return { admin: admin as never, updates };
}

const SESSAO = {
  id: "s1",
  provider: "meta_cloud",
  meta_phone_number_id: "123",
  meta_quality_rating: "GREEN",
  meta_messaging_limit: "TIER_1K",
  meta_quality_checked_at: null as string | null,
};
const agora = new Date("2026-12-17T12:00:00Z");
const creds = async () => ({ phoneNumberId: "123", token: "t", graphVersion: "v23.0", source: "session" as const });

describe("conferirQualidade", () => {
  it("cache de 1 h: não chama a Graph e devolve o gravado", async () => {
    const { admin } = adminFalso({ ...SESSAO, meta_quality_rating: "YELLOW", meta_quality_checked_at: "2026-12-17T11:30:00Z" });
    const fetchImpl = vi.fn();
    const r = await conferirQualidade(admin, { organizationId: "o", sessionId: "s1" }, { agora, fetchImpl, creds });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(r).toEqual({ oficial: true, qualidade: "YELLOW", limite: 1000, fonte: "cache" });
  });

  it("cache vencido: lê da Graph e grava tudo, com a hora", async () => {
    const { admin, updates } = adminFalso({ ...SESSAO, meta_quality_checked_at: "2026-12-17T10:00:00Z" });
    const fetchImpl = vi.fn(async (_u: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ quality_rating: "RED", whatsapp_business_manager_messaging_limit: "TIER_250" })),
    );
    const r = await conferirQualidade(admin, { organizationId: "o", sessionId: "s1" }, { agora, fetchImpl, creds });
    expect(String(fetchImpl.mock.calls[0]?.[0])).toContain("/123?fields=quality_rating,whatsapp_business_manager_messaging_limit");
    expect(r).toEqual({ oficial: true, qualidade: "RED", limite: 250, fonte: "graph" });
    expect(updates).toEqual([
      { meta_quality_rating: "RED", meta_messaging_limit: "TIER_250", meta_quality_checked_at: agora.toISOString() },
    ]);
  });

  it("rede fora ou tempo esgotado: falha ABERTA com o último valor, sem carimbar a hora", async () => {
    const { admin, updates } = adminFalso({ ...SESSAO, meta_quality_rating: "YELLOW" });
    const fetchImpl = vi.fn(async () => {
      throw new DOMException("tempo", "TimeoutError");
    });
    const r = await conferirQualidade(admin, { organizationId: "o", sessionId: "s1" }, { agora, fetchImpl, creds });
    expect(r).toEqual({ oficial: true, qualidade: "YELLOW", limite: 1000, fonte: "falhou" });
    expect(updates).toEqual([]);
  });

  it("resposta de erro da Graph também falha aberta", async () => {
    const { admin, updates } = adminFalso({ ...SESSAO, meta_quality_rating: null, meta_messaging_limit: null });
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: { message: "x" } }), { status: 400 }));
    const r = await conferirQualidade(admin, { organizationId: "o", sessionId: "s1" }, { agora, fetchImpl, creds });
    expect(r).toEqual({ oficial: true, qualidade: "desconhecida", limite: null, fonte: "falhou" });
    expect(updates).toEqual([]);
  });

  it("passa um sinal de tempo limite à Graph", async () => {
    const { admin } = adminFalso({ ...SESSAO });
    const fetchImpl = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return new Response(JSON.stringify({ quality_rating: "GREEN" }));
    });
    await conferirQualidade(admin, { organizationId: "o", sessionId: "s1" }, { agora, fetchImpl, creds });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("número não oficial: nada a conferir", async () => {
    const { admin } = adminFalso({ ...SESSAO, provider: "waha" });
    const fetchImpl = vi.fn();
    expect(await conferirQualidade(admin, { organizationId: "o", sessionId: "s1" }, { agora, fetchImpl, creds })).toEqual({
      oficial: false,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sem credencial: desconhecida, sem lançar", async () => {
    const { admin } = adminFalso({ ...SESSAO, meta_quality_rating: null, meta_messaging_limit: null });
    const r = await conferirQualidade(
      admin,
      { organizationId: "o", sessionId: "s1" },
      { agora, fetchImpl: vi.fn(), creds: async () => null },
    );
    expect(r).toEqual({ oficial: true, qualidade: "desconhecida", limite: null, fonte: "falhou" });
  });
});

describe("qualidadeParaATela", () => {
  it("lê o gravado: nota e limite", async () => {
    const { admin } = adminFalso({ meta_quality_rating: "YELLOW", meta_messaging_limit: "TIER_1K" });
    expect(await qualidadeParaATela(admin, "org", "s1")).toEqual({ nota: "YELLOW", limite: 1000, ilimitado: false });
  });
  it("nada gravado: desconhecida e limite null (a tela avisa os 250)", async () => {
    const { admin } = adminFalso({ meta_quality_rating: null, meta_messaging_limit: null });
    expect(await qualidadeParaATela(admin, "org", "s1")).toEqual({ nota: "desconhecida", limite: null, ilimitado: false });
  });
  it("ilimitado não vira número", async () => {
    const { admin } = adminFalso({ meta_quality_rating: "GREEN", meta_messaging_limit: "TIER_UNLIMITED" });
    expect(await qualidadeParaATela(admin, "org", "s1")).toEqual({ nota: "GREEN", limite: null, ilimitado: true });
  });
});

describe("todosOsNumerosVermelhos", () => {
  const VERMELHO = { oficial: true, qualidade: "RED" };
  const casos: Array<[string, unknown[], boolean]> = [
    ["dois vermelhos", [VERMELHO, VERMELHO], true],
    ["um vermelho e um amarelo", [VERMELHO, { oficial: true, qualidade: "YELLOW" }], false],
    ["um vermelho e um de qualidade desconhecida", [VERMELHO, { oficial: true, qualidade: null }], false],
    ["um vermelho e um número por QR", [VERMELHO, { oficial: false }], false],
    ["nenhum número", [], false],
  ];
  it.each(casos)("%s → %s", async (_nome, qualidades, esperado) => {
    const conferir = async (_a: unknown, alvo: { sessionId: string }) => qualidades[Number(alvo.sessionId)];
    const numeros = qualidades.map((_, i) => String(i));
    expect(await todosOsNumerosVermelhos({} as never, "org-1", numeros, new Date(), conferir as never)).toBe(esperado);
  });
});

describe("numerosOficiaisDaOrganizacao", () => {
  it("⭐ o número desconectado não entra: o limite desconhecido dele frearia os outros em 250", async () => {
    const filtros: Record<string, unknown> = {};
    const linhas = [
      { id: "vivo", status: "WORKING" },
      { id: "caido", status: "STOPPED" },
    ];
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => ((filtros[c] = v), q),
      is: async () => ({ data: linhas.filter((l) => !("status" in filtros) || l.status === filtros.status), error: null }),
    };
    expect(await numerosOficiaisDaOrganizacao({ from: () => q } as never, "o1")).toEqual(["vivo"]);
  });
});
