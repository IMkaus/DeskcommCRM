import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import type * as AgendaConsulta from "@/lib/agenda/consulta";
import type { McpContext } from "@/lib/mcp/types";

/**
 * VÁRIOS PRESTADORES POR SERVIÇO — o que a IA enxerga (migration 0662).
 * Pergunta que o arquivo responde: a IA consegue saber QUEM faz o serviço, é obrigada a perguntar
 * "com quem?", e a recusa lhe devolve a lista (id só em campo estruturado, nunca em texto)?
 */
vi.mock("@/app/api/v1/agenda/agendamentos/_handler", () => ({
  marcarAgendamentoHandler: vi.fn(),
  alterarAgendamentoHandler: vi.fn(),
  cancelarAgendamentoHandler: vi.fn(),
}));
vi.mock("@/lib/agenda/consulta", async (original) => ({
  ...(await original<typeof AgendaConsulta>()),
  horariosLivresDaOrg: vi.fn(),
  idDoTipoPorSlug: vi.fn(),
  listaTiposDeAtendimento: vi.fn(),
}));
vi.mock("@/lib/agenda/prestadores", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  ativosComNome: vi.fn(),
}));

const { horariosLivresDaOrg, idDoTipoPorSlug, listaTiposDeAtendimento } = await import("@/lib/agenda/consulta");
const { ativosComNome } = await import("@/lib/agenda/prestadores");
const { crmListEventTypes, crmFindFreeSlots, crmBookAppointment, crmFindAndBookAppointment } = await import(
  "@/lib/mcp/tools/agendamento"
);
const handlers = await import("@/app/api/v1/agenda/agendamentos/_handler");
const { ApiError } = await import("@/lib/api/types");

const KEL = "11111111-1111-4111-8111-111111111111";
const NATA = "22222222-2222-4222-8222-222222222222";
const ctx: McpContext = {
  organizationId: "org-1",
  role: "agent",
  actor: { type: "ai_agent", id: "ag-1", role: "ai_operator" },
  apiTokenId: "tok-1",
  requestId: "req-1",
  supabase: {} as unknown as SupabaseClient,
};
const prestadores = [
  { id: KEL, nome: "Kel" },
  { id: NATA, nome: "Natã" },
];

beforeEach(() => vi.resetAllMocks());

describe("crm_list_event_types", () => {
  it("devolve quem faz cada serviço (só ativos, com nome); sem vínculo, sem o campo", async () => {
    vi.mocked(listaTiposDeAtendimento).mockResolvedValue({
      ok: true,
      tipos: [
        { id: "t1", nome: "Corte", slug: "corte", prestadoresIds: [KEL, NATA, "99999999-9999-4999-8999-999999999999"] },
        { id: "t2", nome: "Barba", slug: "barba", prestadoresIds: [] },
      ],
    } as never);
    vi.mocked(ativosComNome).mockResolvedValue(prestadores);

    const r = (await crmListEventTypes.handler({}, ctx)) as { tipos: Array<Record<string, unknown>> };
    expect(r.tipos[0]!.prestadores).toEqual([
      { atendente_id: KEL, nome: "Kel" },
      { atendente_id: NATA, nome: "Natã" },
    ]);
    expect(r.tipos[1]).not.toHaveProperty("prestadores");
  });
});

describe("crm_find_free_slots e crm_find_and_book_appointment", () => {
  const recusa = {
    ok: false,
    codigo: "prestador_obrigatorio",
    motivoParaOperador: "x",
    motivoParaCliente: "Mais de uma pessoa faz Corte (Kel, Natã). Pergunte.",
    prestadores,
  } as const;

  it("exigem a escolha (a IA nunca cai em silêncio no padrão) e devolvem a lista na recusa", async () => {
    vi.mocked(horariosLivresDaOrg).mockResolvedValue(recusa as never);
    const r = (await crmFindFreeSlots.handler({ event_type_slug: "corte", dias_a_frente: 7 }, ctx)) as Record<string, unknown>;
    expect(vi.mocked(horariosLivresDaOrg).mock.calls[0]![2]).toMatchObject({ semPedido: "exigir_escolha" });
    expect(r).toMatchObject({
      motivo: "prestador_obrigatorio",
      prestadores: [
        { atendente_id: KEL, nome: "Kel" },
        { atendente_id: NATA, nome: "Natã" },
      ],
    });
    expect(String(r.mensagem)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);

    vi.mocked(horariosLivresDaOrg).mockClear();
    const j = (await crmFindAndBookAppointment.handler(
      { event_type_slug: "corte", dia: "2030-01-01", horario: "10:00", contact_id: KEL },
      ctx,
    )) as Record<string, unknown>;
    expect(vi.mocked(horariosLivresDaOrg).mock.calls[0]![2]).toMatchObject({ semPedido: "exigir_escolha" });
    expect(j).toMatchObject({ marcado: false, motivo: "prestador_obrigatorio" });
    expect(j.prestadores).toHaveLength(2);
  });

  it("o prestador escolhido chega à consulta", async () => {
    vi.mocked(horariosLivresDaOrg).mockResolvedValue(recusa as never);
    await crmFindFreeSlots.handler({ event_type_slug: "corte", dias_a_frente: 7, owner_user_id: NATA }, ctx);
    expect(vi.mocked(horariosLivresDaOrg).mock.calls[0]![2]).toMatchObject({ ownerUserId: NATA });
  });
});

describe("crm_find_free_slots ao remarcar", () => {
  it("com appointment_id usa a pessoa do compromisso (lida da org) e não confere o prestador", async () => {
    vi.mocked(horariosLivresDaOrg).mockResolvedValue({ ok: false, codigo: "erro_interno", motivoParaCliente: "x" } as never);
    const eqs: Array<[string, unknown]> = [];
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => (eqs.push([c, v]), q),
      maybeSingle: async () => ({ data: { owner_user_id: KEL }, error: null }),
    };
    const supabase = { from: () => q } as unknown as SupabaseClient;
    await crmFindFreeSlots.handler(
      { event_type_slug: "corte", dias_a_frente: 7, appointment_id: "33333333-3333-4333-8333-333333333333", owner_user_id: NATA },
      { ...ctx, supabase },
    );
    expect(vi.mocked(horariosLivresDaOrg).mock.calls[0]![2]).toMatchObject({ ownerUserId: KEL, conferirPrestador: false });
    expect(eqs).toContainEqual(["organization_id", "org-1"]);
  });
});

describe("crm_book_appointment", () => {
  it("recusa por prestador vira resposta com a lista e o ensino — nunca exceção", async () => {
    vi.mocked(idDoTipoPorSlug).mockResolvedValue({ id: "t1" } as never);
    vi.mocked(handlers.marcarAgendamentoHandler).mockRejectedValue(
      new ApiError(422, "agenda_prestador_obrigatorio", { prestadores }, "req-1", "tem mais de um prestador"),
    );
    const r = (await crmBookAppointment.handler(
      { event_type_slug: "corte", starts_at: "2030-01-01T13:00:00Z", contact_id: KEL },
      ctx,
    )) as Record<string, unknown>;
    expect(r).toMatchObject({ marcado: false, motivo: "agenda_prestador_obrigatorio" });
    expect(r.prestadores).toEqual([
      { atendente_id: KEL, nome: "Kel" },
      { atendente_id: NATA, nome: "Natã" },
    ]);
    expect(String(r.mensagem)).toContain("com quem prefere");
    expect(String(r.mensagem)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });
});
