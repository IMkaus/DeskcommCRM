import { describe, expect, it } from "vitest";

import { carregarCampanha, duplicarAcao, type CampanhaCarregada } from "./acoes";

/** Guarda o insert e as colunas lidas; nada mais é usado por duplicar. */
function bancada(linha: Record<string, unknown>) {
  const visto = { inserido: null as Record<string, unknown> | null, colunas: "" };
  const consulta = {
    select: (c: string) => ((visto.colunas = c), consulta),
    eq: () => consulta,
    maybeSingle: async () => ({ data: linha, error: null }),
    single: async () => ({ data: { id: "copia" }, error: null }),
    insert: (l: Record<string, unknown>) => ((visto.inserido = l), consulta),
  };
  return { admin: { from: () => consulta } as never, visto };
}

describe("duplicar campanha", () => {
  it("⭐ a cópia leva o ritmo e o prazo de atribuição da original", async () => {
    const original = {
      id: "c1",
      organization_id: "o1",
      name: "Dezembro",
      velocidade: "rapida",
      ritmo_por_minuto: 20,
      atribuicao_dias: 14,
    };
    const { admin, visto } = bancada(original);
    await duplicarAcao(admin, original as unknown as CampanhaCarregada, "u1");
    expect(visto.inserido).toMatchObject({ velocidade: "rapida", ritmo_por_minuto: 20, atribuicao_dias: 14 });
  });

  it("⭐ quem carrega a campanha lê as duas colunas do banco", async () => {
    const { admin, visto } = bancada({ id: "c1" });
    await carregarCampanha(admin, "o1", "c1");
    expect(visto.colunas.split(/,\s*/)).toEqual(expect.arrayContaining(["ritmo_por_minuto", "atribuicao_dias"]));
  });
});
