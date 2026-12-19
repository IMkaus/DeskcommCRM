/**
 * A Meta troca a categoria de um modelo por conta própria (utilidade vira
 * marketing). `planSync` acha a troca; aqui se prova o que `syncTemplates` FAZ
 * com ela no banco: guarda a categoria anterior ANTES do upsert que a
 * sobrescreve, e o upsert não leva as colunas que só a nossa tela grava.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createAdminClient = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => createAdminClient() }));

import { syncTemplates } from "@/lib/channels/meta/template-sync";

interface Escrita {
  tipo: "update" | "upsert";
  valor: unknown;
  filtros: Record<string, unknown>;
}

function banco(erroNaTroca: { message: string } | null = null) {
  const escritas: Escrita[] = [];
  const espelho = [
    { name: "lembrete", language: "pt_BR", status: "APPROVED", contract_hash: "antigo", category: "UTILITY" },
  ];
  const from = () => {
    let escrita: Escrita | null = null;
    const q = {
      select: () => q,
      update: (valor: unknown) => {
        escrita = { tipo: "update", valor, filtros: {} };
        escritas.push(escrita);
        return q;
      },
      upsert: (valor: unknown) => {
        escritas.push({ tipo: "upsert", valor, filtros: {} });
        return Promise.resolve({ error: null });
      },
      eq: (coluna: string, v: unknown) => {
        if (escrita) escrita.filtros[coluna] = v;
        return q;
      },
      then: (ok: (r: unknown) => unknown) =>
        Promise.resolve(escrita ? { error: erroNaTroca } : { data: espelho, error: null }).then(ok),
    };
    return q;
  };
  return { escritas, from };
}

const sincronizar = () =>
  syncTemplates({ organizationId: "org-1", wabaId: "waba-1", token: "tok", graphVersion: "v22.0" });

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        data: [
          {
            name: "lembrete",
            language: "pt_BR",
            status: "APPROVED",
            category: "MARKETING",
            components: [{ type: "BODY", text: "Olá" }],
          },
        ],
      }),
    ),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("syncTemplates — categoria trocada pela Meta", () => {
  it("guarda a anterior, no modelo certo e antes do upsert, sem tocar no que a tela grava", async () => {
    const db = banco();
    createAdminClient.mockReturnValue(db);
    await sincronizar();

    expect(db.escritas.map((e) => e.tipo)).toEqual(["update", "upsert"]);
    expect(db.escritas[0]).toMatchObject({
      valor: { previous_category: "UTILITY", category_changed_at: expect.any(String) },
      filtros: { organization_id: "org-1", waba_id: "waba-1", name: "lembrete", language: "pt_BR" },
    });
    const linha = (db.escritas[1]!.valor as Record<string, unknown>[])[0]!;
    expect(linha.category).toBe("MARKETING");
    for (const nossa of ["field_map", "category_requested", "display_name", "header_media_path", "header_media_mime"]) {
      expect(linha, nossa).not.toHaveProperty(nossa);
    }
  });

  it("se guardar a anterior falha, o upsert não roda: a próxima rodada ainda vê a troca", async () => {
    const db = banco({ message: "caiu" });
    createAdminClient.mockReturnValue(db);
    await expect(sincronizar()).rejects.toThrow(/troca de categoria/);
    expect(db.escritas.map((e) => e.tipo)).toEqual(["update"]);
  });
});
