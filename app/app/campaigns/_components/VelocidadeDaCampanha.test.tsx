/**
 * F3.1 — o ritmo da campanha rápida na tela: o dono escolhe quantas mensagens
 * por minuto, e a estimativa de tempo sai desse número, não de uma constante.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";

import { VelocidadeDaCampanha, minutosParaEnviar, type Velocidade } from "./VelocidadeDaCampanha";

function abrir(valor: Velocidade, ritmo = "20", locale = "pt-BR") {
  const onRitmoChange = vi.fn();
  render(
    <IdiomaProvider locale={locale}>
      <VelocidadeDaCampanha
        valor={valor}
        onChange={() => {}}
        ehOficial
        ritmo={ritmo}
        onRitmoChange={onRitmoChange}
      />
    </IdiomaProvider>,
  );
  return { onRitmoChange };
}

describe("quanto tempo a lista leva", () => {
  it("na rápida, sai do ritmo escolhido", () => {
    expect(minutosParaEnviar(500, "rapida", 20)).toBe(25);
    expect(minutosParaEnviar(500, "rapida", 600)).toBe(1);
  });
  it("ritmo nulo é o padrão do despacho (360 por minuto)", () => {
    expect(minutosParaEnviar(500, "rapida", null)).toBe(2);
  });
  it("gradual segue uma por minuto", () => {
    expect(minutosParaEnviar(500, "gradual")).toBe(500);
  });
});

describe("o campo de mensagens por minuto", () => {
  it("⭐ aparece na rápida, com o valor e a estimativa", () => {
    abrir("rapida", "20");
    const campo = screen.getByLabelText("Mensagens por minuto");
    expect(campo).toHaveValue(20);
    expect(screen.getByTestId("ritmo-estimativa")).toHaveTextContent(
      "Neste ritmo, 500 pessoas levam cerca de 25 min.",
    );
  });

  it("mudar o número avisa o formulário", () => {
    const { onRitmoChange } = abrir("rapida", "20");
    fireEvent.change(screen.getByLabelText("Mensagens por minuto"), { target: { value: "600" } });
    expect(onRitmoChange).toHaveBeenCalledWith("600");
  });

  it("não aparece na gradual", () => {
    abrir("gradual");
    expect(screen.queryByLabelText("Mensagens por minuto")).toBeNull();
  });

  it("⭐ em espanhol", () => {
    abrir("rapida", "30", "es");
    expect(screen.getByLabelText("Mensajes por minuto")).toHaveValue(30);
    expect(screen.getByTestId("ritmo-estimativa")).toHaveTextContent(
      "A este ritmo, 500 personas tardan unos 17 min.",
    );
  });
});
