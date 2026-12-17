import { describe, expect, it, vi } from "vitest";

import { criarContextoDaRodada, reservarNoFreio, type FreioDoLimite } from "./contexto-da-rodada";

const agora = new Date("2026-12-17T12:00:00Z");

function adminCom(rpc: (nome: string, args: Record<string, unknown>) => { data: unknown; error: unknown }) {
  const chamadas: Array<{ nome: string; args: Record<string, unknown> }> = [];
  const admin = {
    rpc: async (nome: string, args: Record<string, unknown>) => {
      chamadas.push({ nome, args });
      return rpc(nome, args);
    },
  };
  return { admin: admin as never, chamadas };
}

describe("reservarNoFreio (F3.2)", () => {
  it("limite 250, usados 240: cabem exatamente 10", () => {
    const freio: FreioDoLimite = { usados: 240, limite: 250, presumido: false };
    let cabem = 0;
    for (let i = 0; i < 600; i++) if (reservarNoFreio(freio)) cabem++;
    expect(cabem).toBe(10);
    expect(freio.usados).toBe(250);
  });

  it("limite alcançado não reserva", () => {
    expect(reservarNoFreio({ usados: 250, limite: 250, presumido: true })).toBe(false);
  });
});

describe("criarContextoDaRodada", () => {
  it("lê usados24h UMA vez por organização e devolve o MESMO objeto a todas as campanhas", async () => {
    const { admin, chamadas } = adminCom(() => ({ data: 240, error: null }));
    const conferir = vi.fn(async () => ({ oficial: true as const, qualidade: "GREEN" as const, limite: 250, fonte: "cache" as const }));
    const ctx = criarContextoDaRodada(admin, agora, { conferir, numerosOficiais: async () => ["n1"] });

    const [a, b] = await Promise.all([ctx.freio("org"), ctx.freio("org")]);
    expect(a).toBe(b);
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]).toEqual({
      nome: "fn_meta_contatos_abordados_24h",
      args: { p_organization_id: "org", p_desde: "2026-12-16T12:00:00.000Z" },
    });

    // Duas campanhas da mesma organização dividem o saldo: 10 no total.
    let enviados = 0;
    for (let i = 0; i < 600; i++) if (reservarNoFreio(i % 2 ? a : b)) enviados++;
    expect(enviados).toBe(10);
  });

  it("organizações diferentes têm freios diferentes", async () => {
    const { admin } = adminCom(() => ({ data: 0, error: null }));
    const conferir = vi.fn(async () => ({ oficial: true as const, qualidade: "GREEN" as const, limite: 1000, fonte: "cache" as const }));
    const ctx = criarContextoDaRodada(admin, agora, { conferir, numerosOficiais: async () => ["n1"] });
    expect(await ctx.freio("a")).not.toBe(await ctx.freio("b"));
  });

  it("vale o menor limite entre os números; desconhecido presume 250 e diz que presumiu", async () => {
    const { admin } = adminCom(() => ({ data: 0, error: null }));
    const limites: Record<string, number | null> = { n1: 1000, n2: null };
    const conferir = vi.fn(async (_a: unknown, alvo: { sessionId: string }) => ({
      oficial: true as const,
      qualidade: "GREEN" as const,
      limite: limites[alvo.sessionId] ?? null,
      fonte: "cache" as const,
    }));
    const ctx = criarContextoDaRodada(admin, agora, { conferir: conferir as never, numerosOficiais: async () => ["n1", "n2"] });
    expect(await ctx.freio("org")).toEqual({ usados: 0, limite: 250, presumido: true });
  });

  it("qualidade é lida uma vez por número na rodada", async () => {
    const { admin } = adminCom(() => ({ data: 0, error: null }));
    const conferir = vi.fn(async () => ({ oficial: true as const, qualidade: "RED" as const, limite: 250, fonte: "graph" as const }));
    const ctx = criarContextoDaRodada(admin, agora, { conferir, numerosOficiais: async () => ["n1"] });
    await ctx.qualidade("org", "n1");
    await ctx.qualidade("org", "n1");
    await ctx.freio("org");
    expect(conferir).toHaveBeenCalledTimes(1);
  });

  it("contagem que falha começa do zero, sem lançar", async () => {
    const { admin } = adminCom(() => ({ data: null, error: { code: "57014" } }));
    const conferir = vi.fn(async () => ({ oficial: true as const, qualidade: "GREEN" as const, limite: 1000, fonte: "cache" as const }));
    const ctx = criarContextoDaRodada(admin, agora, { conferir, numerosOficiais: async () => ["n1"] });
    expect(await ctx.freio("org")).toEqual({ usados: 0, limite: 1000, presumido: false });
  });
});
