/**
 * F2.1 — QUEM ESCREVE O TEXTO DO MODELO É O SERVIDOR.
 *
 * A Meta envia o modelo aprovado com os valores; o que fica na conversa tem de
 * ser ESSE texto. Antes, a linha guardava o `body` que a tela ou a integração
 * mandou: um cliente que errasse (ou mentisse) deixava no histórico um texto
 * que o contato nunca recebeu. Agora, para quem digita e para quem integra,
 * `body` e a prévia saem de `renderTemplateBody` com a definição do espelho, e o
 * `body` de quem chama é ignorado — e deixou de ser obrigatório no schema.
 *
 * IA, campanha, follow-up e lembrete já mandam o texto renderizado pela mesma
 * função e seguem como estão.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { deriveActor } from "@/lib/mcp/auth";
import { sendMessageSchema, type SendMessageInput } from "@/lib/schemas";
import { criarDubleDoHandler } from "@/tests/helpers/duble-do-handler";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: "https://s.example/a" }, error: null }) }) },
  }),
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const SESSION = "44444444-4444-4444-8444-444444444444";

const ctxToken: HandlerCtx = { organization_id: ORG, actor: deriveActor(["mcp:write"], "77777777-7777-4777-8777-777777777777"), requestId: "r1" };
const ctxTela: HandlerCtx = { organization_id: ORG, actor: { type: "user", id: "55555555-5555-4555-8555-555555555555" }, requestId: "r2" };
const ctxIa: HandlerCtx = { organization_id: ORG, actor: { type: "ai_agent", id: "run-1", role: "agent" }, requestId: "r3" };

function conversa() {
  return {
    id: CONV,
    organization_id: ORG,
    contact_id: "33333333-3333-4333-8333-333333333333",
    channel_session_id: SESSION,
    is_group: false,
    group_chat_id: null,
    bot_silenced_until: null,
    provider_conversation_id: null,
    // Janela aberta: este arquivo não é sobre a janela.
    last_inbound_at: new Date(Date.now() - 3_600_000).toISOString(),
    contacts: { phone_number: "+5531999998888", wa_identity: null, wa_lid: null, is_blocked: false },
    channel_sessions: { id: SESSION, organization_id: ORG, provider: "meta_cloud", waha_session_name: null, status: "WORKING", archived_at: null },
  };
}

const ESPELHO = {
  name: "pedido_saiu",
  language: "pt_BR",
  status: "APPROVED",
  contract_hash: "h",
  parameter_format: "POSITIONAL",
  components: [{ type: "BODY", text: "Olá {{1}}, seu pedido saiu." }],
};

const envio = (extra: Partial<SendMessageInput> = {}) =>
  ({
    conversation_id: CONV,
    type: "template",
    template_name: "pedido_saiu",
    template_language: "pt_BR",
    template_values: { "1": "Rafael" },
    ...extra,
  }) as SendMessageInput;

function metaAceita() {
  vi.stubEnv("META_PHONE_NUMBER_ID", "1103328999528818");
  vi.stubEnv("META_SYSTEM_USER_TOKEN", "tok");
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.OK" }] }) }),
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("F2.1 — o texto do modelo sai do servidor", () => {
  it("o schema aceita modelo sem body, e ainda exige o nome do modelo", () => {
    expect(sendMessageSchema.safeParse({ conversation_id: CONV, type: "template", template_name: "x" }).success).toBe(true);
    expect(sendMessageSchema.safeParse({ conversation_id: CONV, type: "template" }).success).toBe(false);
  });

  it("⭐ integração que manda body falso: grava o texto que a Meta envia, não o do cliente", async () => {
    metaAceita();
    const { supabase, capturas } = criarDubleDoHandler({ conversation: conversa(), templateRow: ESPELHO });

    await sendMessageHandler(supabase, ctxToken, envio({ body: "Pagamento aprovado, obrigado!" }));

    const linha = capturas.inserts.messages![0]!;
    expect(linha.body).toBe("Olá Rafael, seu pedido saiu.");
    // A bolha diz qual modelo mesmo se o envio falhar depois.
    expect(linha).toMatchObject({ template_name: "pedido_saiu", template_language: "pt_BR" });
    const previa = capturas.patches.conversations?.find((p) => "last_message_preview" in p);
    expect(previa?.last_message_preview).toContain("Olá Rafael");
  });

  it("⭐ F3.2/F3.6: a linha do modelo tem o que o freio de 24 h e o custo da Meta contam", async () => {
    // `fn_meta_contatos_abordados_24h` conta type='template', outbound, não
    // falhada, com sent_at e pelo número da conversa; `fn_custo_meta_por_dia`
    // agrupa por sent_at. Se o insert mudar qualquer um, os dois param de
    // enxergar o envio — e os testes de banco seguiriam verdes com linhas à mão.
    metaAceita();
    const { supabase, capturas } = criarDubleDoHandler({ conversation: conversa(), templateRow: ESPELHO });
    await sendMessageHandler(supabase, ctxToken, envio({}));
    const linha = capturas.inserts.messages![0]!;
    expect(linha).toMatchObject({ type: "template", direction: "outbound", channel_session_id: SESSION });
    // `sent_at` sai do `DEFAULT now()` do banco (F4.1): a CHAVE não pode ir no
    // insert. `null` explícito venceria o default e sumiria dos dois contadores.
    expect(linha).not.toHaveProperty("sent_at");
    expect(linha.status).not.toBe("failed");
  });

  it("quem digita na tela não precisa mandar o texto", async () => {
    metaAceita();
    const { supabase, capturas } = criarDubleDoHandler({ conversation: conversa(), templateRow: ESPELHO });

    await sendMessageHandler(supabase, ctxTela, envio());

    expect(capturas.inserts.messages![0]!.body).toBe("Olá Rafael, seu pedido saiu.");
  });

  it("a IA já manda renderizado e segue como está", async () => {
    metaAceita();
    const { supabase, capturas } = criarDubleDoHandler({ conversation: conversa(), templateRow: ESPELHO });

    await sendMessageHandler(supabase, ctxIa, envio({ body: "Olá Rafael, seu pedido saiu. (IA)" }));

    expect(capturas.inserts.messages![0]!.body).toBe("Olá Rafael, seu pedido saiu. (IA)");
  });
});
