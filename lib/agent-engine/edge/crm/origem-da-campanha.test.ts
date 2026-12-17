import { describe, expect, it } from "vitest";

import { fraseDaOrigemDaCampanha } from "./origem-da-campanha";

describe("fraseDaOrigemDaCampanha (F4.2)", () => {
  it("nome e objetivo, com as quebras de linha normalizadas", () => {
    expect(fraseDaOrigemDaCampanha("Dezembro", "Agendar uma\n  avaliação\r\n\tgratuita  ")).toBe(
      'Esta conversa começou pela campanha "Dezembro". Objetivo: Agendar uma avaliação gratuita.',
    );
  });

  it("objetivo terminado em pontuação não ganha outro ponto", () => {
    expect(fraseDaOrigemDaCampanha("A", "Marcar o retorno.")).toBe(
      'Esta conversa começou pela campanha "A". Objetivo: Marcar o retorno.',
    );
    expect(fraseDaOrigemDaCampanha("A", "Pode vir hoje?")).toBe(
      'Esta conversa começou pela campanha "A". Objetivo: Pode vir hoje?',
    );
  });

  it("sem objetivo (nulo, vazio ou só espaço): só a primeira frase", () => {
    for (const vazio of [null, "", "  \n "]) {
      expect(fraseDaOrigemDaCampanha("Sem", vazio)).toBe('Esta conversa começou pela campanha "Sem".');
    }
  });

  it("nome com quebra de linha também é normalizado", () => {
    expect(fraseDaOrigemDaCampanha("Black\nFriday", null)).toBe(
      'Esta conversa começou pela campanha "Black Friday".',
    );
  });
});
