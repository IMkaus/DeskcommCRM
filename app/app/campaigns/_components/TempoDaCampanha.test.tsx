/**
 * F3.4b — o tempo da campanha e o aviso de cobrança, uma frase por caso, nos
 * três idiomas. O aviso de cobrança NUNCA mostra valor: o cliente não vê
 * dinheiro da Meta (D4).
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";

import { AvisoDeCobrancaDaMeta, TempoDaCampanha, duracaoLegivel } from "./TempoDaCampanha";

function emIdioma(locale: string, ui: React.ReactNode) {
  return render(<IdiomaProvider locale={locale}>{ui}</IdiomaProvider>);
}

const estimado = (minutos: number, extra: Partial<{ fora: boolean; esbarra: boolean }> = {}) =>
  ({
    tipo: "estimado",
    minutos,
    termina_em: "2026-12-17T14:30:00.000Z",
    fora_da_janela_agora: extra.fora ?? false,
    esbarra_no_limite_meta: extra.esbarra ?? false,
  }) as const;

describe("duração legível", () => {
  it("minutos, horas e dias", () => {
    const t = (s: string) => s;
    expect(duracaoLegivel(25, t)).toBe("25 min");
    expect(duracaoLegivel(90, t)).toBe("1 h 30 min");
    expect(duracaoLegivel(120, t)).toBe("2 h");
    expect(duracaoLegivel(3 * 24 * 60, t)).toBe("3 dias");
  });
});

describe("aviso de cobrança da Meta", () => {
  it.each([
    ["pt-BR", "Vão sair 500 mensagens de Marketing. A Meta cobra cada mensagem direto no cartão cadastrado na conta do WhatsApp.", "Ver a tabela de preços da Meta"],
    ["es", "Van a salir 500 mensajes de Marketing. Meta cobra cada mensaje directamente en la tarjeta registrada en la cuenta de WhatsApp.", "Ver la tabla de precios de Meta"],
    ["en", "500 Marketing messages will be sent. Meta charges each message directly to the card on file in the WhatsApp account.", "See Meta's pricing table"],
  ])("%s: quantas e de que categoria, com o link da Meta e sem valor", (locale, frase, link) => {
    emIdioma(locale, <AvisoDeCobrancaDaMeta quantas={500} categoria="MARKETING" />);
    const aviso = screen.getByTestId("aviso-de-cobranca");
    expect(aviso).toHaveTextContent(frase);
    expect(screen.getByRole("link", { name: link })).toHaveAttribute(
      "href",
      "https://developers.facebook.com/docs/whatsapp/pricing",
    );
    expect(aviso.textContent).not.toMatch(/R\$|US\$|\$|€|USD|BRL/);
  });

  it("uma mensagem fica no singular", () => {
    emIdioma("pt-BR", <AvisoDeCobrancaDaMeta quantas={1} categoria="UTILITY" />);
    expect(screen.getByTestId("aviso-de-cobranca")).toHaveTextContent("Vai sair 1 mensagem de Utilidade.");
  });

  it("categoria desconhecida não inventa", () => {
    emIdioma("pt-BR", <AvisoDeCobrancaDaMeta quantas={3} categoria={null} />);
    expect(screen.getByTestId("aviso-de-cobranca")).toHaveTextContent("Vão sair 3 mensagens pelo número oficial.");
  });
});

describe("tempo da campanha rodando", () => {
  it.each([
    ["pt-BR", "Leva cerca de 1 h 30 min.", "Faltam 300 de 500."],
    ["es", "Tarda cerca de 1 h 30 min.", "Faltan 300 de 500."],
    ["en", "Takes about 1 h 30 min.", "300 of 500 left."],
  ])("%s: leva cerca de e faltam", (locale, leva, faltam) => {
    emIdioma(locale, <TempoDaCampanha estimativa={estimado(90)} faltam={300} total={500} />);
    const tempo = screen.getByTestId("tempo-da-campanha");
    expect(tempo).toHaveTextContent(leva);
    expect(tempo).toHaveTextContent(faltam);
  });

  it.each([
    ["pt-BR", "Aguardando o limite diário da Meta."],
    ["es", "Esperando el límite diario de Meta."],
    ["en", "Waiting for Meta's daily limit."],
  ])("%s: aguardando o limite", (locale, frase) => {
    emIdioma(locale, <TempoDaCampanha estimativa={{ tipo: "aguardando_limite" }} faltam={10} total={20} />);
    expect(screen.getByTestId("tempo-da-campanha")).toHaveTextContent(frase);
  });

  it.each([
    ["pt-BR", "Fora do horário de envio."],
    ["es", "Fuera del horario de envío."],
    ["en", "Outside sending hours."],
  ])("%s: fora do horário", (locale, frase) => {
    emIdioma(locale, <TempoDaCampanha estimativa={estimado(600, { fora: true })} faltam={10} total={20} />);
    expect(screen.getByTestId("tempo-da-campanha")).toHaveTextContent(frase);
  });

  it("avisa quando vai esbarrar no limite no caminho", () => {
    emIdioma("pt-BR", <TempoDaCampanha estimativa={estimado(2000, { esbarra: true })} faltam={900} total={900} />);
    expect(screen.getByTestId("tempo-da-campanha")).toHaveTextContent("vai esbarrar no limite diário da Meta");
  });

  it("sem previsão não inventa prazo; nada a enviar não mostra nada", () => {
    const { container, unmount } = emIdioma(
      "pt-BR",
      <TempoDaCampanha estimativa={{ tipo: "sem_previsao" }} faltam={5} total={5} />,
    );
    expect(container).not.toHaveTextContent("Leva cerca de");
    expect(container).toHaveTextContent("Faltam 5 de 5.");
    unmount();
    const vazio = emIdioma("pt-BR", <TempoDaCampanha estimativa={{ tipo: "nada" }} faltam={0} total={5} />);
    expect(vazio.container).toBeEmptyDOMElement();
  });
});
