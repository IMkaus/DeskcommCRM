/**
 * F2.2 — O ENVIO USA O ARQUIVO GUARDADO NO MODELO.
 *
 * Modelo com cabeçalho de imagem exige o link em TODO envio. Com o arquivo
 * guardado no modelo (`header_media_path`), quem envia não cola link: o
 * servidor assina na hora e o põe no cabeçalho. A linha da mensagem guarda o
 * CAMINHO em `metadata.template_media`, nunca o link assinado (expira) nem
 * `media_storage_path` (a anonimização apagaria o arquivo do modelo).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { criarDubleDoHandler } from "@/tests/helpers/duble-do-handler";
import type { SendMessageInput } from "@/lib/schemas";

const assinados: string[] = [];
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: {
      from: () => ({
        createSignedUrl: async (caminho: string) => {
          assinados.push(caminho);
          return { data: { signedUrl: `https://s.example/sign/${caminho}?t=1` }, error: null };
        },
      }),
    },
  }),
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const SESSION = "44444444-4444-4444-8444-444444444444";
const ARQ = "3f2b8c1e-0d4a-4c6b-9e1f-7a8b9c0d1e2f";
const CAMINHO = `${ORG}/templates/${ARQ}.jpg`;

const ctxTela: HandlerCtx = { organization_id: ORG, actor: { type: "user", id: "55555555-5555-4555-8555-555555555555" }, requestId: "r1" };
const ctxCampanha: HandlerCtx = { organization_id: ORG, actor: { type: "webhook_source", id: "campaign:c1" }, requestId: "r2" };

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
    last_inbound_at: null,
    contacts: { phone_number: "+5531999998888", wa_identity: null, wa_lid: null, is_blocked: false },
    channel_sessions: { id: SESSION, organization_id: ORG, provider: "meta_cloud", waha_session_name: null, status: "WORKING", archived_at: null },
  };
}

const ESPELHO = {
  name: "oferta_natal",
  language: "pt_BR",
  status: "APPROVED",
  contract_hash: "h",
  parameter_format: "POSITIONAL",
  components: [
    { type: "HEADER", format: "IMAGE" },
    { type: "BODY", text: "Olá {{1}}, temos uma oferta." },
  ],
  header_media_path: CAMINHO,
  header_media_mime: "image/jpeg",
};

const envio = (extra: Partial<SendMessageInput> = {}) =>
  ({
    conversation_id: CONV,
    type: "template",
    template_name: "oferta_natal",
    template_language: "pt_BR",
    template_values: { "1": "Rafael" },
    ...extra,
  }) as SendMessageInput;

let corpos: Array<Record<string, unknown>> = [];
function metaAceita() {
  corpos = [];
  vi.stubEnv("META_PHONE_NUMBER_ID", "1103328999528818");
  vi.stubEnv("META_SYSTEM_USER_TOKEN", "tok");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: { body?: string }) => {
      if (init?.body) corpos.push(JSON.parse(init.body) as Record<string, unknown>);
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.OK" }] }) };
    }),
  );
}

function cabecalhoEnviado(): unknown {
  const corpo = corpos.find((c) => c.type === "template") as
    | { template: { components?: Array<{ type: string; parameters: unknown[] }> } }
    | undefined;
  return corpo?.template.components?.find((c) => c.type === "header")?.parameters[0];
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  assinados.length = 0;
});

describe("F2.2 — mídia do cabeçalho sem colar link", () => {
  it("⭐ sem link no envio: a Meta recebe o arquivo do modelo, assinado na hora", async () => {
    metaAceita();
    const { supabase, capturas } = criarDubleDoHandler({ conversation: conversa(), templateRow: ESPELHO, projetarModelo: true });

    const msg = await sendMessageHandler(supabase, ctxTela, envio());

    expect((msg as { status: string }).status).not.toBe("failed");
    expect(assinados).toEqual([CAMINHO]);
    expect(cabecalhoEnviado()).toEqual({ type: "image", image: { link: `https://s.example/sign/${CAMINHO}?t=1` } });
    const linha = capturas.inserts.messages![0]!;
    expect((linha.metadata as Record<string, unknown>).template_media).toEqual({ path: CAMINHO, mime: "image/jpeg" });
    // O link assinado expira: não fica na linha.
    expect(JSON.stringify(linha)).not.toContain("s.example");
    expect(linha.media_storage_path ?? null).toBeNull();
  });

  it("a campanha (webhook_source) também sai com o arquivo", async () => {
    metaAceita();
    const { supabase } = criarDubleDoHandler({ conversation: conversa(), templateRow: ESPELHO, projetarModelo: true });

    await sendMessageHandler(supabase, ctxCampanha, envio({ body: "Olá Rafael, temos uma oferta." }));

    expect(cabecalhoEnviado()).toEqual({ type: "image", image: { link: `https://s.example/sign/${CAMINHO}?t=1` } });
  });

  it("o agente de IA (plano B fora da janela) também sai com o arquivo", async () => {
    metaAceita();
    const ctxIa = {
      organization_id: ORG,
      actor: { type: "ai_agent", id: "66666666-6666-4666-8666-666666666666", role: "manager" },
      requestId: "r3",
    } as unknown as HandlerCtx;
    const { supabase, capturas } = criarDubleDoHandler({ conversation: conversa(), templateRow: ESPELHO, projetarModelo: true });

    await sendMessageHandler(supabase, ctxIa, envio({ body: "Olá Rafael, temos uma oferta." }));

    expect(cabecalhoEnviado()).toEqual({ type: "image", image: { link: `https://s.example/sign/${CAMINHO}?t=1` } });
    const linha = capturas.inserts.messages![0]!;
    expect((linha.metadata as Record<string, unknown>).template_media).toEqual({ path: CAMINHO, mime: "image/jpeg" });
  });

  it("quem mandou link continua mandando: nada é assinado nem gravado como arquivo do modelo", async () => {
    metaAceita();
    const { supabase, capturas } = criarDubleDoHandler({ conversation: conversa(), templateRow: ESPELHO, projetarModelo: true });

    await sendMessageHandler(supabase, ctxTela, envio({ template_values: { "1": "Rafael", "header:1": "https://cdn.test/a.jpg" } }));

    expect(assinados).toEqual([]);
    expect(cabecalhoEnviado()).toEqual({ type: "image", image: { link: "https://cdn.test/a.jpg" } });
    expect((capturas.inserts.messages![0]!.metadata as Record<string, unknown>).template_media).toBeUndefined();
  });

  it("um `template_media` forjado pelo cliente é descartado", async () => {
    metaAceita();
    const { supabase, capturas } = criarDubleDoHandler({
      conversation: conversa(),
      templateRow: { ...ESPELHO, header_media_path: null, header_media_mime: null },
      projetarModelo: true,
    });

    await sendMessageHandler(
      supabase,
      ctxTela,
      envio({
        template_values: { "1": "Rafael", "header:1": "https://cdn.test/a.jpg" },
        metadata: { template_media: { path: "outra-org/templates/x.jpg", mime: "image/jpeg" } },
      }),
    ).catch(() => null);

    const linha = capturas.inserts.messages?.[0];
    expect(linha && (linha.metadata as Record<string, unknown>).template_media).toBeUndefined();
  });
});
