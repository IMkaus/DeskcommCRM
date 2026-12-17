/**
 * F3.5 — a tela de vendas separa quem respondeu antes de fechar de quem não
 * respondeu, por moeda, e a janela de dias sai pelo PATCH da campanha.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { VendasDaCampanha } from "./VendasDaCampanha";

const estado = vi.hoisted(() => ({
  vendas: {
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
    data: undefined as unknown,
  },
  editar: vi.fn(),
}));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/campanhas/useCampanhas", () => ({
  useVendasDaCampanha: () => estado.vendas,
  useEditarCampanha: () => ({ mutate: estado.editar, isPending: false }),
}));

const linha = (l: Record<string, unknown>) => ({
  currency: "BRL",
  vendas_com_resposta: 0,
  valor_com_resposta_cents: 0,
  vendas_sem_resposta: 0,
  valor_sem_resposta_cents: 0,
  ...l,
});

beforeEach(() => {
  estado.editar.mockReset();
  estado.vendas.isPending = false;
  estado.vendas.isError = false;
});

describe("VendasDaCampanha", () => {
  it("mostra respondeu e não respondeu separados, uma linha por moeda", () => {
    estado.vendas.data = {
      atribuicao_dias: 7,
      moedas: [
        linha({ vendas_com_resposta: 2, valor_com_resposta_cents: 150_000, vendas_sem_resposta: 1, valor_sem_resposta_cents: 9_900 }),
        linha({ currency: "USD", vendas_sem_resposta: 1, valor_sem_resposta_cents: 5_000 }),
      ],
    };
    render(<VendasDaCampanha id="c1" />);

    const com = screen.getAllByTestId("vendas-com-resposta").map((e) => e.textContent?.replace(/\s/g, " "));
    const sem = screen.getAllByTestId("vendas-sem-resposta").map((e) => e.textContent?.replace(/\s/g, " "));
    expect(com[0]).toMatch(/1\.500,00.*2 vendas/);
    expect(sem[0]).toMatch(/99,00.*1 venda$/);
    expect(sem[1]).toMatch(/50\.00|50,00/);
    expect(sem[1]).toMatch(/US\$|\$/);
    expect(screen.getByText("Responderam antes de fechar")).toBeTruthy();
    expect(screen.getByText("Não responderam")).toBeTruthy();
    expect(screen.getByText(/até 7 dias depois do envio/)).toBeTruthy();
  });

  it("sem venda: diz que não há, e a janela continua editável", () => {
    estado.vendas.data = { atribuicao_dias: 7, moedas: [] };
    render(<VendasDaCampanha id="c1" />);

    expect(screen.getByText("Nenhuma venda atribuída a esta campanha até agora.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Janela de vendas (dias)"), { target: { value: "14" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(estado.editar).toHaveBeenCalledWith({ atribuicao_dias: 14 });
  });

  it("fora de 1 a 30 não salva e avisa", () => {
    estado.vendas.data = { atribuicao_dias: 7, moedas: [] };
    render(<VendasDaCampanha id="c1" />);

    fireEvent.change(screen.getByLabelText("Janela de vendas (dias)"), { target: { value: "31" } });
    const salvar = screen.getByRole("button", { name: "Salvar" }) as HTMLButtonElement;
    expect(salvar.disabled).toBe(true);
    expect(screen.getByText("Use de 1 a 30 dias.")).toBeTruthy();
  });

  it("erro ao carregar oferece tentar de novo", () => {
    estado.vendas.isError = true;
    render(<VendasDaCampanha id="c1" />);
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(estado.vendas.refetch).toHaveBeenCalled();
  });
});
