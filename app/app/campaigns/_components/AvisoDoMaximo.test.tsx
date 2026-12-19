import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AvisoDoMaximo } from "./AvisoDoMaximo";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));

describe("aviso do máximo de contatos", () => {
  it("lista no máximo: avisa que pode ter ficado gente de fora", () => {
    render(<AvisoDoMaximo total={1000} limite={1000} />);
    expect(screen.getByTestId("aviso-do-maximo")).toHaveTextContent("máximo de 1000 contatos");
    expect(screen.getByTestId("aviso-do-maximo")).not.toHaveTextContent("duplique");
  });

  it("campanha pronta: o caminho é duplicar", () => {
    render(<AvisoDoMaximo total={100} limite={100} pronta />);
    expect(screen.getByTestId("aviso-do-maximo")).toHaveTextContent("duplique a campanha");
  });

  it.each([
    [99, 100],
    [100, NaN],
    [0, 0],
  ])("total %s e máximo %s: nada", (total, limite) => {
    const { container } = render(<AvisoDoMaximo total={total} limite={limite} />);
    expect(container).toBeEmptyDOMElement();
  });
});
