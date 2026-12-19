/**
 * F2.6 — com a janela de 24 h ABERTA, a porta do modelo é o item do "+". Ele só
 * existe quando o canal trabalha com modelo (quem decide é o composer, ao
 * passar ou não o `onEnviarModelo`).
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";

import { AttachMenu } from "@/components/inbox/composer/AttachMenu";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));

it("'Enviar modelo' no menu + abre o seletor", async () => {
  const user = userEvent.setup();
  const onEnviarModelo = vi.fn();
  render(<AttachMenu onPick={vi.fn()} onEnviarModelo={onEnviarModelo} />);
  await user.click(screen.getByRole("button", { name: /anexar/i }));
  await user.click(await screen.findByRole("button", { name: "Enviar modelo" }));
  expect(onEnviarModelo).toHaveBeenCalledTimes(1);
});

it("canal sem modelo não mostra o item", async () => {
  const user = userEvent.setup();
  render(<AttachMenu onPick={vi.fn()} />);
  await user.click(screen.getByRole("button", { name: /anexar/i }));
  await screen.findByRole("button", { name: "Documento" }); // o menu abriu
  expect(screen.queryByRole("button", { name: "Enviar modelo" })).toBeNull();
});
