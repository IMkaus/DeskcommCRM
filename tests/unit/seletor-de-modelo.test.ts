import { describe, expect, it } from "vitest";

import {
  camposDoEnvio,
  camposFaltando,
  comecoDoTexto,
  emAnalise,
  filtrarModelos,
  valoresIniciais,
  type ModeloDaConversa,
} from "@/lib/inbox/seletor-de-modelo";

const corpo = (texto: string, exemplos?: string[]) => ({
  type: "BODY",
  text: texto,
  ...(exemplos ? { example: { body_text: [exemplos] } } : {}),
});

const lembrete: ModeloDaConversa = {
  name: "confirmar_horario",
  language: "pt_BR",
  status: "APPROVED",
  category: "UTILITY",
  components: [corpo("Oi {{1}}, seu horário é {{2}} às {{3}}.", ["Maria", "18/12", "14h30"])],
  slots: [
    { key: "1", expects: "text", onde: "corpo", valueKey: "1" },
    { key: "2", expects: "text", onde: "corpo", valueKey: "2" },
    { key: "3", expects: "text", onde: "corpo", valueKey: "3" },
  ],
  campos: { "1": "primeiro_nome", "2": "data", "3": "horario" },
};

describe("camposDoEnvio", () => {
  it("com o mapa do passo a passo: nome do campo e o primeiro nome do contato", () => {
    const campos = camposDoEnvio(lembrete, "Maria Souza");
    expect(campos.map((c) => c.rotulo)).toEqual(["Nome do cliente", "Data", "Horário"]);
    expect(valoresIniciais(campos)).toEqual({ "1": "Maria", "2": "", "3": "" });
  });

  it("contato sem nome: o campo fica vazio e conta como faltando", () => {
    const campos = camposDoEnvio(lembrete, null);
    expect(valoresIniciais(campos)["1"]).toBe("");
    expect(camposFaltando(campos, valoresIniciais(campos)).map((c) => c.valueKey)).toEqual(["1", "2", "3"]);
  });

  it("sem mapa: 'Campo 1' com o exemplo aprovado como dica", () => {
    const campos = camposDoEnvio({ ...lembrete, campos: null }, "Maria");
    expect(campos[0]).toMatchObject({ rotulo: "Campo 1", dica: "Maria", inicial: "" });
    expect(campos[2]).toMatchObject({ rotulo: "Campo 3", dica: "14h30" });
  });

  it("cabeçalho de mídia com arquivo guardado: nenhum campo de link", () => {
    const comImagem: ModeloDaConversa = {
      ...lembrete,
      slots: [{ key: "1", expects: "image", onde: "cabeçalho", valueKey: "header:1" }, ...lembrete.slots!],
      midia: { url: "https://assinado/x.jpg", mime: "image/jpeg" },
    };
    expect(camposDoEnvio(comImagem, "Maria").map((c) => c.valueKey)).toEqual(["1", "2", "3"]);
  });

  it("cabeçalho de mídia sem arquivo: pede o link, com o salvo já preenchido", () => {
    const semArquivo: ModeloDaConversa = {
      ...lembrete,
      slots: [{ key: "1", expects: "image", onde: "cabeçalho", valueKey: "header:1" }],
      savedValues: { "header:1": "https://salvo/x.jpg" },
      midia: null,
    };
    expect(camposDoEnvio(semArquivo, null)).toEqual([
      expect.objectContaining({ valueKey: "header:1", tipo: "link", inicial: "https://salvo/x.jpg", podeSalvar: true }),
    ]);
  });
});

describe("lista", () => {
  const lista: ModeloDaConversa[] = [
    lembrete,
    { ...lembrete, name: "promo_natal", components: [corpo("Natal com 20% de desconto")] },
    { ...lembrete, name: "boas_vindas", status: "PENDING", components: [corpo("Bem-vindo à loja")] },
  ];

  it("busca pelo nome legível, pelo técnico e pelo texto, sem acento", () => {
    expect(filtrarModelos(lista, "horario").map((m) => m.name)).toEqual(["confirmar_horario"]);
    expect(filtrarModelos(lista, "DESCONTO").map((m) => m.name)).toEqual(["promo_natal"]);
    expect(filtrarModelos(lista, "  ")).toHaveLength(3);
  });

  it("conta os que estão em análise", () => {
    expect(emAnalise(lista)).toBe(1);
  });

  it("começo do texto em uma linha, cortado", () => {
    expect(comecoDoTexto({ ...lembrete, components: [corpo("a\n\nb ".repeat(40))] }, 10)).toBe("a b a b a…");
  });
});
