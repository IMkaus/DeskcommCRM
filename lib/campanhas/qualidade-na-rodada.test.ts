/**
 * F3.2 — a qualidade e o limite de 24 h do número oficial dentro da RODADA.
 *
 * O contexto da rodada (qualidade por número, freio do limite por organização)
 * é injetado: o que se mede aqui é a decisão da rodada, não a Graph. O mesmo
 * PostgREST em memória de `rodizio-na-rodada.test.ts`.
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
  // F3.1: a trava da rajada (`fn_tomar_rajada`) sempre livre neste dublê.
  return { from: de, rpc: async () => ({ data: true, error: null }) } as never;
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
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("F3.2: número vermelho sai do rodízio", () => {
  function cenario() {
    const tabelas = {
      campaigns: [campanha("camp-a", "V")],
      campaign_recipients: [pendente("r-1", "camp-a", "ana")],
      campaign_channel_sessions: [{ organization_id: "org-1", campaign_id: "camp-a", channel_session_id: "X" }],
      channel_sessions: [oficial("V"), oficial("X")],
    };
    return { tabelas, admin: fakeAdmin(tabelas) };
  }

  it("⭐ o principal vermelho fica de fora: a mensagem sai pelo vinculado verde", async () => {
    const { admin } = cenario();
    const r = await rodarUmaRodadaDeCampanha(admin, AGORA, { contexto: contexto({ V: "RED" }) });
    expect(mundo.envios).toEqual(["conv:ana:X"]);
    expect(r.enviadas).toBe(1);
  });

  it("⭐ todos vermelhos: nada sai e a campanha PAUSA com o motivo", async () => {
    const { tabelas, admin } = cenario();
    const r = await rodarUmaRodadaDeCampanha(admin, AGORA, { contexto: contexto({ V: "RED", X: "RED" }) });
    expect(mundo.envios).toEqual([]);
    expect(r.detalhe).toContain("camp-a:pausada:qualidade_do_numero_baixa");
    expect(tabelas.campaigns[0]).toMatchObject({ status: "paused", failure_code: "qualidade_do_numero_baixa" });
    expect(String(tabelas.campaigns[0]!.failure_detail)).toMatch(/vermelh/);
  });

  it("⭐ a agendada cuja hora chegou, com todos vermelhos, termina PAUSADA e não envia", async () => {
    const { tabelas, admin } = cenario();
    Object.assign(tabelas.campaigns[0]!, { status: "scheduled", scheduled_at: "2026-10-20T13:00:00.000Z" });
    const r = await rodarUmaRodadaDeCampanha(admin, AGORA, { contexto: contexto({ V: "RED", X: "RED" }) });
    expect(mundo.envios).toEqual([]);
    expect(r.promovidas).toBe(1);
    expect(tabelas.campaigns[0]).toMatchObject({ status: "paused", failure_code: "qualidade_do_numero_baixa" });
  });

  it("controle: um vermelho e o outro FORA DO AR não pausam — só esperam", async () => {
    const { tabelas, admin } = cenario();
    Object.assign(tabelas.channel_sessions[1]!, { status: "STOPPED" });
    const r = await rodarUmaRodadaDeCampanha(admin, AGORA, { contexto: contexto({ V: "RED" }) });
    expect(mundo.envios).toEqual([]);
    expect(r.detalhe).toContain("camp-a:canal:sem_numero_livre");
    expect(tabelas.campaigns[0]!.status).toBe("running");
  });

  it("amarelo envia e avisa na Central", async () => {
    const { admin } = cenario();
    await rodarUmaRodadaDeCampanha(admin, AGORA, { contexto: contexto({ V: "YELLOW", X: "YELLOW" }) });
    expect(mundo.envios).toHaveLength(1);
    expect(mundo.amarelos.length).toBeGreaterThanOrEqual(1);
  });
});

describe("F3.2: o freio do limite de 24 h", () => {
  function cenario(n: number) {
    const tabelas = {
      campaigns: [campanha("camp-r", "V", { velocidade: "rapida" })],
      campaign_recipients: Array.from({ length: n }, (_, i) => pendente(`r-${i}`, "camp-r", `c${i}`)),
      campaign_channel_sessions: [],
      channel_sessions: [oficial("V")],
    };
    return { tabelas, admin: fakeAdmin(tabelas) };
  }

  it("⭐ limite 250 com 248 já abordados: a rápida manda 2 e para SEM pausar", async () => {
    const { tabelas, admin } = cenario(5);
    const freio = { usados: 248, limite: 250, presumido: false };
    const r = await rodarUmaRodadaDeCampanha(admin, AGORA, { contexto: contexto({}, freio) });
    expect(mundo.envios).toHaveLength(2);
    expect(freio.usados).toBe(250);
    expect(r.detalhe).toContain("ritmo:limite_meta");
    expect(tabelas.campaigns[0]!.status).toBe("running");
  });

  it("controle: com folga, as 5 saem", async () => {
    const { admin } = cenario(5);
    await rodarUmaRodadaDeCampanha(admin, AGORA, { contexto: contexto({}) });
    expect(mundo.envios).toHaveLength(5);
  });

  it("texto livre pelo oficial não gasta o limite (ele conta só modelo)", async () => {
    const tabelas = {
      campaigns: [campanha("camp-t", "V", { message_mode: "text" })],
      campaign_recipients: [{ ...pendente("r-t", "camp-t", "tom"), variables: null }],
      campaign_channel_sessions: [],
      channel_sessions: [oficial("V")],
    };
    const freio = { usados: 250, limite: 250, presumido: false };
    await rodarUmaRodadaDeCampanha(fakeAdmin(tabelas), AGORA, { contexto: contexto({}, freio) });
    expect(mundo.envios).toEqual(["conv:tom:V"]);
    expect(freio.usados).toBe(250);
  });
});
