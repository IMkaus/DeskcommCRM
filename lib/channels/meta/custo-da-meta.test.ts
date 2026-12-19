import { describe, expect, it } from "vitest";

import { decimalParaMicros, lerCustoDoPeriodo, lerLinhasDoCusto, totalizarCusto, type LinhaDoCustoDaMeta } from "./custo-da-meta";

function linha(parcial: Partial<LinhaDoCustoDaMeta>): LinhaDoCustoDaMeta {
  return {
    organization_id: "org-a",
    channel_session_id: "num-1",
    dia: "2026-12-01",
    categoria: "marketing",
    pais: "BR",
    mensagens: 1,
    cobradas: 1,
    preco_micros: 62500,
    moeda: "USD",
    ...parcial,
  };
}

describe("totalizarCusto (F3.6)", () => {
  it("multiplica cobradas pelo preço vigente, em micros, por moeda", () => {
    const t = totalizarCusto([linha({ mensagens: 3, cobradas: 3 })], (l) => l.organization_id);
    expect(t.get("org-a")).toEqual({ mensagens: 3, cobradas: 3, micros: { USD: 187500 }, cobradasSemPreco: 0 });
  });

  it("categoria sem preço NÃO vira zero: conta em cobradasSemPreco e não entra em micros", () => {
    const t = totalizarCusto(
      [linha({ categoria: "utility", mensagens: 4, cobradas: 4, preco_micros: null, moeda: null })],
      (l) => l.organization_id,
    );
    const total = t.get("org-a")!;
    expect(total.cobradasSemPreco).toBe(4);
    expect(total.micros).toEqual({});
    expect("USD" in total.micros).toBe(false);
  });

  it("mensagem gratuita sem preço não é 'sem preço': nada a cobrar", () => {
    const t = totalizarCusto(
      [linha({ categoria: "service", mensagens: 5, cobradas: 0, preco_micros: null, moeda: null })],
      (l) => l.organization_id,
    );
    expect(t.get("org-a")).toEqual({ mensagens: 5, cobradas: 0, micros: {}, cobradasSemPreco: 0 });
  });

  it("separa moedas e soma por chave (organização ou categoria)", () => {
    const linhas = [
      linha({ cobradas: 2, mensagens: 2 }),
      linha({ organization_id: "org-b", cobradas: 1, mensagens: 1, preco_micros: 1000000, moeda: "BRL" }),
      linha({ categoria: "utility", cobradas: 1, mensagens: 2, preco_micros: 8000 }),
    ];
    const porOrg = totalizarCusto(linhas, (l) => l.organization_id);
    expect(porOrg.get("org-a")).toEqual({ mensagens: 4, cobradas: 3, micros: { USD: 133000 }, cobradasSemPreco: 0 });
    expect(porOrg.get("org-b")!.micros).toEqual({ BRL: 1000000 });

    const porCategoria = totalizarCusto(linhas, (l) => l.categoria ?? "");
    expect(porCategoria.get("marketing")!.micros).toEqual({ USD: 125000, BRL: 1000000 });
    expect(porCategoria.get("utility")!.micros).toEqual({ USD: 8000 });
  });
});

describe("lerLinhasDoCusto", () => {
  it("converte bigint que chega como texto e mantém o nulo do preço", () => {
    const [l] = lerLinhasDoCusto([
      { organization_id: "o", channel_session_id: null, dia: "2026-12-01", categoria: null, pais: "*", mensagens: "7", cobradas: "2", preco_micros: null, moeda: null },
    ]);
    expect(l).toMatchObject({ mensagens: 7, cobradas: 2, preco_micros: null, categoria: null });
  });

  it("devolve lista vazia para o que não é lista", () => {
    expect(lerLinhasDoCusto(null)).toEqual([]);
  });
});

describe("decimalParaMicros", () => {
  it.each([
    ["0.0625", 62500],
    ["0,0625", 62500],
    ["1", 1000000],
    [" 0.5 ", 500000],
    ["0.000001", 1],
  ])("%s → %d", (entrada, esperado) => {
    expect(decimalParaMicros(entrada)).toBe(esperado);
  });

  it.each(["", "abc", "-1", "0.0000001", "1e3", "1.2.3"])("recusa %j", (entrada) => {
    expect(decimalParaMicros(entrada)).toBeNull();
  });
});

describe("lerCustoDoPeriodo", () => {
  /** Corta em 1.000 por resposta, como o PostgREST. */
  function admin(total: number, falhaNaPagina = -1) {
    const todas = Array.from({ length: total }, (_, i) => linha({ dia: String(i) }));
    let pagina = -1;
    const q = {
      order: () => q,
      range: async (de: number, ate: number) => {
        pagina += 1;
        if (pagina === falhaNaPagina) return { data: null, error: { message: "caiu" }, count: null };
        return { data: todas.slice(de, Math.min(ate + 1, de + 1000)), error: null, count: pagina === 0 ? total : null };
      },
    };
    return { rpc: () => q } as never;
  }

  it("⭐ 2.500 linhas: soma todas, não só as 1.000 da primeira resposta", async () => {
    const r = await lerCustoDoPeriodo(admin(2_500), "2026-01-01", "2026-12-31");
    expect(r.erro).toBeNull();
    expect(totalizarCusto(r.linhas, () => "t").get("t")!.mensagens).toBe(2_500);
  });

  it("falha no meio: erro, e nenhuma soma parcial", async () => {
    expect(await lerCustoDoPeriodo(admin(2_500, 1), "2026-01-01", "2026-12-31")).toEqual({ linhas: [], erro: "caiu" });
  });
});
