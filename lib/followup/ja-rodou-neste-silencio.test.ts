import { describe, expect, it } from "vitest";

import { jaRodouNesteSilencio } from "./ja-rodou-neste-silencio";

type Filtro = [string, string, unknown];

function adminCom(linhas: unknown[]) {
  const filtros: Filtro[] = [];
  const chain: Record<string, unknown> = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === "then") {
          return (resolve: (v: unknown) => unknown) => resolve({ data: linhas, error: null });
        }
        return (...args: unknown[]) => {
          filtros.push([String(prop), String(args[0]), args[1]]);
          return chain;
        };
      },
    },
  );
  return { admin: { from: () => chain } as never, filtros };
}

const base = {
  organizationId: "org-1",
  pointerId: "ptr-1",
  contactId: "ct-1",
  ultimoInboundEm: new Date("2026-11-29T20:00:00.000Z"),
};

describe("jaRodouNesteSilencio", () => {
  it("é verdadeiro quando já existe matrícula deste fluxo criada depois do último inbound", async () => {
    const { admin } = adminCom([{ id: "e1" }]);
    expect(await jaRodouNesteSilencio(admin, base)).toBe(true);
  });

  it("é falso quando não há matrícula depois do último inbound (o contato respondeu de novo)", async () => {
    const { admin } = adminCom([]);
    expect(await jaRodouNesteSilencio(admin, base)).toBe(false);
  });

  it("pergunta só pela organização, pelo fluxo e pelo contato, a partir do último inbound", async () => {
    const { admin, filtros } = adminCom([]);
    await jaRodouNesteSilencio(admin, base);
    expect(filtros).toContainEqual(["eq", "organization_id", "org-1"]);
    expect(filtros).toContainEqual(["eq", "pointer_id", "ptr-1"]);
    expect(filtros).toContainEqual(["eq", "contact_id", "ct-1"]);
    expect(filtros).toContainEqual(["gte", "started_at", "2026-11-29T20:00:00.000Z"]);
  });

  it("falha fechado: erro de leitura conta como 'já rodou' para não matricular em dobro", async () => {
    const chain: Record<string, unknown> = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (resolve: (v: unknown) => unknown) =>
              resolve({ data: null, error: { message: "boom" } });
          }
          return () => chain;
        },
      },
    );
    const admin = { from: () => chain } as never;
    expect(await jaRodouNesteSilencio(admin, base)).toBe(true);
  });

  it("só filtra por colunas que a tabela followup_enrollments tem de verdade", async () => {
    // O fake acima aceita qualquer coluna, e foi assim que `created_at` (que a
    // tabela não tem) passou no teste e, em produção, fez o erro de leitura virar
    // "já rodou" para TODO contato: ninguém era matriculado.
    const { readFileSync } = await import("node:fs");
    const baseline = readFileSync("supabase/baseline.sql", "utf8");
    const i = baseline.indexOf("create table if not exists followup_enrollments (");
    const bloco = baseline.slice(i, baseline.indexOf(");", i));
    const { admin, filtros } = adminCom([]);
    await jaRodouNesteSilencio(admin, base);
    for (const [op, coluna] of filtros) {
      if (op === "limit") continue;
      expect(bloco, `followup_enrollments não tem a coluna ${String(coluna)}`).toMatch(
        new RegExp(`\\b${String(coluna)}\\b`),
      );
    }
  });
});
