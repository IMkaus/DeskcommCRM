/**
 * F3.2 — a qualidade e o limite do número oficial na tela da conexão. Limite
 * que a Meta ainda não informou NÃO some: a tela diz que as campanhas contam
 * 250 até o valor real chegar.
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";

import { QualidadeDoNumero } from "./QualidadeDoNumero";

function abrir(props: Parameters<typeof QualidadeDoNumero>[0], locale = "pt-BR") {
  return render(
    <IdiomaProvider locale={locale}>
      <QualidadeDoNumero {...props} />
    </IdiomaProvider>,
  );
}

describe("qualidade e limite do número oficial", () => {
  it("⭐ limite desconhecido: aviso dos 250", () => {
    abrir({ nota: "desconhecida", limite: null, ilimitado: false });
    expect(screen.getByTestId("qualidade-do-numero")).toHaveTextContent("ainda não classificada");
    expect(screen.getByTestId("limite-presumido")).toHaveTextContent(
      "A Meta ainda não informou o limite deste número. As campanhas contam 250 contatos por 24 h até o valor real chegar.",
    );
  });

  it("⭐ em espanhol", () => {
    abrir({ nota: "desconhecida", limite: null, ilimitado: false }, "es");
    expect(screen.getByTestId("limite-presumido")).toHaveTextContent(
      "Meta aún no informó el límite de este número. Las campañas cuentan 250 contactos por 24 h hasta que llegue el valor real.",
    );
  });

  it("limite conhecido: o número, sem aviso", () => {
    abrir({ nota: "GREEN", limite: 1000, ilimitado: false });
    expect(screen.getByTestId("qualidade-do-numero")).toHaveTextContent("verde");
    expect(screen.getByTestId("qualidade-do-numero")).toHaveTextContent("1.000 contatos novos por 24 h");
    expect(screen.queryByTestId("limite-presumido")).toBeNull();
  });

  it("ilimitado", () => {
    abrir({ nota: "GREEN", limite: null, ilimitado: true });
    expect(screen.getByTestId("qualidade-do-numero")).toHaveTextContent("sem limite de contatos por 24 h");
    expect(screen.queryByTestId("limite-presumido")).toBeNull();
  });

  it("⭐ vermelho: diz que o número saiu das campanhas", () => {
    abrir({ nota: "RED", limite: 250, ilimitado: false });
    expect(screen.getByTestId("qualidade-vermelha")).toHaveTextContent(
      "Este número sai das campanhas até a qualidade se recuperar.",
    );
  });
});
