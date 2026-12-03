/**
 * A faixa do modo plataforma é o aviso de que se está operando em TODAS as
 * empresas. Ela perde o âmbar no visual monocromático, e não pode perder o resto.
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PlatformModeBanner } from "@/components/admin/PlatformModeBanner";

// O botão de tema que o original pôs na faixa exige o ThemeProvider; aqui o que
// se prova é a faixa, não o tema.
vi.mock("@/components/theme/theme-toggle", () => ({ ThemeToggle: () => null }));

describe("faixa do modo plataforma", () => {
  it("continua anunciando o modo, com o ponto de sinal e a saída para o app", () => {
    const { container } = render(<PlatformModeBanner />);
    const faixa = screen.getByRole("region", { name: "Modo Plataforma" });
    expect(faixa.textContent).toContain("MODO PLATAFORMA");
    expect(faixa.querySelector("[data-sinal]")).not.toBeNull();
    expect(screen.getByRole("link", { name: "Sair pra app pessoal" }).getAttribute("href")).toBe("/app");
    expect(container.innerHTML).not.toMatch(/amber/);
  });
});
