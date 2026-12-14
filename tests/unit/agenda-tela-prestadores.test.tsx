/**
 * QUEM FAZ CADA SERVIÇO NA TELA (migration 0662).
 *
 * O que se mede é o CORPO que sai para a API quando a pessoa clica: as caixas da tela precisam virar
 * `prestadores_ids`, e a visão "Por pessoa" precisa mandar o conjunto inteiro do serviço (nunca só o delta).
 */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TiposDeAgendamentoClient, type TipoRow } from "@/app/app/settings/tenant/agenda/_client";

const api = vi.hoisted(() => ({ patch: vi.fn(async (..._a: unknown[]) => ({})), post: vi.fn(async (..._a: unknown[]) => ({})), delete: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/components/agenda/AgendasConectadas", () => ({ AgendasConectadas: () => null }));
vi.mock("@/components/agenda/PrazosDePresenca", () => ({ PrazosDePresenca: () => null }));
vi.mock("@/components/agenda/ClientePelaAgenda", () => ({ ClientePelaAgenda: () => null }));
vi.mock("@/components/agenda/DiasBloqueados", () => ({ DiasBloqueados: () => null }));

const CORTE = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeee1";
const BARBA = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeee2";
const pessoas = [
  { id: "kel", papel: "agent", nome: "Kel" },
  { id: "nata", papel: "agent", nome: "Natã" },
  { id: "julia", papel: "agent", nome: "Julia" },
];

const tipo = (id: string, name: string, donos: string[], padrao: string | null): TipoRow => ({
  id, name, slug: name.toLowerCase(), description: null, category: "outro", duration_minutes: 30,
  location_kind: "in_person", location_details: null, default_owner_user_id: padrao, prestadores_ids: donos,
  requires_confirmation: false, is_active: true, default_price_cents: null, reminder_enabled: false,
  reminder_minutes_before: 1440, reminder_extra_offsets_minutes: [], reminder_body: null, reminder_bodies: null,
  event_title_mode: "padrao", event_title_template: null, event_description_mode: "padrao",
  event_description_template: null,
});

function monta(tipos: TipoRow[]) {
  render(
    <TiposDeAgendamentoClient
      tiposIniciais={tipos}
      pessoas={pessoas}
      podeEditar
      usuarioAtualId="kel"
      podeConfigurarGoogle={false}
      clientePelaAgendaLigado={false}
      colegasPodemMexerNaAgendaLigado
      podeMudarAgendaDosColegas={false}
      podeLigarClientePelaAgenda={false}
      meetAbertoLigado={false}
      podeMudarMeetAberto={false}
    />,
  );
}

afterEach(() => {
  cleanup();
  api.patch.mockClear();
  api.post.mockClear();
});

describe("tela de tipos — vários prestadores", () => {
  it("criar: as caixas marcadas viram prestadores_ids", async () => {
    monta([]);
    await userEvent.click(screen.getByTestId("abrir-novo-tipo"));
    await userEvent.type(screen.getByTestId("novo-tipo-nome"), "Corte");
    const quem = within(screen.getByTestId("novo-tipo-quem-faz"));
    await userEvent.click(quem.getByLabelText("Natã"));
    await userEvent.click(quem.getByLabelText("Julia"));
    await userEvent.click(screen.getByTestId("salvar-novo-tipo"));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(api.post.mock.calls[0]![1]).toMatchObject({ name: "Corte", prestadores_ids: ["kel", "nata", "julia"] });
  });

  it("editar: o conjunto já gravado vem marcado e o PATCH leva o conjunto inteiro", async () => {
    monta([tipo(CORTE, "Corte", ["kel", "nata"], "kel")]);
    await userEvent.click(screen.getByTestId(`editar-${CORTE}`));
    const quem = within(screen.getByTestId(`editar-quem-faz-${CORTE}`));
    expect(quem.getByLabelText("Kel")).toBeChecked();
    expect(quem.getByLabelText("Natã")).toBeChecked();
    expect(quem.getByLabelText("Julia")).not.toBeChecked();
    await userEvent.click(quem.getByLabelText("Julia"));
    await userEvent.click(screen.getByTestId(`salvar-${CORTE}`));
    await waitFor(() => expect(api.patch).toHaveBeenCalled());
    const corpo = api.patch.mock.calls[0]![1] as { prestadores_ids: string[] };
    expect([...corpo.prestadores_ids].sort()).toEqual(["julia", "kel", "nata"]);
  });

  it("a lista diz quem faz o serviço quando são 2 ou mais", () => {
    monta([tipo(CORTE, "Corte", ["kel", "nata"], "kel"), tipo(BARBA, "Barba", ["kel"], "kel")]);
    expect(screen.getByTestId(`prestadores-${CORTE}`)).toHaveTextContent("Kel, Natã");
    expect(screen.queryByTestId(`prestadores-${BARBA}`)).toBeNull();
  });

  it("Por pessoa: ligar a Julia no Corte manda o conjunto inteiro do Corte", async () => {
    monta([tipo(CORTE, "Corte", ["kel", "nata"], "kel"), tipo(BARBA, "Barba", ["kel"], "kel")]);
    await userEvent.click(screen.getByText("Por pessoa: o que cada um faz"));
    const julia = within(screen.getByTestId("por-pessoa-julia"));
    await userEvent.click(julia.getByLabelText("Corte"));
    await waitFor(() => expect(api.patch).toHaveBeenCalled());
    const corpo = api.patch.mock.calls[0]![1] as { id: string; prestadores_ids: string[] };
    expect(corpo.id).toBe(CORTE);
    expect([...corpo.prestadores_ids].sort()).toEqual(["julia", "kel", "nata"]);
    // O Kel faz os dois: as caixas dele já vêm marcadas.
    expect(within(screen.getByTestId("por-pessoa-kel")).getByLabelText("Barba")).toBeChecked();
  });

  it("Por pessoa: tirar o Natã do Corte manda o Corte sem ele", async () => {
    monta([tipo(CORTE, "Corte", ["kel", "nata"], "kel")]);
    await userEvent.click(screen.getByText("Por pessoa: o que cada um faz"));
    await userEvent.click(within(screen.getByTestId("por-pessoa-nata")).getByLabelText("Corte"));
    await waitFor(() => expect(api.patch).toHaveBeenCalled());
    expect(api.patch.mock.calls[0]![1]).toEqual({ id: CORTE, prestadores_ids: ["kel"] });
  });
});
