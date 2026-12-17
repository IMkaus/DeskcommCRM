/**
 * F2.2 — na tela da campanha, o cabeçalho com arquivo guardado no modelo não
 * trava o salvar: sem origem, o envio usa o arquivo.
 */
import { describe, expect, it } from "vitest";

import { variaveisIncompletas } from "@/app/app/campaigns/_components/ModeloDaCampanha";
import type { ModeloParaCampanha } from "@/hooks/campanhas/useCampanhas";

const base = {
  name: "oferta",
  language: "pt_BR",
  status: "APPROVED",
  category: "MARKETING",
  aprovado: true,
  parameter_format: "POSITIONAL",
  components: [],
  saved_values: {},
};
const cabecalho = { chave: "header:1", rotulo: "a mídia do cabeçalho", tipo: "midia" as const, origens: ["fixed" as const], contexto_antes: "", contexto_depois: "" };

describe("variaveisIncompletas", () => {
  it("cabeçalho com arquivo guardado e sem origem: completo", () => {
    const modelo = { ...base, variaveis: [{ ...cabecalho, arquivo_guardado: true }] } as ModeloParaCampanha;
    expect(variaveisIncompletas(modelo, {})).toEqual([]);
  });

  it("sem arquivo guardado, o cabeçalho sem origem trava", () => {
    const modelo = { ...base, variaveis: [cabecalho] } as ModeloParaCampanha;
    expect(variaveisIncompletas(modelo, {})).toHaveLength(1);
  });

  it("com arquivo guardado, escolher link e deixá-lo vazio ainda trava", () => {
    const modelo = { ...base, variaveis: [{ ...cabecalho, arquivo_guardado: true }] } as ModeloParaCampanha;
    expect(variaveisIncompletas(modelo, { "header:1": { kind: "fixed", value: "" } })).toHaveLength(1);
  });
});
