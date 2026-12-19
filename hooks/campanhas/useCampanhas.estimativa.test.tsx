/**
 * A previsão de término depende do ritmo e da lista. Quem troca o ritmo (ou
 * prepara a lista de novo) tem de ler a previsão NOVA na confirmação do envio:
 * sem refazer a consulta, a tela dizia "cerca de 4 min" do ritmo antigo.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock("@/lib/api/client", async (original) => ({ ...(await original<object>()), apiClient: api }));

import { useAcaoDeCampanha, useEditarCampanha, useEstimativaDaCampanha } from "./useCampanhas";

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue({ data: { estimativa: { tipo: "nada" } } });
  api.patch.mockResolvedValue({ data: {} });
  api.post.mockResolvedValue({ data: {} });
});

function montar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return renderHook(
    () => ({
      estimativa: useEstimativaDaCampanha("c1", "ready"),
      editar: useEditarCampanha("c1"),
      acao: useAcaoDeCampanha("c1"),
    }),
    { wrapper },
  );
}

it("salvar o ritmo refaz a previsão de término", async () => {
  const { result } = montar();
  await waitFor(() => expect(result.current.estimativa.isSuccess).toBe(true));
  expect(api.get).toHaveBeenCalledTimes(1);
  await result.current.editar.mutateAsync({ velocidade: "rapida" });
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
});

it("uma ação na campanha refaz a previsão de término", async () => {
  const { result } = montar();
  await waitFor(() => expect(result.current.estimativa.isSuccess).toBe(true));
  await result.current.acao.mutateAsync({ acao: "iniciar" });
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
});
