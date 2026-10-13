import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import type * as Consulta from "@/lib/agenda/consulta";
import type * as NextServer from "next/server";
import type { GoogleAoVivo, HandlerCtx } from "@/lib/api/handlers/types";
import type { McpContext } from "@/lib/mcp/types";

import { logger } from "@/lib/logger";

/**
 * O QUE A IA OU A PESSOA GRAVA CHEGA AO GOOGLE EM SEGUNDOS, NÃO NA PRÓXIMA RODADA DO AGENDADOR.
 *
 * Marcar, remarcar e cancelar disparam, DEPOIS de gravar, o mesmo envio que o agendador usa
 * (`reconcileAppointment`, com trava interna contra execução dupla). O agendador continua como
 * rede de segurança. Se o envio falha, a resposta ao cliente NÃO muda: o compromisso já está
 * gravado e a rodada seguinte reenvia.
 */
// A integração real é trocada por um dublê com a MESMA forma de `googleAoVivo(depois)`: o que muda
// entre a rota e o worker é só `depois`, e é ele que os testes de fiação abaixo observam.
const ao = vi.hoisted(() => ({
  fabrica: vi.fn(),
  empurrar: vi.fn(),
  conferir: vi.fn(),
  depoisDaRota: vi.fn(),
}));
vi.mock("@/lib/agenda/google/ao-vivo", () => ({
  googleAoVivo: (depois: GoogleAoVivo["depois"]) => {
    ao.fabrica(depois);
    return { depois, conferir: ao.conferir, empurrar: ao.empurrar };
  },
}));
// `after` do Next só vive dentro de uma requisição; aqui ele é o ponto de observação da rota.
vi.mock("next/server", async (original) => ({ ...(await original<typeof NextServer>()), after: ao.depoisDaRota }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => true),
}));
vi.mock("@/lib/agenda/consulta", async (original) => {
  const real = await original<typeof Consulta>();
  return { ...real, horariosLivresDaOrg: vi.fn() };
});

const { requireRole } = await import("@/lib/auth/require-role");
const { createClient } = await import("@/lib/supabase/server");
const { horariosLivresDaOrg } = await import("@/lib/agenda/consulta");
const { marcarAgendamentoHandler, alterarAgendamentoHandler, cancelarAgendamentoHandler } = await import(
  "@/app/api/v1/agenda/agendamentos/_handler"
);

const { crmBookAppointment, crmFindAndBookAppointment, crmRescheduleAppointment, crmCancelAppointment, crmConfirmAppointment, crmSetAppointmentOutcome } =
  await import("@/lib/mcp/tools/agendamento");

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const USUARIO = "bbbbbbbb-0000-4000-8000-00000000000b";
const TIPO = "cccccccc-0000-4000-8000-00000000000c";
const AGENDAMENTO = "ffffffff-0000-4000-8000-00000000000f";
const HORARIO = "2026-09-02T13:00:00.000Z";
const CONTATO = "dddddddd-0000-4000-8000-00000000000d";

type Linha = Record<string, unknown>;

const tipo: Linha = {
  id: TIPO, name: "Corte", is_active: true, duration_minutes: 30, default_owner_user_id: USUARIO,
  requires_confirmation: false, location_kind: "in_person", location_details: null,
};
let agendamento: Linha;
const agendamentoPadrao: Linha = {
  id: AGENDAMENTO, event_type_id: TIPO, owner_user_id: USUARIO, contact_id: null,
  starts_at: HORARIO, ends_at: "2026-09-02T13:30:00.000Z", status: "confirmed",
  time_zone: "America/Sao_Paulo", revision: 1,
};

function coletaOk(inicioIso: string): Consulta.ResultadoDaConsulta {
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
    const dado = () =>
      tabela === "calendar_event_types" ? tipo
      : tabela === "calendar_appointments" ? agendamento
      : tabela === "contacts" ? { id: CONTATO }
      : null;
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
        const resposta = { data: agendamento, error: null };
        return { select: () => ({ single: async () => resposta, maybeSingle: async () => resposta }), then: (r: (v: unknown) => unknown) => r(resposta) };
      },
    }),
    // Só a alteração devolve a linha; as outras funções devolvem `null` (ver o teste de disputa).
    rpc: async (fn: string) =>
      fn === "fn_appointment_change"
        ? { data: { ...agendamento, revision: 2, status: "cancelled" }, error: null }
        : { data: null, error: null },
  } as unknown as SupabaseClient;
}

let tarefas: Array<() => Promise<unknown>>;
let empurrar: ReturnType<typeof vi.fn>;

function ctxComGoogle(): HandlerCtx {
  const google: GoogleAoVivo = {
    // Guarda a tarefa em vez de rodá-la: prova que o handler NÃO espera o envio para responder.
    depois: (t) => void tarefas.push(t),
    conferir: async () => ({ resultado: "livre" }),
    empurrar: empurrar as GoogleAoVivo["empurrar"],
  };
  return { organization_id: ORG, actor: { type: "user", id: USUARIO, role: "admin" }, requestId: "req-1", google };
}

beforeEach(() => {
  vi.clearAllMocks();
  tarefas = [];
  agendamento = { ...agendamentoPadrao };
  ao.empurrar.mockImplementation(async () => "processed");
  ao.conferir.mockImplementation(async () => ({ resultado: "livre" }));
  empurrar = vi.fn(async () => "processed");
  vi.mocked(horariosLivresDaOrg).mockImplementation(async (_s, _o, a) => coletaOk((a as { de: Date }).de.toISOString()));
});

describe("o envio ao Google sai logo depois de gravar", () => {
  it("marcar: agenda UMA tarefa, que empurra ESTE compromisso desta organização", async () => {
    await marcarAgendamentoHandler(cliente(), ctxComGoogle(), { event_type_id: TIPO, starts_at: HORARIO });
    expect(tarefas).toHaveLength(1);
    expect(empurrar).not.toHaveBeenCalled(); // o handler não esperou nem rodou o envio
    await tarefas[0]!();
    expect(empurrar).toHaveBeenCalledWith(ORG, AGENDAMENTO);
  });

  it("remarcar: agenda o envio", async () => {
    await alterarAgendamentoHandler(cliente(), ctxComGoogle(), { id: AGENDAMENTO, starts_at: "2026-09-02T15:00:00.000Z" });
    expect(tarefas).toHaveLength(1);
    await tarefas[0]!();
    expect(empurrar).toHaveBeenCalledWith(ORG, AGENDAMENTO);
  });

  it("cancelar: agenda o envio", async () => {
    await cancelarAgendamentoHandler(cliente(), ctxComGoogle(), { id: AGENDAMENTO, reason: "cliente desistiu" });
    expect(tarefas).toHaveLength(1);
    await tarefas[0]!();
    expect(empurrar).toHaveBeenCalledWith(ORG, AGENDAMENTO);
  });

  it("FALHA NO ENVIO: a tarefa não lança, e a resposta ao cliente já saiu inalterada", async () => {
    empurrar = vi.fn(async () => {
      throw new Error("Google fora do ar");
    });
    const r = await marcarAgendamentoHandler(cliente(), ctxComGoogle(), { event_type_id: TIPO, starts_at: HORARIO });
    expect(r.id).toBe(AGENDAMENTO);
    await expect(tarefas[0]!()).resolves.toBeUndefined();
  });

  it("sem `ctx.google`, os três verbos respondem normal e NENHUMA peça do Google é tocada", async () => {
    // O dublê da integração está no ar (o módulo `ao-vivo` está mockado) mas NÃO é entregue ao
    // handler. Se ele resolvesse a sua própria (fábrica, conferência, envio, agendamento), um dos
    // contadores abaixo denunciaria.
    const semGoogle = (): HandlerCtx => ({ organization_id: ORG, actor: { type: "user", id: USUARIO, role: "admin" }, requestId: "r" });
    const marcado = await marcarAgendamentoHandler(cliente(), semGoogle(), { event_type_id: TIPO, starts_at: HORARIO });
    const remarcado = await alterarAgendamentoHandler(cliente(), semGoogle(), { id: AGENDAMENTO, starts_at: "2026-09-02T15:00:00.000Z" });
    const cancelado = await cancelarAgendamentoHandler(cliente(), semGoogle(), { id: AGENDAMENTO, reason: "cliente desistiu" });
    expect(marcado.id).toBe(AGENDAMENTO);
    expect(remarcado.revision).toBe(2);
    expect(cancelado.status).toBe("cancelled");
    expect(tarefas).toHaveLength(0);
    expect(ao.fabrica).not.toHaveBeenCalled();
    expect(ao.conferir).not.toHaveBeenCalled();
    expect(ao.empurrar).not.toHaveBeenCalled();
    expect(ao.depoisDaRota).not.toHaveBeenCalled();
  });

  it("marcar RECUSADO (horário indisponível) não agenda envio nenhum", async () => {
    const ctx = ctxComGoogle();
    ctx.google!.conferir = async () => ({ resultado: "ocupado" });
    await expect(
      marcarAgendamentoHandler(cliente(), ctx, { event_type_id: TIPO, starts_at: HORARIO }),
    ).rejects.toMatchObject({ code: "agenda_horario_indisponivel" });
    expect(tarefas).toHaveLength(0);
  });

  it("remarcar RECUSADO pelo Google ao vivo (ocupado) não agenda envio nenhum", async () => {
    const ctx = ctxComGoogle();
    ctx.google!.conferir = async () => ({ resultado: "ocupado" });
    await expect(
      alterarAgendamentoHandler(cliente(), ctx, { id: AGENDAMENTO, starts_at: "2026-09-02T15:00:00.000Z" }),
    ).rejects.toMatchObject({ code: "agenda_horario_indisponivel" });
    expect(tarefas).toHaveLength(0);
  });

  it("remarcar sem mudar nada (`inalterado`) não agenda envio nenhum", async () => {
    // Remarcar para o instante em que já está: nenhum campo muda, e não há o que mandar.
    const r = await alterarAgendamentoHandler(cliente(), ctxComGoogle(), { id: AGENDAMENTO, starts_at: HORARIO });
    expect(r).toMatchObject({ inalterado: true });
    expect(tarefas).toHaveLength(0);
  });

  it("cancelar o que já estava cancelado (`ja_estava`) não agenda envio nenhum", async () => {
    agendamento = { ...agendamentoPadrao, status: "cancelled" };
    const r = await cancelarAgendamentoHandler(cliente(), ctxComGoogle(), { id: AGENDAMENTO, reason: "cliente desistiu" });
    expect(r).toMatchObject({ ja_estava: true });
    expect(tarefas).toHaveLength(0);
  });
});

/**
 * `depois` é injetado por quem chama e pode LANÇAR na hora (o `after()` do Next lança fora de uma
 * requisição). Quando o handler o chama, a linha já está gravada: lançar dali seria devolver 500
 * para algo que o banco já confirmou.
 */
describe("um `depois` que lança na hora não derruba o que já foi gravado", () => {
  let aviso: MockInstance<typeof logger.warn>;
  beforeEach(() => {
    aviso = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => aviso.mockRestore());

  function ctxQueLanca(): HandlerCtx {
    const ctx = ctxComGoogle();
    ctx.google!.depois = () => {
      throw new Error("after fora de uma requisição");
    };
    return ctx;
  }

  it.each([
    ["marcar", async () => (await marcarAgendamentoHandler(cliente(), ctxQueLanca(), { event_type_id: TIPO, starts_at: HORARIO })).id, AGENDAMENTO],
    ["remarcar", async () => (await alterarAgendamentoHandler(cliente(), ctxQueLanca(), { id: AGENDAMENTO, starts_at: "2026-09-02T15:00:00.000Z" })).revision, 2],
    ["cancelar", async () => (await cancelarAgendamentoHandler(cliente(), ctxQueLanca(), { id: AGENDAMENTO, reason: "cliente desistiu" })).status, "cancelled"],
  ] as const)("%s: devolve o resultado normal e só avisa no log", async (_verbo, executa, esperado) => {
    await expect(executa()).resolves.toBe(esperado);
    expect(aviso).toHaveBeenCalledWith(
      expect.stringContaining("envio instantâneo ao Google falhou"),
      expect.objectContaining({ organization_id: ORG, appointment_id: AGENDAMENTO, erro: "after fora de uma requisição" }),
    );
  });
});

/**
 * A FIAÇÃO: a rota e as ferramentas da IA entregam ao handler o `google` que dispara o envio.
 *
 * Os testes acima provam o handler; sem estes, tirar `google:` de UMA chamada deixaria tudo verde
 * e uma das portas voltaria a esperar a rodada do agendador sem ninguém perceber. A rota entrega
 * a tarefa ao `after` do Next; o worker da IA apenas a dispara.
 */
describe("a rota entrega o envio ao `after` do Next", () => {
  const usuario = {
    id: USUARIO, email: "a@b.c", full_name: "Ana", avatar_url: null, is_platform_admin: false,
    idioma: "pt-BR" as const, organizations: [{ organization_id: ORG, organization_name: "Clínica", role: "agent" }],
  };

  async function chamar(verbo: "POST" | "PATCH" | "DELETE", corpo: unknown): Promise<Response> {
    vi.mocked(requireRole).mockResolvedValue({ ok: true, user: usuario, org: { orgId: ORG, name: "Clínica", role: "agent" } } as never);
    vi.mocked(createClient).mockResolvedValue(cliente() as never);
    const rota = await import("@/app/api/v1/agenda/agendamentos/route");
    const { NextRequest } = await import("next/server");
    return rota[verbo](
      new NextRequest("https://crm.exemplo/api/v1/agenda/agendamentos", { method: verbo, body: JSON.stringify(corpo) }),
    );
  }

  it.each([
    ["POST", { event_type_id: TIPO, starts_at: HORARIO }, 201],
    ["PATCH", { id: AGENDAMENTO, starts_at: "2026-09-02T15:00:00.000Z" }, 200],
    ["DELETE", { id: AGENDAMENTO, reason: "cliente desistiu" }, 200],
  ] as const)("%s: responde e deixa o envio para o `after`", async (verbo, corpo, status) => {
    const r = await chamar(verbo, corpo);
    expect(r.status).toBe(status);
    expect(ao.depoisDaRota).toHaveBeenCalledTimes(1);
    expect(ao.empurrar).not.toHaveBeenCalled(); // a resposta não esperou o Google
    await (ao.depoisDaRota.mock.calls[0]![0] as () => Promise<unknown>)();
    expect(ao.empurrar).toHaveBeenCalledWith(ORG, AGENDAMENTO);
  });

  it("pedido recusado pelo Google ao vivo: 422 e nada vai ao `after`", async () => {
    ao.conferir.mockImplementation(async () => ({ resultado: "ocupado" }));
    const r = await chamar("POST", { event_type_id: TIPO, starts_at: HORARIO });
    expect(r.status).toBe(422);
    expect(ao.depoisDaRota).not.toHaveBeenCalled();
  });
});

describe("as ferramentas da IA disparam o envio, sem `after`", () => {
  function ctxMcp(tipoDeAtor: "ai_agent" | "user" = "ai_agent"): McpContext {
    return {
      organizationId: ORG, role: "ai_operator", apiTokenId: "tok", requestId: "req-ia", supabase: cliente(),
      actor: tipoDeAtor === "user" ? { type: "user", id: USUARIO, role: "admin" } : { type: "ai_agent", id: "run-1", role: "ai_operator" },
    } as McpContext;
  }
  const esperaOEnvio = () => expect(ao.empurrar).toHaveBeenCalledWith(ORG, AGENDAMENTO);

  it("crm_book_appointment", async () => {
    await crmBookAppointment.handler({ event_type_slug: "corte", starts_at: HORARIO, contact_id: CONTATO }, ctxMcp());
    esperaOEnvio();
  });

  it("crm_find_and_book_appointment (herda a fiação do marcar)", async () => {
    // A consulta oferece UM horário: 10:00 em São Paulo (13:00Z), e é esse que a ferramenta marca.
    vi.mocked(horariosLivresDaOrg).mockImplementation(async () => coletaOk(HORARIO));
    const r = await crmFindAndBookAppointment.handler(
      { event_type_slug: "corte", dia: "2026-09-02", horario: "10:00", contact_id: CONTATO } as never,
      ctxMcp(),
    );
    expect(r).toMatchObject({ marcado: true });
    esperaOEnvio();
  });

  it("crm_reschedule_appointment", async () => {
    await crmRescheduleAppointment.handler({ appointment_id: AGENDAMENTO, new_starts_at: "2026-09-02T15:00:00.000Z" }, ctxMcp());
    esperaOEnvio();
  });

  it("crm_cancel_appointment", async () => {
    await crmCancelAppointment.handler({ appointment_id: AGENDAMENTO, reason: "cliente desistiu" }, ctxMcp());
    esperaOEnvio();
  });

  it("crm_confirm_appointment", async () => {
    agendamento = { ...agendamentoPadrao, status: "pending" };
    await crmConfirmAppointment.handler({ appointment_id: AGENDAMENTO }, ctxMcp());
    esperaOEnvio();
  });

  it("crm_set_appointment_outcome (só uma pessoa registra; o envio sai igual)", async () => {
    agendamento = { ...agendamentoPadrao, starts_at: "2020-01-01T13:00:00.000Z", ends_at: "2020-01-01T13:30:00.000Z" };
    await crmSetAppointmentOutcome.handler({ appointment_id: AGENDAMENTO, outcome: "completed" }, ctxMcp("user"));
    esperaOEnvio();
  });

  it("o envio que FALHA no worker não vira rejeição solta nem muda o retorno da ferramenta", async () => {
    ao.empurrar.mockImplementation(async () => {
      throw new Error("Google fora do ar");
    });
    const soltas: unknown[] = [];
    const ouvinte = (motivo: unknown) => void soltas.push(motivo);
    process.on("unhandledRejection", ouvinte);
    try {
      const r = (await crmCancelAppointment.handler({ appointment_id: AGENDAMENTO, reason: "cliente desistiu" }, ctxMcp())) as { cancelado?: boolean };
      await new Promise((resolve) => setTimeout(resolve, 25)); // dá tempo de uma rejeição solta aparecer
      expect(r.cancelado).toBe(true);
      esperaOEnvio();
      expect(soltas).toEqual([]);
    } finally {
      process.off("unhandledRejection", ouvinte);
    }
  });
});
