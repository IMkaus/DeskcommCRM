import { describe, expect, it } from "vitest";

import { modelosQueOFluxoEnvia, type LinhaDeModeloDoCanal } from "./modelos-aprovados";

function linha(id: string, status: string, texto: string): LinhaDeModeloDoCanal {
  return {
    id,
    name: `modelo_${id}`,
    language: "es",
    status,
    parameter_format: "POSITIONAL",
    components: [
      { type: "BODY", text: texto },
      { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Sí" }] },
    ],
  };
}

describe("modelos que um passo de fluxo consegue mandar sozinho", () => {
  it("⭐ só aprovado — o que o turno do fluxo depois pula não é oferecido", () => {
    const lista = modelosQueOFluxoEnvia([
      linha("a", "APPROVED", "Sai por R$ 169,90. ¿Te lo reservamos?"),
      linha("b", "PENDING", "ainda em análise"),
      linha("c", "APPROVED", "Hola {{1}}, ¿seguís interesado?"),
      linha("d", "REJECTED", "recusado"),
    ]);
    expect(lista.map((m) => m.id)).toEqual(["a", "c"]);
  });

  it("devolve o texto que o cliente lê, para escolher pelo conteúdo", () => {
    const [m] = modelosQueOFluxoEnvia([linha("a", "APPROVED", "Sai por R$ 169,90.")]);
    expect(m).toEqual({ id: "a", name: "modelo_a", language: "es", texto: "Sai por R$ 169,90.", variaveis: [] });
  });

  it("modelo com variável de texto entra, com as variáveis e o texto em volta de cada uma", () => {
    const [m] = modelosQueOFluxoEnvia([
      linha("c", "APPROVED", "Olá {{1}}! Recebemos seu pedido de {{2}} por {{3}}."),
    ]);
    expect(m?.variaveis.map((v) => [v.chave, v.marcador, v.noCabecalho])).toEqual([
      ["1", "{{1}}", false],
      ["2", "{{2}}", false],
      ["3", "{{3}}", false],
    ]);
    expect(m?.variaveis[0]?.antes).toContain("Olá");
  });

  it("variável que não é texto (imagem do cabeçalho) fica de fora: o fluxo não tem de onde tirá-la", () => {
    const lista = modelosQueOFluxoEnvia([
      {
        ...linha("e", "APPROVED", "Mirá la foto"),
        components: [
          { type: "HEADER", format: "IMAGE", example: { header_handle: ["https://x/y.jpg"] } },
          { type: "BODY", text: "Mirá la foto" },
        ],
      },
    ]);
    expect(lista).toEqual([]);
  });

  it("F2.2 — imagem do cabeçalho COM arquivo guardado no modelo entra, e a imagem não vira variável do passo", () => {
    const [m] = modelosQueOFluxoEnvia([
      {
        ...linha("f", "APPROVED", "Olá {{1}}"),
        components: [
          { type: "HEADER", format: "IMAGE", example: { header_handle: ["https://x/y.jpg"] } },
          { type: "BODY", text: "Olá {{1}}, mirá la foto" },
        ],
        header_media_path: "org-1/templates/foto.jpg",
        header_media_mime: "image/jpeg",
      },
    ]);
    expect(m?.id).toBe("f");
    expect(m?.variaveis.map((v) => v.chave)).toEqual(["1"]);
  });

  it("F2.2 — arquivo guardado de OUTRO formato (PDF num cabeçalho de imagem) não conta: fica de fora", () => {
    const lista = modelosQueOFluxoEnvia([
      {
        ...linha("g", "APPROVED", "x"),
        components: [
          { type: "HEADER", format: "IMAGE" },
          { type: "BODY", text: "Mirá la foto" },
        ],
        header_media_path: "org-1/templates/doc.pdf",
        header_media_mime: "application/pdf",
      },
    ]);
    expect(lista).toEqual([]);
  });
});
