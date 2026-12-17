/**
 * F4.1 — a mensagem de saída nova NÃO leva `sent_at` no insert: quem carimba é
 * o `DEFAULT now()` do banco, o mesmo relógio de `service_started_at`.
 *
 * Com o relógio do app, um app 2 s atrasado gravava a abertura da campanha
 * antes do atendimento que ela abriu, e o agente não via a oferta. O efeito no
 * contexto está provado em `tests/invariants/relogio-do-banco-na-saida.test.ts`;
 * aqui se prova que os dois emissores (o handler de envio e o worker de
 * resposta da IA) deixaram de mandar o carimbo.
 *
 * Dublê COMPARTILHADO (`tests/helpers/duble-do-handler.ts`), como a catraca
 * `send-message-handler-nao-ganha-novo-duble` pede.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { SendMessageInput } from "@/lib/schemas";
import { criarDubleDoHandler } from "@/tests/helpers/duble-do-handler";

const estado = vi.hoisted(() => ({ admin: null as unknown }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () =>
    estado.admin ?? { storage: { from: () => ({ createSignedUrl: vi.fn() }) } },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { persistAndDispatch } from "@/workers/ai-response-worker";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";
const USER = "55555555-5555-4555-8555-555555555555";

const ctxTela: HandlerCtx = { organization_id: ORG, actor: { type: "user", id: USER }, requestId: "req-f41" };

const conversa = {
  id: CONV,
  organization_id: ORG,
  contact_id: CONTACT,
  channel_session_id: SESSION,
  is_group: false,
  group_chat_id: null,
  bot_silenced_until: null,
  provider_conversation_id: null,
  last_inbound_at: new Date(Date.now() - 3_600_000).toISOString(),
  contacts: { phone_number: "+553****8888", wa_identity: null, wa_lid: null, is_blocked: false },
  channel_sessions: { provider: "waha", waha_session_name: "default", status: "WORKING", archived_at: null, metadata: {} },
};

beforeEach(() => {
  vi.stubEnv("WAHA_API_BASE_URL", "http://localhost:3030");
  vi.stubEnv("WAHA_API_KEY", "test-key");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ id: { id: "3EB0F41" } }), { status: 200 })),
  );
});

afterEach(() => {
  estado.admin = null;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("F4.1: a saída nasce com o relógio do banco", () => {
  it("o handler de envio não manda sent_at no insert", async () => {
    const duble = criarDubleDoHandler({ conversation: conversa });
    await sendMessageHandler(duble.supabase, ctxTela, {
      conversation_id: CONV,
      type: "text",
      body: "Oi! Vi que você se interessou.",
    } as SendMessageInput);
    const linha = duble.capturas.inserts.messages?.at(-1);
    expect(linha, "controle: o envio inseriu a mensagem").toBeDefined();
    expect(linha).not.toHaveProperty("sent_at");
  });

  it("o worker de resposta da IA não manda sent_at no insert", async () => {
    const inserts: Array<Record<string, unknown>> = [];
    const boundary = {
      organization_id: ORG,
      contact_id: CONTACT,
      conversation_id: CONV,
      service_revision: 1,
      demanda_id: null,
      demanda_revision: null,
    };
    estado.admin = {
      from: () => ({
        insert: (row: Record<string, unknown>) => {
          inserts.push(row);
          return { select: () => ({ single: async () => ({ data: { id: "m1" }, error: null }) }) };
        },
      }),
      rpc: (nome: string) =>
        Promise.resolve(
          nome === "fn_service_boundary"
            ? { data: { ...boundary, status: "open", demanda_fechada_em: null }, error: null }
            : { data: null, error: null },
        ),
    };
    await persistAndDispatch(
      {
        organization_id: ORG,
        conversation_id: CONV,
        channel_session_id: SESSION,
        contact_id: CONTACT,
        agent: { id: "a1", active_kb_version_id: null },
        serviceBoundary: boundary,
      } as never,
      { finish_reason: "stop", citations: [] } as never,
      "Nosso prazo é de 3 dias úteis.",
    );
    expect(inserts, "controle: o worker inseriu a resposta").toHaveLength(1);
    expect(inserts[0]).not.toHaveProperty("sent_at");
  });
});
