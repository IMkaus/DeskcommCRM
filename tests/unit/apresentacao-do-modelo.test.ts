import { describe, expect, it } from "vitest";

import {
  cabeNoCrm,
  cabeNoPassoAPasso,
  estadoDoModelo,
  NOME_DO_ESTADO,
  nomeLegivel,
  podeEditar,
  slugDoNome,
} from "@/lib/channels/meta/apresentacao-do-modelo";
import { MODELOS_PRONTOS } from "@/lib/channels/meta/modelos-prontos";

const corpo = (text: string) => ({ type: "BODY", text });
const botoes = (...buttons: object[]) => ({ type: "BUTTONS", buttons });
const rapida = (text: string) => ({ type: "QUICK_REPLY", text });

describe("o nome que a pessoa lê e o nome que a Meta recebe", () => {
  it("tira acento, espaço e pontuação", () => {
    expect(slugDoNome("  Confirmação de Horário (manhã)! ")).toBe("confirmacao_de_horario_manha");
    expect(slugDoNome("!!!")).toBe("");
  });

  it("volta a ser legível; modelo pronto recupera o acento", () => {
    expect(nomeLegivel("promo_de_natal")).toBe("Promo de natal");
    for (const m of MODELOS_PRONTOS) expect(nomeLegivel(slugDoNome(m.titulo))).toBe(m.titulo);
    expect(nomeLegivel("___")).toBe("___");
  });
});

describe("o estado", () => {
  it("vocabulário novo da Meta não derruba a tela", () => {
    expect(NOME_DO_ESTADO[estadoDoModelo("approved")]).toBe("Aprovado");
    expect(estadoDoModelo("LIMIT_EXCEEDED")).toBe("OUTRO");
    expect(estadoDoModelo("toString")).toBe("OUTRO");
  });

  it("em análise não se edita: a Meta recusa", () => {
    expect(["APPROVED", "REJECTED", "PAUSED"].every(podeEditar)).toBe(true);
    expect(["PENDING", "DISABLED", "IN_APPEAL"].some(podeEditar)).toBe(false);
  });
});

describe("o que cabe em cada editor", () => {
  it("texto com campo nosso e resposta rápida cabe no passo a passo", () => {
    const c = [corpo("Oi, {{1}}!"), botoes(rapida("Sim"))];
    expect(cabeNoPassoAPasso(c, { "1": "primeiro_nome" })).toBe(true);
    expect(cabeNoPassoAPasso([corpo("Oi!")], null)).toBe(true);
  });

  it("variável sem campo, rodapé, título ou link vão para a página única", () => {
    expect(cabeNoPassoAPasso([corpo("Oi, {{1}}!")], null)).toBe(false);
    for (const extra of [
      { type: "FOOTER", text: "Rodapé" },
      { type: "HEADER", format: "TEXT", text: "Título" },
      botoes({ type: "URL", text: "Ver", url: "https://a.com" }),
    ]) {
      expect(cabeNoPassoAPasso([corpo("Oi!"), extra], null), JSON.stringify(extra)).toBe(false);
      expect(cabeNoCrm([corpo("Oi!"), extra]), JSON.stringify(extra)).toBe(true);
    }
  });

  it("colchete escrito no painel da Meta não vira campo por engano", () => {
    expect(cabeNoPassoAPasso([corpo("Veja [aqui]")], null)).toBe(false);
  });

  it("o que sairia mutilado da nossa edição não se edita aqui", () => {
    for (const c of [
      [corpo("Oi!"), { type: "CAROUSEL", cards: [] }],
      [corpo("Oi, {{nome}}!")],
      [corpo("Oi!"), { type: "HEADER", format: "LOCATION" }],
      [corpo("Oi!"), botoes({ type: "OTP", text: "Copiar" })],
      [corpo("Oi!"), botoes({ type: "URL", text: "Ver", url: "https://a.com/{{1}}" })],
      [corpo("Oi!"), botoes(rapida("1"), rapida("2"), rapida("3"), rapida("4"))],
      [],
    ]) {
      expect(cabeNoCrm(c), JSON.stringify(c)).toBe(false);
    }
  });
});
