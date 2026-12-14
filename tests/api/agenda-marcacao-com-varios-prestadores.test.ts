import { beforeEach, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ audit: vi.fn(), prestadores: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/agenda/prestadores", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  prestadoresDoTipo: deps.prestadores,
}));

const consulta = vi.hoisted(() => ({ horarios: vi.fn(), ocupacao: vi.fn() }));
vi.mock("@/lib/agenda/consulta", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  horariosLivresDaOrg: consulta.horarios,
  coletaOQueOcupa: consulta.ocupacao,
}));

import { marcarAgendamentoHandler } from "@/app/api/v1/agenda/agendamentos/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * VÁRIOS PRESTADORES POR SERVIÇO (migration 0662), na MARCAÇÃO.
 * Pessoa na tela segue com o responsável padrão; IA/token com 2+ prestadores TEM de escolher, e a
 * recusa devolve a lista para ela perguntar "com quem?". Quem não faz o serviço é recusado.
 */
const ORG = "00000000-0000-4000-8000-000000000001";
const KEL = "00000000-0000-4000-8000-0000000000aa";
const NATA = "00000000-0000-4000-8000-0000000000bb";
const FORA = "00000000-0000-4000-8000-0000000000cc";
const TIPO = "00000000-0000-4000-8000-0000000000dd";
const INICIO = "2026-09-21T13:00:00.000Z";
const elegiveis = [
  { id: KEL, nome: "Kel" },
  { id: NATA, nome: "Natã" },
];

function sbDeTeste(inseridos: Record<string, unknown>[]) {
  const tipo = {
    id: TIPO,
    name: "Corte",
    is_active: true,
    duration_minutes: 30,
    default_owner_user_id: KEL,
    requires_confirmation: false,
    location_kind: "none",
    location_details: null,
  };
  const criado = {
    id: "00000000-0000-4000-8000-0000000000ee",
    starts_at: INICIO,
    ends_at: "2026-09-21T13:30:00.000Z",
    status: "confirmed",
    time_zone: "America/Sao_Paulo",
    revision: 1,
    meeting_state: "none",
    meeting_url: null,
  };
  return {
    from(tabela: string) {
      const q = {
        select: () => q,
        eq: () => q,
        is: () => q,
        order: () => q,
        limit: () => q,
        maybeSingle: async () => ({ data: tabela === "calendar_event_types" ? tipo : null, error: null }),
        single: async () => ({ data: criado, error: null }),
        insert: (linha: Record<string, unknown>) => {
          inseridos.push(linha);
          return q;
        },
        update: () => q,
        delete: () => q,
      };
      return q;
    },
    async rpc() {
      return { data: true, error: null };
    },
  } as unknown as SupabaseClient;
}

const pessoa = (id: string): HandlerCtx =>
  ({ organization_id: ORG, requestId: "r", actor: { type: "user", id, role: "manager" } }) as unknown as HandlerCtx;
const ia = (): HandlerCtx =>
  ({ organization_id: ORG, requestId: "r", actor: { type: "ai_agent", id: "run-1", role: "agent" } }) as unknown as HandlerCtx;
const pedido = { event_type_id: TIPO, starts_at: INICIO } as const;

beforeEach(() => {
  vi.resetAllMocks();
  deps.prestadores.mockResolvedValue(elegiveis);
  consulta.horarios.mockResolvedValue({
    ok: true,
    publicouHorarios: true,
    fusoDaRegra: "America/Sao_Paulo",
    slots: [{ inicio: new Date(INICIO), fim: new Date("2026-09-21T13:30:00.000Z") }],
  });
  consulta.ocupacao.mockResolvedValue({ ok: true, ocupados: [] });
});

it("IA sem dizer com quem, 2 prestadores: recusa COM a lista e sem escrita", async () => {
  const inseridos: Record<string, unknown>[] = [];
  await expect(marcarAgendamentoHandler(sbDeTeste(inseridos), ia(), pedido)).rejects.toMatchObject({
    status: 422,
    code: "agenda_prestador_obrigatorio",
    details: { prestadores: elegiveis },
  });
  expect(inseridos).toHaveLength(0);
});

it("IA escolhendo quem faz o serviço: grava na agenda dele", async () => {
  const inseridos: Record<string, unknown>[] = [];
  await marcarAgendamentoHandler(sbDeTeste(inseridos), ia(), { ...pedido, owner_user_id: NATA });
  expect(inseridos[0]).toMatchObject({ owner_user_id: NATA });
});

it("IA escolhendo quem NÃO faz o serviço: recusa sem escrita", async () => {
  const inseridos: Record<string, unknown>[] = [];
  await expect(
    marcarAgendamentoHandler(sbDeTeste(inseridos), ia(), { ...pedido, owner_user_id: FORA }),
  ).rejects.toMatchObject({ status: 422, code: "agenda_prestador_invalido", details: { prestadores: elegiveis } });
  expect(inseridos).toHaveLength(0);
});

it("pessoa na tela sem dizer com quem: segue o responsável padrão (nada muda)", async () => {
  const inseridos: Record<string, unknown>[] = [];
  await marcarAgendamentoHandler(sbDeTeste(inseridos), pessoa(KEL), pedido);
  expect(inseridos[0]).toMatchObject({ owner_user_id: KEL });
});

it("1 prestador só: a IA não precisa escolher", async () => {
  deps.prestadores.mockResolvedValue([elegiveis[1]]);
  const inseridos: Record<string, unknown>[] = [];
  await marcarAgendamentoHandler(sbDeTeste(inseridos), ia(), pedido);
  expect(inseridos[0]).toMatchObject({ owner_user_id: NATA });
});

it("a marcação confere o prestador UMA vez e manda a consulta NÃO reconferir", async () => {
  await marcarAgendamentoHandler(sbDeTeste([]), ia(), { ...pedido, owner_user_id: NATA });
  expect(consulta.horarios).toHaveBeenCalledWith(
    expect.anything(),
    ORG,
    expect.objectContaining({ ownerUserId: NATA, conferirPrestador: false }),
  );
});
