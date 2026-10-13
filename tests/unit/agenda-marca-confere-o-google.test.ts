import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { ResultadoDaConsulta } from "@/lib/agenda/consulta";
import type { ConferenciaNoGoogle } from "@/lib/agenda/google/livre-no-google";
import type { GoogleAoVivo, HandlerCtx } from "@/lib/api/handlers/types";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => true),
}));
vi.mock("@/lib/agenda/consulta", async (original) => {
  const real = await original<typeof import("@/lib/agenda/consulta")>();
  return { ...real, horariosLivresDaOrg: vi.fn() };
});

const { horariosLivresDaOrg } = await import("@/lib/agenda/consulta");
const { marcarAgendamentoHandler, alterarAgendamentoHandler } = await import(
  "@/app/api/v1/agenda/agendamentos/_handler"
);

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const USUARIO = "bbbbbbbb-0000-4000-8000-00000000000b";
const TIPO = "cccccccc-0000-4000-8000-00000000000c";
const AGENDAMENTO = "ffffffff-0000-4000-8000-00000000000f";
const HORARIO = "2026-09-02T13:00:00.000Z";

type Linha = Record<string, unknown>;

const tipo: Linha = {
  id: TIPO, name: "Corte", is_active: true, duration_minutes: 30, default_owner_user_id: USUARIO,
  requires_confirmation: false, location_kind: "in_person", location_details: null,
};
const agendamentoNoBanco = (inicio: string, fim: string): Linha => ({
  id: AGENDAMENTO, event_type_id: TIPO, owner_user_id: USUARIO, contact_id: null,
  starts_at: inicio, ends_at: fim, status: "confirmed", time_zone: "America/Sao_Paulo", revision: 1,
});

let atual: Linha;
let inseriu: boolean;

function coletaOk(inicioIso: string): ResultadoDaConsulta {
  const inicio = new Date(inicioIso);
  return {
    ok: true, slots: [{ inicio, fim: new Date(inicio.getTime() + 30 * 60_000) }],
    fusoDaRegra: "America/Sao_Paulo", publicouHorarios: true, fusoSuposto: false,
    fontesDefasadas: [], agendaExternaNuncaLida: false, googleCoberturaParcial: false,
  };
}

function cliente(): SupabaseClient {
  const leitura = (tabela: string) => {
    const cadeia: Record<string, unknown> = {};
    for (const m of ["eq", "neq", "in", "is", "not", "or", "gte", "lte", "lt", "gt", "order", "limit"]) cadeia[m] = () => cadeia;
    const dado = () => (tabela === "calendar_event_types" ? tipo : tabela === "calendar_appointments" ? atual : null);
    cadeia.maybeSingle = async () => ({ data: dado(), error: null });
    cadeia.single = async () => ({ data: dado(), error: null });
    cadeia.then = (r: (v: unknown) => unknown) =>
      r(tabela === "calendar_appointments" ? { data: [], error: null } : { data: dado(), error: null });
    return cadeia;
  };
  return {
    from: (tabela: string) => ({
      select: () => leitura(tabela),
      insert: () => {
        inseriu = true;
        const resposta = { data: atual, error: null };
        return { select: () => ({ single: async () => resposta, maybeSingle: async () => resposta }), then: (r: (v: unknown) => unknown) => r(resposta) };
      },
    }),
    // Só a alteração devolve a linha; as outras funções devolvem `null` (ver o teste de disputa).
    rpc: async (fn: string) =>
      fn === "fn_appointment_change"
        ? { data: { ...atual, revision: 2 }, error: null }
        : { data: null, error: null },
  } as unknown as SupabaseClient;
}

let resposta: ConferenciaNoGoogle | "lanca";
let conferencias: Array<{ de: Date; ate: Date; ownerUserId: string }>;

function ctxComGoogle(): HandlerCtx {
  const google: GoogleAoVivo = {
    depois: (t) => void t(),
    conferir: async (a) => {
      conferencias.push({ de: a.de, ate: a.ate, ownerUserId: a.ownerUserId });
      if (resposta === "lanca") throw new Error("o Google explodiu");
      return resposta;
    },
    empurrar: async () => undefined,
  };
  return { organization_id: ORG, actor: { type: "user", id: USUARIO, role: "admin" }, requestId: "req-1", google };
}

beforeEach(() => {
  vi.clearAllMocks();
  atual = agendamentoNoBanco(HORARIO, "2026-09-02T13:30:00.000Z");
  inseriu = false;
  resposta = { resultado: "livre" };
  conferencias = [];
  vi.mocked(horariosLivresDaOrg).mockImplementation(async (_s, _o, a) => coletaOk((a as { de: Date }).de.toISOString()));
});

describe("marcar confere o Google ao vivo", () => {
  it("Google OCUPADO: 422 agenda_horario_indisponivel e NADA é gravado", async () => {
    resposta = { resultado: "ocupado" };
    await expect(
      marcarAgendamentoHandler(cliente(), ctxComGoogle(), { event_type_id: TIPO, starts_at: HORARIO }),
    ).rejects.toMatchObject({ status: 422, code: "agenda_horario_indisponivel" });
    expect(inseriu).toBe(false);
  });

  it("pergunta o intervalo EXATO do serviço, do dono certo", async () => {
    await marcarAgendamentoHandler(cliente(), ctxComGoogle(), { event_type_id: TIPO, starts_at: HORARIO });
    expect(conferencias).toHaveLength(1);
    expect(conferencias[0]!.de.toISOString()).toBe(HORARIO);
    expect(conferencias[0]!.ate.toISOString()).toBe("2026-09-02T13:30:00.000Z");
    expect(conferencias[0]!.ownerUserId).toBe(USUARIO);
  });

  it("FALHA ABERTA: 'nao_conferido' não recusa, a marcação grava", async () => {
    resposta = { resultado: "nao_conferido", motivo: "TimeoutError" };
    await marcarAgendamentoHandler(cliente(), ctxComGoogle(), { event_type_id: TIPO, starts_at: HORARIO });
    expect(inseriu).toBe(true);
  });

  it("FALHA ABERTA: a conferência LANÇANDO também não derruba a marcação", async () => {
    resposta = "lanca";
    await marcarAgendamentoHandler(cliente(), ctxComGoogle(), { event_type_id: TIPO, starts_at: HORARIO });
    expect(inseriu).toBe(true);
  });

  it("sem `ctx.google` (testes, outros chamadores) o Google nem é consultado", async () => {
    const ctx: HandlerCtx = { organization_id: ORG, actor: { type: "user", id: USUARIO, role: "admin" }, requestId: "r" };
    await marcarAgendamentoHandler(cliente(), ctx, { event_type_id: TIPO, starts_at: HORARIO });
    expect(conferencias).toHaveLength(0);
    expect(inseriu).toBe(true);
  });
});

describe("remarcar confere o Google ao vivo, sem se recusar por causa do próprio evento", () => {
  it("janela NOVA que não toca a atual: confere", async () => {
    await alterarAgendamentoHandler(cliente(), ctxComGoogle(), { id: AGENDAMENTO, starts_at: "2026-09-02T15:00:00.000Z" });
    expect(conferencias).toHaveLength(1);
    expect(conferencias[0]!.de.toISOString()).toBe("2026-09-02T15:00:00.000Z");
  });

  it("janela nova que SOBREPÕE a atual (mover 15 min): não confere, porque o próprio evento acusaria 'ocupado'", async () => {
    resposta = { resultado: "ocupado" };
    await alterarAgendamentoHandler(cliente(), ctxComGoogle(), { id: AGENDAMENTO, starts_at: "2026-09-02T13:15:00.000Z" });
    expect(conferencias).toHaveLength(0);
  });

  it("janela nova no Google OCUPADO: 422 agenda_horario_indisponivel", async () => {
    resposta = { resultado: "ocupado" };
    await expect(
      alterarAgendamentoHandler(cliente(), ctxComGoogle(), { id: AGENDAMENTO, starts_at: "2026-09-02T15:00:00.000Z" }),
    ).rejects.toMatchObject({ status: 422, code: "agenda_horario_indisponivel" });
  });

  // O corte é ESTRITO (`<` e `>`): janela que só ENCOSTA na atual não tem o próprio evento dentro,
  // então a conferência tem de rodar. Trocar por `<=`/`>=` pularia a conferência de um horário que
  // pode estar ocupado no Google — e nenhum outro teste enxergaria.
  it("janela nova que COMEÇA exatamente onde a atual termina (13:30): confere, não é pulada", async () => {
    await alterarAgendamentoHandler(cliente(), ctxComGoogle(), { id: AGENDAMENTO, starts_at: "2026-09-02T13:30:00.000Z" });
    expect(conferencias).toHaveLength(1);
    expect(conferencias[0]!.de.toISOString()).toBe("2026-09-02T13:30:00.000Z");
    expect(conferencias[0]!.ate.toISOString()).toBe("2026-09-02T14:00:00.000Z");
  });

  it("janela nova que TERMINA exatamente onde a atual começa (12:30-13:00): confere, não é pulada", async () => {
    await alterarAgendamentoHandler(cliente(), ctxComGoogle(), { id: AGENDAMENTO, starts_at: "2026-09-02T12:30:00.000Z" });
    expect(conferencias).toHaveLength(1);
    expect(conferencias[0]!.ate.toISOString()).toBe("2026-09-02T13:00:00.000Z");
  });

  it("janela adjacente com o Google OCUPADO: 422 agenda_horario_indisponivel", async () => {
    resposta = { resultado: "ocupado" };
    await expect(
      alterarAgendamentoHandler(cliente(), ctxComGoogle(), { id: AGENDAMENTO, starts_at: "2026-09-02T13:30:00.000Z" }),
    ).rejects.toMatchObject({ status: 422, code: "agenda_horario_indisponivel" });
  });
});
