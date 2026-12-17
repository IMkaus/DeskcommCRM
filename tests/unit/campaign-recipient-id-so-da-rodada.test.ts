/**
 * F3.3 — `metadata.campaign_recipient_id` só sobrevive vindo da rodada da própria campanha.
 *
 * Desde a 9801 o gatilho de ack liga a mensagem ao destinatário por esse campo,
 * antes de a rodada gravar `message_id`. Quem pudesse mandá-lo pela API faria o
 * ack de uma mensagem qualquer contar como entrega de outra campanha. Por isso é
 * lista de PERMISSÃO: só o ator `webhook_source` com id `campaign:<campaign_id>`
 * (`lib/campanhas/rodada.ts`) o mantém; qualquer outro ator o perde.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { SendMessageInput } from "@/lib/schemas";
import { criarDubleDoHandler } from "../helpers/duble-do-handler";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ storage: { from: () => ({ createSignedUrl: vi.fn() }) } }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";
const CAMPANHA = "66666666-6666-4666-8666-666666666666";
const DESTINATARIO = "77777777-7777-4777-8777-777777777777";

const input = {
  conversation_id: CONV,
  type: "text",
  body: "oi",
  metadata: { source: "campaign", campaign_id: CAMPANHA, campaign_recipient_id: DESTINATARIO },
} as SendMessageInput;

function duble() {
  return criarDubleDoHandler({
    conversation: {
      id: CONV,
      organization_id: ORG,
      contact_id: CONTACT,
      channel_session_id: SESSION,
      is_group: false,
      group_chat_id: null,
      contacts: { phone_number: "+553****8888", wa_identity: null, wa_lid: null, is_blocked: false },
      channel_sessions: { provider: "waha", waha_session_name: "default", status: "WORKING", archived_at: null, metadata: {} },
    },
  });
}

async function metadataGravado(actor: HandlerCtx["actor"]) {
  vi.stubEnv("WAHA_API_BASE_URL", "http://localhost:3030");
  vi.stubEnv("WAHA_API_KEY", "test-key");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: { id: "3EB0" } }), { status: 200 })));
  const { supabase, capturas } = duble();
  await sendMessageHandler(supabase, { organization_id: ORG, actor, requestId: "req-9801" }, input);
  return capturas.inserts.messages?.at(-1)?.metadata as Record<string, unknown> | undefined;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("campaign_recipient_id no metadata da mensagem", () => {
  it("a rodada da própria campanha o mantém", async () => {
    const m = await metadataGravado({ type: "webhook_source", id: `campaign:${CAMPANHA}` });
    expect(m?.campaign_recipient_id).toBe(DESTINATARIO);
  });

  it("a rodada de OUTRA campanha não o mantém", async () => {
    const m = await metadataGravado({ type: "webhook_source", id: "campaign:88888888-8888-4888-8888-888888888888" });
    expect(m?.campaign_recipient_id).toBeUndefined();
  });

  for (const [rotulo, actor] of [
    ["token de API", { type: "api_token", id: "tok-1" }],
    ["módulo conectado", { type: "module", id: "tok-2", slug: "pub/mod" }],
    ["pessoa", { type: "user", id: "55555555-5555-4555-8555-555555555555" }],
    ["agente de IA", { type: "ai_agent", id: "agente-1", role: "agent" }],
    ["regra de automação", { type: "webhook_source", id: "regra-1" }],
    ["envio de teste da campanha", { type: "webhook_source", id: `campaign-test:${CAMPANHA}` }],
  ] as const) {
    it(`${rotulo} perde o campo, e o resto do metadata fica`, async () => {
      const m = await metadataGravado(actor as HandlerCtx["actor"]);
      expect(m?.campaign_recipient_id).toBeUndefined();
      expect(m?.campaign_id).toBe(CAMPANHA);
    });
  }
});
