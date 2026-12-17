import { describe, expect, it } from "vitest";

import {
  CAMPOS_DO_MODELO,
  camposDoModelo,
  campoNaPonta,
  paraMarcado,
  paraPosicional,
  soEnvioIndividual,
  valorDoCampo,
} from "@/lib/channels/meta/campos-do-modelo";
import { MODELOS_PRONTOS } from "@/lib/channels/meta/modelos-prontos";
import { lerConteudo, montarComponents } from "@/lib/channels/template-conteudo";
import { problemasDoModelo } from "@/lib/channels/limites-do-modelo";

describe("paraPosicional — o leigo escreve [Nome do cliente], a Meta recebe {{1}}", () => {
  it("numera na ordem em que aparece e devolve os exemplos", () => {
    const r = paraPosicional("Oi, [Nome do cliente]! Sua consulta é [Data] às [Horário]. Confirma?");
    expect(r).toEqual({
      ok: true,
      corpo: "Oi, {{1}}! Sua consulta é {{2}} às {{3}}. Confirma?",
      campos: { "1": "primeiro_nome", "2": "data", "3": "horario" },
      exemplos: ["Maria", "18/12", "14h30"],
    });
  });

  it("campo repetido reusa o mesmo número", () => {
    const r = paraPosicional("[Nome do cliente], é você, [Nome do cliente]?");
    expect(r).toMatchObject({ ok: true, corpo: "{{1}}, é você, {{1}}?", campos: { "1": "primeiro_nome" } });
  });

  it("aceita maiúsculas, acento e espaço trocados por quem digita", () => {
    expect(paraPosicional("às [ horario ].")).toMatchObject({ ok: true, corpo: "às {{1}}." });
  });

  it("campo que não existe é erro com o nome dele, nunca vai cru para a Meta", () => {
    expect(paraPosicional("Oi [Nome do pet]")).toEqual({ ok: false, desconhecido: "[Nome do pet]" });
    expect(paraPosicional("Oi {{1}}")).toEqual({ ok: false, desconhecido: "{{1}}" });
  });

  it("texto sem campo passa igual", () => {
    expect(paraPosicional("Bom dia!")).toEqual({ ok: true, corpo: "Bom dia!", campos: {}, exemplos: [] });
  });
});

describe("paraMarcado — reabre o modelo no passo a passo", () => {
  it("ida e volta devolve o mesmo texto", () => {
    const texto = "Oi, [Nome do cliente]! Dia [Data], [Nome do cliente].";
    const r = paraPosicional(texto);
    if (!r.ok) throw new Error("esperava ok");
    expect(paraMarcado(r.corpo, r.campos)).toBe(texto);
  });

  it("variável sem campo conhecido não reabre: null", () => {
    expect(paraMarcado("Oi {{1}} e {{2}}", { "1": "primeiro_nome" })).toBeNull();
  });
});

describe("camposDoModelo — o mapa só vale para o corpo a que ele se refere", () => {
  const components = [{ type: "BODY", text: "Oi {{1}}, tudo bem?" }];
  it("vale quando o corpo é o mesmo", () => {
    expect(
      camposDoModelo(components, { corpo: "Oi {{1}}, tudo bem?", campos: { "1": "primeiro_nome" } }),
    ).toEqual({ "1": "primeiro_nome" });
  });
  it("corpo alterado no painel da Meta derruba o mapa", () => {
    expect(
      camposDoModelo(components, { corpo: "Pedido {{1}}", campos: { "1": "primeiro_nome" } }),
    ).toBeNull();
  });
  it.each([null, undefined, "x", [], { corpo: 1 }, { corpo: "Oi {{1}}, tudo bem?", campos: { "1": "cpf" } }])(
    "mapa malformado (%j) não lança e não vale",
    (cru) => expect(camposDoModelo(components, cru)).toBeNull(),
  );
});

describe("valor e uso dos campos", () => {
  it("nome vem do contato; data e horário a pessoa preenche", () => {
    expect(valorDoCampo("primeiro_nome", "Maria José Souza")).toBe("Maria");
    expect(valorDoCampo("nome_completo", "Maria José Souza")).toBe("Maria José Souza");
    expect(valorDoCampo("primeiro_nome", "+55 11 98765-4321")).toBe("");
    expect(valorDoCampo("data", "Maria")).toBe("");
  });
  it("data ou horário tornam o modelo só de envio individual", () => {
    expect(soEnvioIndividual({ "1": "primeiro_nome" })).toBe(false);
    expect(soEnvioIndividual({ "1": "primeiro_nome", "2": "horario" })).toBe(true);
  });
  it("avisa quando a mensagem começa ou termina com um campo", () => {
    expect(campoNaPonta("[Nome do cliente], bom dia.")).toBe(true);
    expect(campoNaPonta("Até amanhã, [Nome do cliente]")).toBe(true);
    expect(campoNaPonta("Oi, [Nome do cliente]!")).toBe(false);
  });
});

describe("modelos prontos", () => {
  it("são cinco, três de Utilidade e dois de Marketing", () => {
    expect(MODELOS_PRONTOS.map((m) => m.categoria).sort()).toEqual([
      "MARKETING", "MARKETING", "UTILITY", "UTILITY", "UTILITY",
    ]);
  });
  it.each(MODELOS_PRONTOS.map((m) => [m.id, m] as const))(
    "%s monta, tem exemplo para toda variável e passa nos limites da Meta",
    (_id, m) => {
      const r = paraPosicional(m.texto);
      if (!r.ok) throw new Error(r.desconhecido);
      expect(campoNaPonta(m.texto)).toBe(false);
      const c = lerConteudo(
        montarComponents({
          body: r.corpo,
          exemplos: r.exemplos,
          botoes: m.botoes.map((texto) => ({ tipo: "quick_reply" as const, texto })),
        }),
      );
      expect(problemasDoModelo({ corpo: c.body, botoes: c.botoes, exemplos: c.exemplos })).toEqual([]);
      // Marketing é para campanha: não pode depender de data ou horário.
      if (m.categoria === "MARKETING") expect(soEnvioIndividual(r.campos)).toBe(false);
    },
  );
  it("a tabela de campos não repete rótulo", () => {
    expect(new Set(CAMPOS_DO_MODELO.map((c) => c.rotulo)).size).toBe(CAMPOS_DO_MODELO.length);
  });
});
