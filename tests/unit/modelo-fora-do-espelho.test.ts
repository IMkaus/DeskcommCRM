/**
 * F2.4 — MODELO FORA DO ESPELHO, NO NÚMERO OFICIAL DIRETO.
 *
 * Quem digita ou integra escolhe um modelo que o espelho local não tem (criado
 * na Meta agora há pouco, ou nome errado). Antes a linha nascia, o envio
 * falhava com `template_missing` e a conversa ficava com uma bolha vermelha.
 * Agora: UMA sincronização e, se continuar ausente, 422 `modelo_nao_encontrado`
 * antes do insert. Erro na sincronização não barra (segue como antes). Depois
 * de sincronizar, a conexão fica 60 s sem nova sincronização.
 *
 * Campanha, IA e follow-up seguem como hoje, e o parceiro também.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import {
  PRAZO_DA_SINCRONIZACAO_NO_ENVIO_MS,
  buscarModeloAusente,
  esquecerSincronizacoesDeModelo,
} from "@/lib/channels/meta/modelo-ausente";
import type * as ModeloAusente from "@/lib/channels/meta/modelo-ausente";
import { criarDubleDoHandler, type OpcoesDoDubleDoHandler } from "@/tests/helpers/duble-do-handler";
import type { SendMessageInput } from "@/lib/schemas";

const sincronizar = vi.fn(async (): Promise<void> => {});
vi.mock("@/lib/channels/meta/modelo-ausente", async (original) => ({
  ...(await original<typeof ModeloAusente>()),
  sincronizarModelosDaConexao: (...args: unknown[]) => sincronizar(...(args as [])),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
// A credencial cai na reserva do ambiente (`META_*`, abaixo): o admin client de
// verdade iria ao banco pelo `fetch` dublado. A sincronização é dublada à parte.
vi.mock("@/lib/supabase/admin", () => {
  // Toda consulta volta vazia: sem credencial gravada, vale a do ambiente.
  const vazia: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "in", "order", "limit"]) vazia[m] = () => vazia;
  vazia.maybeSingle = async () => ({ data: null, error: null });
  vazia.single = async () => ({ data: null, error: null });
  vazia.then = (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
  return { createAdminClient: () => ({ from: () => vazia, rpc: async () => ({ data: null, error: null }) }) };
});

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const SESSION = "44444444-4444-4444-8444-444444444444";

const ctxTela: HandlerCtx = { organization_id: ORG, actor: { type: "user", id: "55555555-5555-4555-8555-555555555555" }, requestId: "r1" };
const ctxToken: HandlerCtx = { organization_id: ORG, actor: { type: "api_token", id: "tok-1" }, requestId: "r2" };
const ctxCampanha: HandlerCtx = { organization_id: ORG, actor: { type: "webhook_source", id: "campaign:c1" }, requestId: "r3" };

function conversa(provider = "meta_cloud") {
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
    channel_sessions: {
      id: SESSION,
      organization_id: ORG,
      provider,
      meta_phone_number_id: "1103328999528818",
      waha_session_name: null,
      status: "WORKING",
      archived_at: null,
    },
  };
}

const ESPELHO = {
  name: "boas_vindas",
  language: "pt_BR",
  status: "APPROVED",
  contract_hash: "h",
  parameter_format: "POSITIONAL",
  components: [{ type: "BODY", text: "Olá! Seja bem-vindo." }],
  header_media_path: null,
  header_media_mime: null,
};

const envio = () =>
  ({ conversation_id: CONV, type: "template", template_name: "boas_vindas", template_language: "pt_BR" }) as SendMessageInput;

function metaAceita() {
  vi.stubEnv("META_PHONE_NUMBER_ID", "1103328999528818");
  vi.stubEnv("META_SYSTEM_USER_TOKEN", "tok");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.OK" }] }) })),
  );
}

async function erroDe(p: Promise<unknown>): Promise<ApiError | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return e as ApiError;
  }
}

beforeEach(() => {
  esquecerSincronizacoesDeModelo();
  sincronizar.mockReset();
  sincronizar.mockImplementation(async () => {});
  metaAceita();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("F2.4 — modelo que o espelho não tem", () => {
  it("⭐ a sincronização traz o modelo: o envio segue, como se ele sempre estivesse lá", async () => {
    const opcoes: OpcoesDoDubleDoHandler = { conversation: conversa(), templateRow: null, projetarModelo: true };
    sincronizar.mockImplementation(async () => {
      opcoes.templateRow = ESPELHO;
    });
    const { supabase, capturas } = criarDubleDoHandler(opcoes);

    const msg = await sendMessageHandler(supabase, ctxTela, envio());

    expect(sincronizar).toHaveBeenCalledTimes(1);
    expect((msg as { status: string }).status).not.toBe("failed");
    // F2.1 vale para o modelo recém-sincronizado: o texto é o da definição.
    expect(capturas.inserts.messages![0]!.body).toBe("Olá! Seja bem-vindo.");
  });

  it("⭐ continua ausente: 422 modelo_nao_encontrado e NADA é gravado", async () => {
    const { supabase, capturas } = criarDubleDoHandler({ conversation: conversa(), templateRow: null });

    const erro = await erroDe(sendMessageHandler(supabase, ctxToken, envio()));

    expect(erro).toBeInstanceOf(ApiError);
    expect(erro?.status).toBe(422);
    expect(erro?.code).toBe("modelo_nao_encontrado");
    expect(erro?.details).toMatchObject({ template_name: "boas_vindas", template_language: "pt_BR" });
    expect(capturas.inserts.messages ?? []).toHaveLength(0);
  });

  it("de novo em menos de 60 s: 422 sem sincronizar outra vez", async () => {
    const { supabase } = criarDubleDoHandler({ conversation: conversa(), templateRow: null });

    await erroDe(sendMessageHandler(supabase, ctxTela, envio()));
    const segundo = await erroDe(sendMessageHandler(supabase, ctxTela, envio()));

    expect(segundo?.code).toBe("modelo_nao_encontrado");
    expect(sincronizar).toHaveBeenCalledTimes(1);
  });

  it("depois dos 60 s, sincroniza de novo", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-17T10:00:00Z"));
      const { supabase } = criarDubleDoHandler({ conversation: conversa(), templateRow: null });
      await erroDe(sendMessageHandler(supabase, ctxTela, envio()));
      vi.setSystemTime(new Date("2026-12-17T10:01:01Z"));
      await erroDe(sendMessageHandler(supabase, ctxTela, envio()));
      expect(sincronizar).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("erro na sincronização não barra: a linha nasce e o envio decide, como antes", async () => {
    sincronizar.mockRejectedValue(new Error("syncTemplates: Graph API respondeu 500"));
    const { supabase, capturas } = criarDubleDoHandler({ conversation: conversa(), templateRow: null });

    const erro = await erroDe(sendMessageHandler(supabase, ctxTela, envio()));

    expect(erro?.code).not.toBe("modelo_nao_encontrado");
    expect(capturas.inserts.messages).toHaveLength(1);
  });

  it("a releitura falhou: sem conferir agora E na próxima vez — nunca vira 'ausente'", async () => {
    const passos = {
      sincronizar: vi.fn(async () => {}),
      reler: vi.fn(async (): Promise<boolean> => {
        throw new Error("banco fora");
      }),
    };
    expect(await buscarModeloAusente("conexao-x", passos)).toEqual({ tipo: "sem_conferir", erro: "banco fora" });
    // Dentro da espera, a lembrança tem de ser "não deu para conferir", e não
    // "o espelho está fresco e o modelo não estava lá" — isso viraria 422.
    expect(await buscarModeloAusente("conexao-x", passos)).toEqual({ tipo: "sem_conferir", erro: null });
  });

  it("a leitura do espelho falhou: o envio segue, sem sincronizar, e o erro fica no log", async () => {
    const { logger } = await import("@/lib/logger");
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const { supabase } = criarDubleDoHandler({ conversation: conversa(), templateRow: null, erroNoModelo: "timeout" });

    await sendMessageHandler(supabase, ctxTela, envio()).catch(() => null);

    expect(sincronizar).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      "[messages] leitura do modelo no espelho falhou, o envio segue",
      expect.objectContaining({ detail: "timeout" }),
    );
    warn.mockRestore();
  });

  it("sincronização que não responde não prende o envio: passa do prazo, segue sem conferir", async () => {
    vi.useFakeTimers();
    try {
      const passos = { sincronizar: () => new Promise<void>(() => {}), reler: vi.fn(async () => true) };
      const busca = buscarModeloAusente("conexao-lenta", passos);
      await vi.advanceTimersByTimeAsync(PRAZO_DA_SINCRONIZACAO_NO_ENVIO_MS + 1);
      expect(await busca).toMatchObject({ tipo: "sem_conferir" });
      expect(passos.reler).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("passado o prazo, a sincronização é CANCELADA, não fica rodando por trás", async () => {
    // Uma sincronização atrasada que terminasse depois de outra mais nova
    // gravaria a lista velha por cima e marcaria DISABLED o modelo recém-criado.
    vi.useFakeTimers();
    try {
      let sinal: AbortSignal | undefined;
      const passos = {
        sincronizar: (s?: AbortSignal) => {
          sinal = s;
          return new Promise<void>(() => {});
        },
        reler: vi.fn(async () => true),
      };
      const busca = buscarModeloAusente("conexao-cancelada", passos);
      expect(sinal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(PRAZO_DA_SINCRONIZACAO_NO_ENVIO_MS + 1);
      await busca;
      expect(sinal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("o cancelamento chega ao pedido à Graph da sincronização", async () => {
    const { syncTemplates } = await import("@/lib/channels/meta/template-sync");
    const controle = new AbortController();
    let recebido: AbortSignal | null | undefined;
    const fetchOriginal = globalThis.fetch;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      recebido = init?.signal;
      throw new Error("parou aqui");
    }) as typeof fetch;
    try {
      await expect(
        syncTemplates({ organizationId: ORG, wabaId: "WABA", token: "t", graphVersion: "v22.0", signal: controle.signal }),
      ).rejects.toThrow("parou aqui");
    } finally {
      globalThis.fetch = fetchOriginal;
    }
    expect(recebido).toBe(controle.signal);
  });

  it("campanha (webhook_source) segue como hoje: nenhuma sincronização no caminho", async () => {
    const { supabase } = criarDubleDoHandler({ conversation: conversa(), templateRow: null });

    const erro = await erroDe(sendMessageHandler(supabase, ctxCampanha, { ...envio(), body: "Olá! Seja bem-vindo." }));

    expect(erro?.code).not.toBe("modelo_nao_encontrado");
    expect(sincronizar).not.toHaveBeenCalled();
  });

  it("modelo que está no espelho: nenhuma sincronização", async () => {
    const { supabase } = criarDubleDoHandler({ conversation: conversa(), templateRow: ESPELHO, projetarModelo: true });

    await sendMessageHandler(supabase, ctxTela, envio());

    expect(sincronizar).not.toHaveBeenCalled();
  });

  it("parceiro (zernio) segue como hoje: só o número oficial direto sincroniza", async () => {
    const { supabase } = criarDubleDoHandler({ conversation: conversa("zernio"), templateRow: null });

    const erro = await erroDe(sendMessageHandler(supabase, ctxTela, envio()));

    expect(erro?.code).not.toBe("modelo_nao_encontrado");
    expect(sincronizar).not.toHaveBeenCalled();
  });
});
