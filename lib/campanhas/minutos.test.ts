import { describe, expect, it } from "vitest";

import { minutosParaSegundos, segundosParaMinutos } from "./minutos";

describe("intervalo em minutos na tela, em segundos no banco", () => {
  it("minutos inteiros e fracionados, com ponto ou vírgula", () => {
    expect(minutosParaSegundos("2")).toBe(120);
    expect(minutosParaSegundos("1,5")).toBe(90);
    expect(minutosParaSegundos(" 2.5 ")).toBe(150);
  });

  it("vazio é null: herda o ritmo do número", () => {
    expect(minutosParaSegundos("")).toBeNull();
    expect(minutosParaSegundos("  ")).toBeNull();
  });

  it("lixo ou zero não vira intervalo", () => {
    expect(minutosParaSegundos("abc")).toBeNull();
    expect(minutosParaSegundos("0")).toBeNull();
    expect(minutosParaSegundos("-3")).toBeNull();
  });

  it("volta para a tela sem perder o que estava salvo em segundos", () => {
    expect(segundosParaMinutos(120)).toBe("2");
    expect(segundosParaMinutos(90)).toBe("1.5");
    expect(segundosParaMinutos(100)).toBe("1.67");
    expect(segundosParaMinutos(null)).toBe("");
  });
});
