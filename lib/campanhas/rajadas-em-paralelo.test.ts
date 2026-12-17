/**
 * F3.1 — as campanhas RÁPIDAS correm em paralelo na rodada, cada uma no seu
 * ritmo, com a trava da rajada (migration 9805).
 *
 * Mesmo PostgREST em memória de `qualidade-na-rodada.test.ts`, com `rpc`
 * fazendo o papel de `fn_tomar_rajada`. O Date é falso (congelado); os
 * intervalos são medidos com `performance.now()`, que corre de verdade.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PACING_DEFAULTS, type PacingKnobs } from "@/lib/agent-engine/pacing/defaults";
import type * as Capabilities from "@/lib/channels/capabilities";
import type { ContextoDaRodada, FreioDoLimite } from "@/lib/campanhas/contexto-da-rodada";
import type { Qualidade } from "@/lib/channels/meta/qualidade-do-numero";

const { OFICIAL_DO_TESTE } = vi.hoisted(() => ({ OFICIAL_DO_TESTE: "oficial-do-teste" }));

const mundo = vi.hoisted(() => ({
  knobs: null as unknown as PacingKnobs,
  ledger: new Map<string, Date[]>(),
  envios: [] as string[],
  amarelos: [] as string[],
  instantes: [] as number[],
}));

vi.mock("@/lib/logger", () => ({ logger: { info: () => undefined, warn: () => undefined, error: () => undefined } }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/agent-engine/pacing/store", () => ({
  loadChannelKnobs: async () => ({ knobs: mundo.knobs, numberActivatedAt: null }),
  loadPacingState: async (_pool: unknown, _org: string, sessionId: string) => {
    const envios = mundo.ledger.get(sessionId) ?? [];
    return { lastSentAt: envios.at(-1) ?? null, sentToday: envios.length, numberActivatedAt: null };
  },
  recordSend: async (_pool: unknown, _org: string, sessionId: string, quando: Date) => {
    mundo.ledger.set(sessionId, [...(mundo.ledger.get(sessionId) ?? []), quando]);
  },
}));
// O número do teste é OFICIAL para a qualidade e sem risco de banimento —
// sem nomear provider fora de `lib/channels/` (cerca `lint:channels`).
vi.mock("@/lib/channels/capabilities", async (original) => {
  const real = await original<typeof Capabilities>();
  return {
    ...real,
    canalTemRiscoDeBanimento: (p: string | null | undefined) => (p === OFICIAL_DO_TESTE ? false : real.canalTemRiscoDeBanimento(p)),
    canalTemQualidadeDaMeta: (p: string | null | undefined) => p === OFICIAL_DO_TESTE || real.canalTemQualidadeDaMeta(p),
  };
});
vi.mock("@/lib/channels/meta/qualidade-do-numero", async (original) => ({
  ...(await original<object>()),
  avisarQualidadeAmarela: async (_admin: unknown, _org: string, sessionId: string) => {
    mundo.amarelos.push(sessionId);
  },
}));
vi.mock("@/lib/atendimento/origem", () => ({
  beginServiceAtOrigin: async (_admin: unknown, _org: string, contato: string, sessionId: string) => ({
    conversation_id: `conv:${contato}:${sessionId}`,
  }),
}));
vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: async (_admin: unknown, ctx: { serviceBoundary: { conversation_id: string } }) => {
    mundo.envios.push(ctx.serviceBoundary.conversation_id);
    mundo.instantes.push(performance.now());
    return { id: `msg-${mundo.envios.length}`, status: "queued" };
  },
}));

import { rodarUmaRodadaDeCampanha } from "@/lib/campanhas/rodada";

type Linha = Record<string, unknown>;

const AGORA = new Date("2026-10-20T14:00:00.000Z"); // terça, 11h em São Paulo

function fakeAdmin(tabelas: Record<string, Linha[]>) {
  const de = (tabela: string) => {
    const filtros: Array<(l: Linha) => boolean> = [];
    let limite = Infinity;
    let patch: Linha | null = null;
    const resolver = () => {
      const linhas = (tabelas[tabela] ?? []).filter((l) => filtros.every((f) => f(l))).slice(0, limite);
      if (patch) for (const l of linhas) Object.assign(l, patch);
      return { data: linhas, error: null, count: linhas.length };
    };
    const b: Record<string, unknown> = new Proxy(
      {},
      {
        get(_alvo, metodo) {
          switch (metodo) {
            case "then":
              return (ok: (v: unknown) => unknown) => Promise.resolve(resolver()).then(ok);
            case "maybeSingle":
              return async () => ({ data: resolver().data[0] ?? null, error: null });
            case "update":
              return (p: Linha) => ((patch = p), b);
            case "eq":
              return (coluna: string, valor: unknown) => {
                if (coluna === "organizations.status") filtros.push((l) => (l.organizations as Linha).status === valor);
                else filtros.push((l) => l[coluna] === valor);
                return b;
              };
            case "in":
              return (coluna: string, valores: unknown[]) => (filtros.push((l) => valores.includes(l[coluna])), b);
            case "gte":
              return (coluna: string, valor: string) => (filtros.push((l) => String(l[coluna] ?? "") >= valor), b);
            case "not":
              return (coluna: string) => (filtros.push((l) => l[coluna] != null), b);
            case "limit":
              return (n: number) => ((limite = n), b);
            default:
              return () => b;
          }
        },
      },
    );
    return b;
  };
  const travas: Array<{ campanha: string; dono: string }> = [];
  return {
    from: de,
    travas,
    rpc: async (nome: string, args: { p_campaign_id: string; p_dono: string }) => {
      if (nome !== "fn_tomar_rajada") return { data: null, error: { message: `rpc ${nome} fora do dublê` } };
      const linha = (tabelas.campaigns ?? []).find((c) => c.id === args.p_campaign_id);
      if (!linha) return { data: false, error: null };
      const livre = linha.rajada_dono == null || linha.rajada_dono === args.p_dono;
      if (livre) {
        linha.rajada_dono = args.p_dono;
        travas.push({ campanha: args.p_campaign_id, dono: args.p_dono });
      }
      return { data: livre, error: null };
    },
  } as never;
}

const campanha = (id: string, principal: string, extra: Linha = {}): Linha => ({
  id,
  organization_id: "org-1",
  channel_session_id: principal,
  name: id,
  message_body: "oi",
  content_version: 1,
  intervalo_segundos: null,
  janela_inicio_hora: null,
  janela_fim_hora: null,
  teto_diario: null,
  teto_horario: null,
  status: "running",
  started_at: "2026-10-20T11:00:00.000Z",
  organizations: { status: "active" },
  message_mode: "template",
  provider_template_name: "promo",
  provider_template_language: "pt_BR",
  ...extra,
});

const pendente = (id: string, campanhaId: string, contato: string): Linha => ({
  id,
  campaign_id: campanhaId,
  status: "pending",
  sent_at: null,
  contact_id: contato,
  recipient_address: null,
  rendered_body: null,
  variables: { modelo: { "1": contato } },
  contacts: {
    id: contato,
    name: contato,
    display_name: null,
    phone_number: `+55819999${contato.length}0000`,
    is_blocked: false,
    is_personal: false,
    is_anonymized: false,
    consent: null,
  },
});

const oficial = (id: string): Linha => ({
  id,
  organization_id: "org-1",
  status: "WORKING",
  daily_message_limit: null,
  provider: OFICIAL_DO_TESTE,
});

function contexto(
  qualidades: Record<string, Qualidade>,
  freio: FreioDoLimite = { usados: 0, limite: 250, presumido: false },
): ContextoDaRodada {
  return {
    qualidade: async (_org, sessionId) => ({
      oficial: true,
      qualidade: qualidades[sessionId] ?? "GREEN",
      limite: 250,
      fonte: "graph",
    }),
    freio: async () => freio,
  };
}

beforeEach(() => {
  mundo.knobs = { ...PACING_DEFAULTS, throttleMs: 0, jitterMaxMs: 0 };
  mundo.ledger.clear();
  mundo.envios.length = 0;
  mundo.amarelos.length = 0;
  mundo.instantes.length = 0;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
});
afterEach(() => {
  vi.useRealTimers();
});


const rapida = (id: string, principal: string, extra: Linha = {}) => campanha(id, principal, { velocidade: "rapida", ...extra });

describe("F3.1: rajadas em paralelo na rodada", () => {
  it("⭐ duas rápidas em números diferentes andam JUNTAS na mesma rodada", async () => {
    const tabelas = {
      campaigns: [rapida("camp-a", "A", { ritmo_por_minuto: 120 }), rapida("camp-b", "B", { ritmo_por_minuto: 120 })],
      campaign_recipients: [
        ...["a1", "a2", "a3"].map((c, i) => pendente(`ra-${i}`, "camp-a", c)),
        ...["b1", "b2", "b3"].map((c, i) => pendente(`rb-${i}`, "camp-b", c)),
      ],
      campaign_channel_sessions: [],
      channel_sessions: [oficial("A"), oficial("B")],
    };
    const r = await rodarUmaRodadaDeCampanha(fakeAdmin(tabelas), AGORA, { contexto: contexto({}) });
    expect(r.enviadas).toBe(6);
    // Em série seria a1,a2,a3,b1,b2,b3: a B só começaria depois de a A acabar.
    const primeiraDaB = mundo.envios.findIndex((e) => e.startsWith("conv:b"));
    const ultimaDaA = mundo.envios.map((e) => e.startsWith("conv:a")).lastIndexOf(true);
    expect(primeiraDaB).toBeLessThan(ultimaDaA);
  });

  it("⭐ o ritmo da campanha manda: 60/min espaça os inícios em 1 s", async () => {
    const tabelas = {
      campaigns: [rapida("camp-a", "A", { ritmo_por_minuto: 60 })],
      campaign_recipients: ["a1", "a2"].map((c, i) => pendente(`ra-${i}`, "camp-a", c)),
      campaign_channel_sessions: [],
      channel_sessions: [oficial("A")],
    };
    await rodarUmaRodadaDeCampanha(fakeAdmin(tabelas), AGORA, { contexto: contexto({}) });
    expect(mundo.envios).toHaveLength(2);
    expect(mundo.instantes[1]! - mundo.instantes[0]!).toBeGreaterThanOrEqual(950);
  });

  it("⭐ entre rodadas, o primeiro início espera o último da campanha + 60/ritmo", async () => {
    const tabelas = {
      campaigns: [rapida("camp-a", "A", { ritmo_por_minuto: 60 })],
      campaign_recipients: [
        { ...pendente("ra-0", "camp-a", "a0"), status: "sent", last_attempt_at: AGORA.toISOString() },
        pendente("ra-1", "camp-a", "a1"),
      ],
      campaign_channel_sessions: [],
      channel_sessions: [oficial("A")],
    };
    const t0 = performance.now();
    await rodarUmaRodadaDeCampanha(fakeAdmin(tabelas), AGORA, { contexto: contexto({}) });
    expect(mundo.envios).toEqual(["conv:a1:A"]);
    expect(mundo.instantes[0]! - t0).toBeGreaterThanOrEqual(950);
  });

  it("⭐ trava tomada por outra rodada: a campanha não envia e o número fica ocupado", async () => {
    const tabelas = {
      campaigns: [
        rapida("camp-a", "A", { rajada_dono: "outra-rodada" }),
        campanha("camp-g", "A", { started_at: "2026-10-20T11:00:05.000Z" }),
      ],
      campaign_recipients: [pendente("ra-0", "camp-a", "a0"), pendente("rg-0", "camp-g", "g0")],
      campaign_channel_sessions: [],
      channel_sessions: [oficial("A")],
    };
    const r = await rodarUmaRodadaDeCampanha(fakeAdmin(tabelas), AGORA, { contexto: contexto({}) });
    expect(mundo.envios).toEqual([]);
    expect(r.detalhe).toContain("camp-a:rajada:travada");
  });

  it("⭐ rápida fora da própria janela não segura o número: a gradual do mesmo número envia", async () => {
    const tabelas = {
      campaigns: [
        // 11h em São Paulo, janela das 20h às 22h: a rápida pararia em `ritmo:`.
        rapida("camp-a", "A", { janela_inicio_hora: 20, janela_fim_hora: 22 }),
        campanha("camp-g", "A", { started_at: "2026-10-20T11:00:05.000Z" }),
      ],
      campaign_recipients: [pendente("ra-0", "camp-a", "a0"), pendente("rg-0", "camp-g", "g0")],
      campaign_channel_sessions: [],
      channel_sessions: [oficial("A")],
    };
    const admin = fakeAdmin(tabelas) as unknown as { travas: unknown[] };
    const r = await rodarUmaRodadaDeCampanha(admin as never, AGORA, { contexto: contexto({}) });
    expect(mundo.envios).toEqual(["conv:g0:A"]);
    expect(r.detalhe).toContain("camp-a:ritmo:");
    // Nem a trava ela toma: não vai mandar nada nesta rodada.
    expect(admin.travas).toHaveLength(0);
  });

  it("⭐ a trava é devolvida no fim, só pelo dono", async () => {
    const tabelas = {
      campaigns: [rapida("camp-a", "A")],
      campaign_recipients: [pendente("ra-0", "camp-a", "a0")],
      campaign_channel_sessions: [],
      channel_sessions: [oficial("A")],
    };
    const admin = fakeAdmin(tabelas) as unknown as { travas: Array<{ dono: string }> };
    await rodarUmaRodadaDeCampanha(admin as never, AGORA, { contexto: contexto({}) });
    expect(admin.travas).toHaveLength(1);
    expect(tabelas.campaigns[0]!.rajada_dono).toBeNull();
    expect(tabelas.campaigns[0]!.rajada_ate).toBeNull();
  });
});
