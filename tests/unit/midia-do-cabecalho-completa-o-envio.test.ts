/**
 * F2.2 — a mídia do cabeçalho sai do arquivo guardado no modelo, sem ninguém
 * colar link. Regra pura: quando completar, com que caminho, e quando NÃO.
 */
import { describe, expect, it, vi } from "vitest";

import {
  CHAVE_DA_MIDIA_DO_CABECALHO,
  completarMidiaDoCabecalho,
  ehArquivoDeModeloDaOrganizacao,
  midiaDoCabecalhoParaOEnvio,
} from "@/lib/channels/arquivo-do-modelo";

const ORG = "11111111-1111-4111-8111-111111111111";
const OUTRA = "22222222-2222-4222-8222-222222222222";
const ARQ = "3f2b8c1e-0d4a-4c6b-9e1f-7a8b9c0d1e2f";
const CAMINHO = `${ORG}/templates/${ARQ}.jpg`;

function linha(over: Partial<{ formato: string; path: string | null; mime: string | null }> = {}) {
  return {
    components: [
      { type: "HEADER", format: over.formato ?? "IMAGE" },
      { type: "BODY", text: "Olá {{1}}" },
    ],
    header_media_path: over.path === undefined ? CAMINHO : over.path,
    header_media_mime: over.mime === undefined ? "image/jpeg" : over.mime,
  };
}

describe("midiaDoCabecalhoParaOEnvio", () => {
  it("cabeçalho de imagem sem valor e com arquivo guardado: usa o arquivo", () => {
    expect(midiaDoCabecalhoParaOEnvio(linha(), { "1": "Ana" }, ORG)).toEqual({ path: CAMINHO, mime: "image/jpeg" });
  });

  it("quem mandou link continua mandando: o valor vence o arquivo", () => {
    expect(midiaDoCabecalhoParaOEnvio(linha(), { [CHAVE_DA_MIDIA_DO_CABECALHO]: "https://x.test/a.jpg" }, ORG)).toBeNull();
  });

  it("valor em branco conta como vazio", () => {
    expect(midiaDoCabecalhoParaOEnvio(linha(), { [CHAVE_DA_MIDIA_DO_CABECALHO]: "  " }, ORG)).not.toBeNull();
  });

  it("sem arquivo guardado: nada a completar", () => {
    expect(midiaDoCabecalhoParaOEnvio(linha({ path: null }), {}, ORG)).toBeNull();
  });

  it("arquivo de imagem num cabeçalho que virou vídeo: não serve", () => {
    expect(midiaDoCabecalhoParaOEnvio(linha({ formato: "VIDEO" }), {}, ORG)).toBeNull();
  });

  it("caminho de OUTRA organização nunca é usado", () => {
    expect(midiaDoCabecalhoParaOEnvio(linha({ path: `${OUTRA}/templates/${ARQ}.jpg` }), {}, ORG)).toBeNull();
  });

  it("caminho fora de templates/ (anexo de conversa) nunca é usado", () => {
    expect(midiaDoCabecalhoParaOEnvio(linha({ path: `${ORG}/conversa/${ARQ}.jpg` }), {}, ORG)).toBeNull();
  });
});

describe("ehArquivoDeModeloDaOrganizacao", () => {
  it.each([
    [CAMINHO, true],
    [`${ORG}/templates/../${OUTRA}/templates/${ARQ}.jpg`, false],
    [`${ORG}/templates/${ARQ}.exe`, false],
    [`${OUTRA}/templates/${ARQ}.jpg`, false],
    [`${ORG}/templates/nome-qualquer.jpg`, false],
  ])("%s → %s", (caminho, esperado) => {
    expect(ehArquivoDeModeloDaOrganizacao(caminho, ORG)).toBe(esperado);
  });
});

describe("completarMidiaDoCabecalho", () => {
  it("assina na hora e põe o link no slot do cabeçalho, sem mexer no resto", async () => {
    const assinar = vi.fn(async (p: string) => `https://storage.test/sign/${p}?token=t`);
    const r = await completarMidiaDoCabecalho(linha(), { "1": "Ana" }, ORG, assinar);
    expect(assinar).toHaveBeenCalledWith(CAMINHO);
    expect(r.values).toEqual({ "1": "Ana", [CHAVE_DA_MIDIA_DO_CABECALHO]: `https://storage.test/sign/${CAMINHO}?token=t` });
    expect(r.midia).toEqual({ path: CAMINHO, mime: "image/jpeg" });
  });

  it("sem o que completar não assina nada", async () => {
    const assinar = vi.fn(async () => "x");
    const valores = { [CHAVE_DA_MIDIA_DO_CABECALHO]: "https://x.test/a.jpg" };
    const r = await completarMidiaDoCabecalho(linha(), valores, ORG, assinar);
    expect(assinar).not.toHaveBeenCalled();
    expect(r).toEqual({ values: valores, midia: null });
  });

  it("linha ausente (modelo fora do espelho) devolve os valores como vieram", async () => {
    const r = await completarMidiaDoCabecalho(null, { "1": "Ana" }, ORG, async () => "x");
    expect(r).toEqual({ values: { "1": "Ana" }, midia: null });
  });
});
