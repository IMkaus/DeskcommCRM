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
  graphForaDoAr: false,
  semCredencial: false,
  agendaProtegida: false,
  leituraQuebrada: "",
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
    if (mundo.agendaProtegida) throw new AgendaDeferredError({ motivo: "compromisso" } as never);
    if (mundo.semCredencial) return { id: `msg-${mundo.envios.length}`, status: "queued", metadata: { queued_reason: "nao_configurado" } };
    if (mundo.graphForaDoAr) return { id: `msg-${mundo.envios.length}`, status: "failed", error_code: "send_failed", error_message: "fetch failed" };
    return { id: `msg-${mundo.envios.length}`, status: "queued" };
  },
}));

import { AgendaDeferredError } from "@/lib/agenda/protecao-followup";
import { NUMEROS_POR_RODADA, rodarUmaRodadaDeCampanha } from "@/lib/campanhas/rodada";

type Linha = Record<string, unknown>;

const AGORA = new Date("2026-10-20T14:00:00.000Z"); // terça, 11h em São Paulo

function fakeAdmin(tabelas: Record<string, Linha[]>) {
  const de = (tabela: string) => {
    const filtros: Array<(l: Linha) => boolean> = [];
    let limite = Infinity;
    let patch: Linha | null = null;
    let maisRecente = false;
    const resolver = () => {
      if (mundo.leituraQuebrada === tabela && !patch) return { data: null, error: { message: "timeout" }, count: null };
      const linhas = (tabelas[tabela] ?? []).filter((l) => filtros.every((f) => f(l)))
        .sort((a, z) => (maisRecente ? String(z.last_attempt_at).localeCompare(String(a.last_attempt_at)) : 0))
        .slice(0, limite);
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
              return async () => ({ data: resolver().data?.[0] ?? null, error: null });
            case "insert":
              return (l: Linha) => ((tabelas[tabela] ??= []).push(l), b);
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
            case "order":
              return (coluna: string) => ((maisRecente ||= coluna === "last_attempt_at"), b);
            case "gt":
              return (coluna: string, valor: string) =>
                (filtros.push((l) => coluna !== "last_attempt_at" || String(l[coluna] ?? "") > valor), b);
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
  mundo.graphForaDoAr = false;
  mundo.semCredencial = false;
  mundo.agendaProtegida = false;
  mundo.leituraQuebrada = "";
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

describe("F3.2: campanha parada no limite da Meta não toma a vez das outras", () => {
  const freioPorOrg = (cheias: string[]): ContextoDaRodada => {
    const base = contexto({});
    return {
      ...base,
      freio: async (org) => ({ usados: cheias.includes(org) ? 250 : 0, limite: 250, presumido: false }),
    };
  };

  it("⭐ NUMEROS_POR_RODADA campanhas no limite: a seguinte, de outra organização, envia na mesma rodada", async () => {
    const paradas = Array.from({ length: NUMEROS_POR_RODADA }, (_, i) =>
      campanha(`camp-${i}`, `N${i}`, { velocidade: "rapida", organization_id: "org-cheia" }),
    );
    const tabelas = {
      campaigns: [...paradas, campanha("camp-livre", "L", { velocidade: "rapida", started_at: "2026-10-20T12:00:00.000Z" })],
      campaign_recipients: [
        ...paradas.map((c, i) => pendente(`r-${i}`, String(c.id), `c${i}`)),
        pendente("r-livre", "camp-livre", "livre"),
      ],
      campaign_channel_sessions: [],
      channel_sessions: [
        ...paradas.map((_, i) => ({ ...oficial(`N${i}`), organization_id: "org-cheia" })),
        oficial("L"),
      ],
    };
    const r = await rodarUmaRodadaDeCampanha(fakeAdmin(tabelas), AGORA, { contexto: freioPorOrg(["org-cheia"]) });
    expect(mundo.envios).toEqual(["conv:livre:L"]);
    // Conjunto: o dublê ignora o cursor e devolve a mesma página outra vez.
    expect(new Set(r.detalhe.match(/camp-\d:ritmo:limite_meta/g)).size).toBe(NUMEROS_POR_RODADA);
  });

  it("no limite e sem ninguém pendente, a campanha CONCLUI em vez de esperar o saldo voltar", async () => {
    const tabelas = {
      campaigns: [campanha("camp-r", "V", { velocidade: "rapida" })],
      campaign_recipients: [{ ...pendente("r-1", "camp-r", "ana"), status: "sent" }],
      campaign_channel_sessions: [],
      channel_sessions: [oficial("V")],
    };
    const r = await rodarUmaRodadaDeCampanha(fakeAdmin(tabelas), AGORA, { contexto: freioPorOrg(["org-1"]) });
    expect(r.concluidas).toBe(1);
    expect(tabelas.campaigns[0]!.status).toBe("completed");
  });

  it("controle: com um número por QR no rodízio, o limite da Meta não barra a campanha", async () => {
    const tabelas = {
      campaigns: [campanha("camp-m", "V", { velocidade: "rapida" })],
      campaign_recipients: [pendente("r-m", "camp-m", "mia")],
      campaign_channel_sessions: [{ organization_id: "org-1", campaign_id: "camp-m", channel_session_id: "Q" }],
      channel_sessions: [{ ...oficial("V"), status: "STOPPED" }, { ...oficial("Q"), provider: "por-qr-do-teste" }],
    };
    await rodarUmaRodadaDeCampanha(fakeAdmin(tabelas), AGORA, { contexto: freioPorOrg(["org-1"]) });
    expect(mundo.envios).toEqual(["conv:mia:Q"]);
  });

  it("⭐ o freio que lança erro derruba só a campanha dele, não a rodada", async () => {
    const tabelas = {
      campaigns: [
        campanha("camp-ruim", "R", { velocidade: "rapida", organization_id: "org-ruim" }),
        campanha("camp-boa", "L", { velocidade: "rapida", started_at: "2026-10-20T12:00:00.000Z" }),
      ],
      campaign_recipients: [pendente("r-1", "camp-ruim", "ana"), pendente("r-2", "camp-boa", "bia")],
      campaign_channel_sessions: [],
      channel_sessions: [{ ...oficial("R"), organization_id: "org-ruim" }, oficial("L")],
    };
    const base = contexto({});
    const ctx: ContextoDaRodada = {
      ...base,
      freio: async (org) => {
        if (org === "org-ruim") throw new Error("banco piscou");
        return { usados: 0, limite: 250, presumido: false };
      },
    };
    const r = await rodarUmaRodadaDeCampanha(fakeAdmin(tabelas), AGORA, { contexto: ctx });
    expect(mundo.envios).toEqual(["conv:bia:L"]);
    expect(r.detalhe).toContain("camp-rui:erro");
  });

  it("⭐ a leitura compartilhada da rodada avisa UMA vez por número amarelo", async () => {
    const amarela = { oficial: true as const, qualidade: "YELLOW" as const, limite: 250, fonte: "graph" as const };
    const ctx: ContextoDaRodada = { ...contexto({}), qualidade: async () => amarela };
    const tabelas = {
      campaigns: [campanha("camp-r", "V", { velocidade: "rapida" })],
      campaign_recipients: ["a", "b", "c"].map((c, i) => pendente(`r-${i}`, "camp-r", c)),
      campaign_channel_sessions: [],
      channel_sessions: [oficial("V")],
    };
    await rodarUmaRodadaDeCampanha(fakeAdmin(tabelas), AGORA, { contexto: ctx });
    expect(mundo.envios).toHaveLength(3);
    expect(mundo.amarelos).toEqual(["V"]);
  });
});

describe("a plataforma fora do ar não gasta a lista", () => {
  it("⭐ falhas seguidas PAUSAM a campanha com o motivo; quem não foi tentado continua na fila", async () => {
    mundo.graphForaDoAr = true;
    const tabelas = {
      campaigns: [campanha("camp-r", "V", { velocidade: "rapida", ritmo_por_minuto: 600 })],
      campaign_recipients: Array.from({ length: 40 }, (_, i) => pendente(`r-${i}`, "camp-r", `c${i}`)),
      campaign_channel_sessions: [],
      channel_sessions: [oficial("V")],
    };
    const r = await rodarUmaRodadaDeCampanha(fakeAdmin(tabelas), AGORA, { contexto: contexto({}) });
    expect(mundo.envios.length).toBeLessThanOrEqual(8);
    expect(tabelas.campaigns[0]).toMatchObject({ status: "paused", failure_code: "falhas_seguidas" });
    expect(r.detalhe).toContain("pausada:falhas_seguidas");
    // A campanha para sozinha: a Central conta, uma vez, qual e por quê.
    const avisos = (tabelas as Record<string, Linha[]>).agent_inbox_items ?? [];
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ organization_id: "org-1", kind: "channel_number_alert",
      // A campanha, nunca a conexão: a vigia do canal fecha e reescreve todo
      // aviso aberto que aponta para a conexão, e a pausa sumiria da Central.
      ref_kind: "campaign",
      ref_id: "camp-r",
    });
    expect(String(avisos[0]!.body)).toContain("camp-r");
    expect(tabelas.campaign_recipients.filter((l) => l.status === "pending").length).toBeGreaterThanOrEqual(32);
  });
});

describe("no ritmo baixo, as falhas seguidas se somam entre rodadas", () => {
  const minuto = (n: number) => new Date(AGORA.getTime() + n * 60_000);
  function cenario(velocidade: string, extra: Linha = {}) {
    const tabelas = {
      campaigns: [campanha("camp-r", "V", { velocidade, ritmo_por_minuto: 1, ...extra })],
      campaign_recipients: Array.from({ length: 12 }, (_, i) => pendente(`r-${i}`, "camp-r", `c${i}`)),
      campaign_channel_sessions: [],
      channel_sessions: [oficial("V")],
    };
    return tabelas;
  }
  async function rodadas(tabelas: ReturnType<typeof cenario>, de: number, ate: number) {
    for (let i = de; i < ate; i++) {
      vi.setSystemTime(minuto(i));
      await rodarUmaRodadaDeCampanha(fakeAdmin(tabelas), minuto(i), { contexto: contexto({}) });
    }
  }
  // Já tentados e recusados nas rodadas anteriores (a rápida é medida com eles
  // prontos: no teste ela espaçaria os envios em tempo real).
  const recusados = (tabelas: ReturnType<typeof cenario>, n: number, extra: Linha = {}) => {
    for (let i = 0; i < n; i++)
      Object.assign(tabelas.campaign_recipients[i]!, {
        status: "failed",
        last_attempt_at: minuto(i - 10).toISOString(),
        ...extra,
      });
  };

  it("⭐ gradual: uma falha por rodada, e na quinta a campanha PAUSA", async () => {
    mundo.graphForaDoAr = true;
    const tabelas = cenario("gradual");
    await rodadas(tabelas, 0, 10);
    expect(mundo.envios).toHaveLength(5);
    expect(tabelas.campaigns[0]).toMatchObject({ status: "paused", failure_code: "falhas_seguidas" });
  });

  it("⭐ rápida a 1 por minuto: quatro recusados antes e mais um agora PAUSAM", async () => {
    mundo.graphForaDoAr = true;
    const tabelas = cenario("rapida");
    recusados(tabelas, 4);
    // Só um na vez; o sexto segura a campanha aberta (lista esgotada conclui).
    tabelas.campaign_recipients.splice(6);
    tabelas.campaign_recipients[5]!.status = "queued";
    await rodadas(tabelas, 0, 1);
    expect(mundo.envios).toHaveLength(1);
    expect(tabelas.campaigns[0]).toMatchObject({ status: "paused", failure_code: "falhas_seguidas" });
  });

  it("controle: um envio bom no meio zera a conta", async () => {
    mundo.graphForaDoAr = true;
    const tabelas = cenario("gradual");
    recusados(tabelas, 4);
    Object.assign(tabelas.campaign_recipients[2]!, { status: "sent", sent_at: minuto(-8).toISOString() });
    await rodadas(tabelas, 0, 1);
    expect(tabelas.campaigns[0]!.status).toBe("running");
  });

  it("controle: o recusado DEPOIS de aceito (aviso da Meta) é da pessoa, não da plataforma", async () => {
    mundo.graphForaDoAr = true;
    const tabelas = cenario("gradual");
    recusados(tabelas, 4, { sent_at: minuto(-8).toISOString() });
    await rodadas(tabelas, 0, 1);
    expect(tabelas.campaigns[0]!.status).toBe("running");
  });

  it("controle: retomada depois da pausa, as falhas velhas não a param de novo na primeira", async () => {
    mundo.graphForaDoAr = true;
    const tabelas = cenario("gradual", { paused_at: minuto(-1).toISOString() });
    recusados(tabelas, 4);
    await rodadas(tabelas, 0, 1);
    expect(tabelas.campaigns[0]!.status).toBe("running");
  });
});

describe("o que conta, e o que não conta, como queda da plataforma", () => {
  const cenario = (velocidade: string, n = 12) => ({
    campaigns: [campanha("camp-r", "V", { velocidade, ritmo_por_minuto: 600 })],
    campaign_recipients: Array.from({ length: n }, (_, i) => pendente(`r-${i}`, "camp-r", `c${i}`)),
    campaign_channel_sessions: [],
    channel_sessions: [oficial("V")],
  });

  it("⭐ número sem credencial: o modelo parado na fila não é «enviado», e a campanha PAUSA", async () => {
    mundo.semCredencial = true;
    const tabelas = cenario("rapida");
    const r = await rodarUmaRodadaDeCampanha(fakeAdmin(tabelas), AGORA, { contexto: contexto({}) });
    expect(r.enviadas).toBe(0);
    expect(tabelas.campaigns[0]).toMatchObject({ status: "paused", failure_code: "falhas_seguidas" });
    expect(tabelas.campaign_recipients[0]).toMatchObject({ status: "failed", sent_at: null });
  });

  it.each(["rapida", "gradual"])("⭐ %s: horário protegido na agenda é da pessoa, e não pausa a campanha", async (v) => {
    mundo.agendaProtegida = true;
    const tabelas = cenario(v, 7);
    for (let i = 0; i < 7; i++)
      await rodarUmaRodadaDeCampanha(fakeAdmin(tabelas), new Date(AGORA.getTime() + i * 60_000), { contexto: contexto({}) });
    expect(tabelas.campaign_recipients.every((l) => l.status === "failed")).toBe(true);
    expect(tabelas.campaign_recipients[0]).toMatchObject({ last_error_code: "agenda_protegida" });
    expect(tabelas.campaigns[0]!.status).not.toBe("paused");
  });
});

describe("rápida fora da janela espera sem carimbar ninguém", () => {
  it("⭐ nenhuma pessoa ganha nova hora de tentativa enquanto a janela está fechada", async () => {
    const tabelas = {
      // São 11h em São Paulo: a janela só abre às 15h.
      campaigns: [campanha("camp-r", "V", { velocidade: "rapida", janela_inicio_hora: 15, janela_fim_hora: 18 })],
      campaign_recipients: [pendente("r-1", "camp-r", "ana"), pendente("r-2", "camp-r", "bia")],
      campaign_channel_sessions: [],
      channel_sessions: [oficial("V")],
    };
    const r = await rodarUmaRodadaDeCampanha(fakeAdmin(tabelas), AGORA, { contexto: contexto({}) });
    expect(r.detalhe).toContain("camp-r:ritmo:");
    expect(mundo.envios).toEqual([]);
    expect(tabelas.campaign_recipients.map((l) => (l as Linha).next_attempt_at ?? null)).toEqual([null, null]);
  });
});

describe("leitura da fila que falha não conclui a campanha", () => {
  it.each(["rapida", "gradual"])("⭐ %s: com gente na fila e o banco piscando, segue em andamento", async (velocidade) => {
    mundo.leituraQuebrada = "campaign_recipients";
    const tabelas = {
      campaigns: [campanha("camp-r", "V", { velocidade })],
      campaign_recipients: [pendente("r-1", "camp-r", "ana")],
      campaign_channel_sessions: [],
      channel_sessions: [oficial("V")],
    };
    const r = await rodarUmaRodadaDeCampanha(fakeAdmin(tabelas), AGORA, { contexto: contexto({}) });
    expect(tabelas.campaigns[0]!.status).toBe("running");
    expect(r.concluidas).toBe(0);
    expect(r.detalhe).toContain("camp-r:erro");
  });
});
