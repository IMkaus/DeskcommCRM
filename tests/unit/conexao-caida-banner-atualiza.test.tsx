/**
 * A faixa de conexão caída se atualiza sozinha e pode ser dispensada.
 *
 * Em 14/12/2026 o número voltou (WORKING no banco, aviso da Central resolvido)
 * e a faixa seguiu dizendo "desconectado": ela é montada no layout, e o Next
 * reaproveita o layout na navegação. Agora ela pergunta de novo a cada 30 s.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConexaoCaidaBanner } from "@/components/app/ConexaoCaidaBanner";
import { AuthProvider } from "@/hooks/auth/AuthProvider";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
import type { AuthUser } from "@/lib/auth/types";
import type { ConexaoCaida } from "@/lib/channels/health";

vi.mock("@/lib/supabase/browser", () => ({
  resetRealtimeAuthentication: vi.fn(),
  createClient: () => ({ auth: { refreshSession: vi.fn() } }),
}));

const user: AuthUser = {
  id: "u", email: "u@example.test", full_name: null, avatar_url: null,
  organizations: [{ organization_id: "org", organization_name: "Org", role: "admin" }],
  idioma: "pt-BR", is_platform_admin: false,
};
const vendasQr: ConexaoCaida = { id: "c1", apelido: "Vendas", status: "SCAN_QR_CODE" };
const vendasFailed: ConexaoCaida = { id: "c1", apelido: "Vendas", status: "FAILED" };

function view(caidas: ConexaoCaida[]) {
  return (
    <AuthProvider user={user} activeOrg={{ orgId: "org", name: "Org", role: "admin" }}>
      <IdiomaProvider locale="pt-BR"><ConexaoCaidaBanner caidas={caidas} /></IdiomaProvider>
    </AuthProvider>
  );
}

let resposta: ConexaoCaida[] = [];
const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: resposta }), { status: 200 }));

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  resposta = [];
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function passar(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("faixa de conexão caída", () => {
  it("some sozinha quando a conexão volta, sem recarregar a página", async () => {
    render(view([vendasQr]));
    expect(screen.getByRole("alert")).toBeVisible();

    resposta = [];
    await passar(30_000);

    expect(fetchMock).toHaveBeenCalledWith("/api/v1/channel-sessions/caidas", expect.anything());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("aparece sozinha quando uma conexão cai com a página aberta", async () => {
    render(view([]));
    expect(screen.queryByRole("alert")).toBeNull();

    resposta = [vendasFailed];
    await passar(30_000);

    expect(screen.getByRole("alert")).toHaveTextContent("Vendas");
  });

  it("erro de rede mantém o que já se sabia em vez de esconder a faixa", async () => {
    fetchMock.mockImplementationOnce(async () => { throw new Error("offline"); });
    render(view([vendasQr]));
    await passar(30_000);
    expect(screen.getByRole("alert")).toBeVisible();
  });

  it("o X dispensa a faixa, e um problema NOVO a traz de volta", async () => {
    resposta = [vendasQr];
    render(view([vendasQr]));

    fireEvent.click(screen.getByRole("button", { name: "Dispensar aviso" }));
    expect(screen.queryByRole("alert")).toBeNull();

    // o mesmo problema continua: segue dispensado
    await passar(30_000);
    expect(screen.queryByRole("alert")).toBeNull();

    // o estado mudou: é outro problema, e a faixa volta
    resposta = [vendasFailed];
    await passar(30_000);
    expect(screen.getByRole("alert")).toBeVisible();
  });

  it("dispensada, a conexão volta e cai DE NOVO no mesmo estado: a faixa avisa outra vez", async () => {
    resposta = [vendasFailed];
    render(view([vendasFailed]));
    fireEvent.click(screen.getByRole("button", { name: "Dispensar aviso" }));

    resposta = [];
    await passar(30_000);
    resposta = [vendasFailed];
    await passar(30_000);

    expect(screen.getByRole("alert")).toBeVisible();
  });
});
