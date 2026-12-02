import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import type * as Consulta from "@/lib/agenda/consulta";
import type { ResultadoDaConsulta } from "@/lib/agenda/consulta";
import { MENSAGEM_DE_HORARIO_OCUPADO } from "@/lib/agenda/recusa-de-sobreposicao";
import type { HandlerCtx } from "@/lib/api/handlers/types";

/**
 * QUEM PERDE A DISPUTA PELO MESMO HORÁRIO RECEBE `agenda_horario_indisponivel`, NÃO 500.
 *
 * A conferência do handler é uma leitura seguida da gravação. Entre as duas, outro pedido pode
 * gravar, e a recusa vem do BANCO: o índice de mesmo início (`23505`) ou a restrição de exclusão
 * `calendar_appointments_sem_sobreposicao` (`23P01`). Sem a tradução, marcar dava `internal_error`
 * 500 e remarcar dava `validation_failed`, e a IA não recebia o ensino de oferecer alternativas.
 *
 * São TRÊS portas de gravação nesta versão, e as três são medidas:
 *  - o INSERT direto (marcação sem responsáveis adicionais);
 *  - a RPC `fn_appointment_insert_with_responsibles` (marcação com adicionais), que não tem
 *    tratador de exceção e deixa o `23P01` subir cru;
 *  - a RPC `fn_appointment_change` (remarcar), idem.
 */
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => true),
}));
vi.mock("@/lib/agenda/consulta", async (original) => {
  const real = await original<typeof Consulta>();
  return { ...real, horariosLivresDaOrg: vi.fn() };
});

const { horariosLivresDaOrg } = await import("@/lib/agenda/consulta");
const { marcarAgendamentoHandler, alterarAgendamentoHandler } = await import(
  "@/app/api/v1/agenda/agendamentos/_handler"
);

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const USUARIO = "bbbbbbbb-0000-4000-8000-00000000000b";
const COLEGA = "bbbbbbbb-0000-4000-8000-0000000000c2";
const TIPO = "cccccccc-0000-4000-8000-00000000000c";
const AGENDAMENTO = "ffffffff-0000-4000-8000-00000000000f";
const HORARIO = "2026-09-02T13:00:00.000Z";
const NOVO_HORARIO = "2026-09-02T15:00:00.000Z";

type Linha = Record<string, unknown>;
type ErroDoBanco = { code: string; message: string } | null;

const RECUSA_DO_INDICE: ErroDoBanco = {
  code: "23505",
  message: 'duplicate key value violates unique constraint "calendar_appointments_sem_duplicata_idx"',
};
const RECUSA_DA_RESTRICAO: ErroDoBanco = {
  code: "23P01",
  message: 'conflicting key value violates exclusion constraint "calendar_appointments_sem_sobreposicao"',
};

let erroNoInsert: ErroDoBanco;
let erroNaRpcDeResponsaveis: ErroDoBanco;
let erroNaAlteracao: ErroDoBanco;
let horarioOfertado: string;

const tipo: Linha = {
  id: TIPO, name: "Corte", is_active: true, duration_minutes: 30,
  default_owner_user_id: USUARIO, requires_confirmation: false,
  location_kind: "in_person", location_details: null,
};
const agendamento: Linha = {
  id: AGENDAMENTO, event_type_id: TIPO, owner_user_id: USUARIO, contact_id: null,
  starts_at: HORARIO, ends_at: "2026-09-02T13:30:00.000Z", status: "confirmed",
  time_zone: "America/Sao_Paulo", revision: 1,
};

function coletaOk(): ResultadoDaConsulta {
  const inicio = new Date(horarioOfertado);
  return {
    ok: true,
    slots: [{ inicio, fim: new Date(inicio.getTime() + 30 * 60_000) }],
    fusoDaRegra: "America/Sao_Paulo",
    publicouHorarios: true,
    fusoSuposto: false,
    fontesDefasadas: [],
    agendaExternaNuncaLida: false,
    googleCoberturaParcial: false,
  };
}

function cliente(): SupabaseClient {
  const leitura = (tabela: string) => {
    const cadeia: Record<string, unknown> = {};
    for (const m of ["eq", "neq", "in", "is", "not", "or", "gte", "lte", "lt", "gt", "order", "limit"]) {
      cadeia[m] = () => cadeia;
    }
    const dado = () =>
      tabela === "calendar_event_types" ? tipo : tabela === "calendar_appointments" ? agendamento : null;
    cadeia.maybeSingle = async () => ({ data: dado(), error: null });
    cadeia.single = async () => ({ data: dado(), error: null });
    // Leitura em LISTA: a ocupação (`calendar_appointments`) vem vazia, e o colega adicional é
    // membro ativo (`user_organizations`). O resto devolve a linha solta.
    cadeia.then = (r: (v: unknown) => unknown) =>
      r(
        tabela === "calendar_appointments"
          ? { data: [], error: null }
          : tabela === "user_organizations"
            ? { data: [{ user_id: COLEGA }], error: null }
            : { data: dado(), error: null },
      );
    return cadeia;
  };
  return {
    from: (tabela: string) => ({
      select: () => leitura(tabela),
      insert: () => {
        const resposta =
          tabela === "calendar_appointments" && erroNoInsert
            ? { data: null, error: erroNoInsert }
            : { data: agendamento, error: null };
        return {
          select: () => ({ single: async () => resposta, maybeSingle: async () => resposta }),
          then: (r: (v: unknown) => unknown) => r(resposta),
        };
      },
      upsert: () => {
        const resposta = { data: null, error: null };
        return {
          select: () => ({ single: async () => resposta, maybeSingle: async () => resposta }),
          then: (r: (v: unknown) => unknown) => r(resposta),
        };
      },
    }),
    rpc: async (fn: string) => {
      if (fn === "fn_appointment_insert_with_responsibles") {
        return erroNaRpcDeResponsaveis
          ? { data: null, error: erroNaRpcDeResponsaveis }
          : { data: agendamento, error: null };
      }
      if (fn === "fn_appointment_change") {
        return erroNaAlteracao
          ? { data: null, error: erroNaAlteracao }
          : { data: { ...agendamento, revision: 2 }, error: null };
      }
      return { data: null, error: null };
    },
  } as unknown as SupabaseClient;
}

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: USUARIO, role: "admin" },
  requestId: "req-1",
};

beforeEach(() => {
  vi.clearAllMocks();
  erroNoInsert = null;
  erroNaRpcDeResponsaveis = null;
  erroNaAlteracao = null;
  horarioOfertado = HORARIO;
  vi.mocked(horariosLivresDaOrg).mockImplementation(async () => coletaOk());
});

const RECUSAS = [
  ["índice de mesmo início (23505)", RECUSA_DO_INDICE],
  ["restrição de sobreposição (23P01)", RECUSA_DA_RESTRICAO],
] as const;

describe("marcar sem adicionais (INSERT direto): a recusa do banco vira horário indisponível", () => {
  for (const [rotulo, recusa] of RECUSAS) {
    it(`${rotulo}: 422 agenda_horario_indisponivel, não 500`, async () => {
      erroNoInsert = recusa;
      await expect(
        marcarAgendamentoHandler(cliente(), ctx, { event_type_id: TIPO, starts_at: HORARIO }),
      ).rejects.toMatchObject({
        status: 422,
        code: "agenda_horario_indisponivel",
        message: MENSAGEM_DE_HORARIO_OCUPADO,
      });
    });
  }

  it("um erro de banco QUALQUER continua sendo 500", async () => {
    erroNoInsert = { code: "XX000", message: "disco cheio" };
    await expect(
      marcarAgendamentoHandler(cliente(), ctx, { event_type_id: TIPO, starts_at: HORARIO }),
    ).rejects.toMatchObject({ status: 500, code: "internal_error" });
  });

  it("23505 de OUTRO índice (identidade do Google) continua sendo 500, não 'horário ocupado'", async () => {
    erroNoInsert = {
      code: "23505",
      message: 'duplicate key value violates unique constraint "calendar_appointments_google_evento_key"',
    };
    await expect(
      marcarAgendamentoHandler(cliente(), ctx, { event_type_id: TIPO, starts_at: HORARIO }),
    ).rejects.toMatchObject({ status: 500, code: "internal_error" });
  });
});

describe("marcar com adicional (RPC com responsáveis): a recusa do banco vira horário indisponível", () => {
  for (const [rotulo, recusa] of RECUSAS) {
    it(`${rotulo}: 422 agenda_horario_indisponivel, não 500`, async () => {
      erroNaRpcDeResponsaveis = recusa;
      await expect(
        marcarAgendamentoHandler(cliente(), ctx, {
          event_type_id: TIPO,
          starts_at: HORARIO,
          responsible_user_ids: [COLEGA],
        }),
      ).rejects.toMatchObject({
        status: 422,
        code: "agenda_horario_indisponivel",
        message: MENSAGEM_DE_HORARIO_OCUPADO,
      });
    });
  }

  it("a exceção NOMEADA de responsáveis continua vencendo (responsavel_indisponivel, 409)", async () => {
    erroNaRpcDeResponsaveis = { code: "22023", message: "responsible_unavailable" };
    await expect(
      marcarAgendamentoHandler(cliente(), ctx, {
        event_type_id: TIPO,
        starts_at: HORARIO,
        responsible_user_ids: [COLEGA],
      }),
    ).rejects.toMatchObject({ status: 409, code: "responsavel_indisponivel" });
  });
});

describe("remarcar (fn_appointment_change): a recusa do banco também vira horário indisponível", () => {
  for (const [rotulo, recusa] of RECUSAS) {
    it(`${rotulo}: 422 agenda_horario_indisponivel`, async () => {
      horarioOfertado = NOVO_HORARIO;
      erroNaAlteracao = recusa;
      await expect(
        alterarAgendamentoHandler(cliente(), ctx, { id: AGENDAMENTO, starts_at: NOVO_HORARIO }),
      ).rejects.toMatchObject({
        status: 422,
        code: "agenda_horario_indisponivel",
        message: MENSAGEM_DE_HORARIO_OCUPADO,
      });
    });
  }

  it("outro erro da alteração continua sendo o genérico (validation_failed)", async () => {
    horarioOfertado = NOVO_HORARIO;
    erroNaAlteracao = { code: "22023", message: "x" };
    await expect(
      alterarAgendamentoHandler(cliente(), ctx, { id: AGENDAMENTO, starts_at: NOVO_HORARIO }),
    ).rejects.toMatchObject({ status: 422, code: "validation_failed" });
  });

  it("o conflito de revisão continua sendo 409 conflict", async () => {
    horarioOfertado = NOVO_HORARIO;
    erroNaAlteracao = { code: "PT409", message: "revision" };
    await expect(
      alterarAgendamentoHandler(cliente(), ctx, { id: AGENDAMENTO, starts_at: NOVO_HORARIO }),
    ).rejects.toMatchObject({ status: 409, code: "conflict" });
  });
});
