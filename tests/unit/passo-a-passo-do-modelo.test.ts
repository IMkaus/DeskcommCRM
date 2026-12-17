import { describe, expect, it } from "vitest";

import { cabeNoPassoAPasso } from "@/lib/channels/meta/apresentacao-do-modelo";
import { camposBatemComOCorpo } from "@/lib/channels/meta/campos-do-modelo";
import { MODELOS_PRONTOS } from "@/lib/channels/meta/modelos-prontos";
import {
  doModelo,
  doPronto,
  doZero,
  escreverRascunho,
  lerRascunho,
  montarDoPasso,
  problemasDoPasso,
} from "@/lib/channels/meta/passo-a-passo";

const livre = { editando: false, precisaDeMidia: false, nomeEmUso: () => false };
const base = { ...doZero("pt_BR"), nome: "Meu modelo", texto: "Oi, [Nome do cliente]!" };

describe("o passo a passo vira o corpo da rota e volta", () => {
  it.each(MODELOS_PRONTOS.map((m) => [m.id, m] as const))("modelo pronto %s sai sem problema e reabre igual", (_id, m) => {
    const dados = doPronto(m, doZero("pt_BR"));
    expect(problemasDoPasso(dados, livre)).toEqual([]);
    const { components, campos } = montarDoPasso(dados);
    expect(JSON.stringify(components)).not.toContain("[Nome");
    expect(camposBatemComOCorpo(components, campos!)).toBe(true);
    expect(cabeNoPassoAPasso(components, campos)).toBe(true);
    const volta = doModelo({ name: "x", language: "pt_BR", category: m.categoria, components, campos, midia: null });
    expect(volta).toMatchObject({ texto: m.texto, botoes: m.botoes, categoria: m.categoria });
  });

  it("sem campo nenhum, o mapa é nulo", () => {
    expect(montarDoPasso({ ...base, texto: "Oi!" }).campos).toBeNull();
  });
});

describe("o que impede o envio", () => {
  const tipos = (d: typeof base, ctx = livre) => problemasDoPasso(d, ctx).map((p) => `${p.passo}:${p.tipo}`);

  it("aponta o passo onde se conserta", () => {
    expect(tipos({ ...base, texto: " " })).toEqual(["mensagem:vazio"]);
    expect(tipos({ ...base, texto: "Oi, [Nome]" })).toEqual(["mensagem:campo_desconhecido"]);
    expect(tipos({ ...base, texto: "Oi, {{1}}" })).toEqual(["mensagem:campo_desconhecido"]);
    expect(tipos({ ...base, texto: "a".repeat(1025) })).toEqual(["mensagem:limite"]);
    expect(tipos({ ...base, botoes: ["Sim", " sim ", ""] })).toEqual(["botoes:botao_repetido", "botoes:botao_vazio"]);
    expect(tipos({ ...base, botoes: ["a".repeat(26)] })).toEqual(["botoes:limite"]);
    expect(tipos({ ...base, nome: "!!" })).toEqual(["revisar:sem_nome"]);
  });

  it("o campo conta pelo que a Meta recebe, e não pelo rótulo", () => {
    expect(tipos({ ...base, texto: "[Nome do cliente]" + "a".repeat(1019) })).toEqual([]);
  });

  it("nome em uso só vale para modelo novo e no mesmo idioma", () => {
    const nomeEmUso = (slug: string, idioma: string) => slug === "meu_modelo" && idioma === "pt_BR";
    expect(tipos(base, { ...livre, nomeEmUso })).toEqual(["revisar:nome_em_uso"]);
    expect(tipos({ ...base, idioma: "es" }, { ...livre, nomeEmUso })).toEqual([]);
    expect(tipos(base, { ...livre, editando: true, nomeEmUso })).toEqual([]);
  });

  it("modelo com arquivo que só existe na Meta pede o arquivo de novo", () => {
    expect(tipos(base, { ...livre, precisaDeMidia: true })).toEqual(["midia:arquivo_de_novo"]);
  });
});

describe("o rascunho", () => {
  it("vai e volta; vazio, estranho ou corrompido é como não ter", () => {
    expect(lerRascunho(escreverRascunho(base, "botoes"))).toEqual({ dados: base, passo: "botoes" });
    for (const cru of [null, "", "{", "[]", "1", '{"v":1}', escreverRascunho(doZero("pt_BR"), "partida")]) {
      expect(lerRascunho(cru), String(cru)).toBeNull();
    }
  });
});
