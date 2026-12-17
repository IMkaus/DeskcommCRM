import { createHmac } from "node:crypto";

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * F2.7 — a rota do webhook oficial com o campo `history`.
 *
 * O corpo pode trazer centenas de conversas: a rota não grava nenhuma. Ela põe
 * um `meta.history_thread` por conversa no `event_log` (org da sessão do
 * token, nunca do corpo) e responde 200; quem grava é o consumidor. Banco fora
 * ao enfileirar pede reentrega (503), senão a conversa se perde. O erro 2593109
 * (o dono recusou compartilhar) vira o aviso informativo.
 */

const SEGREDO = "segredo_do_app";
const ORG = "org-1";
const SESSAO = "11111111-1111-4111-8111-111111111111";
const OUTRA_SESSAO = "22222222-2222-4222-8222-222222222222";

const ESTADO = vi.hoisted(() => ({
  rpc: [] as Array<[string, Record<string, unknown>]>,
  erroNoRpc: null as null | { message: string },
  recusas: [] as unknown[][],
  sessaoDoOutroNumero: null as string | null,
  desfechoDaRecusa: "registrada" as string,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: vi.fn(async (nome: string, args: Record<string, unknown>) => {
      ESTADO.rpc.push([nome, args]);
      return { data: null, error: ESTADO.erroNoRpc };
    }),
    from: vi.fn(() => {
      throw new Error("a rota não lê tabela para o histórico");
    }),
  }),
}));
vi.mock("@/lib/channels/meta/app", () => ({
  appDaMeta: vi.fn(async () => ({ appSecret: SEGREDO, verifyToken: "v" })),
}));
vi.mock("@/lib/channels/meta/session", async (original) => ({
  ...(await original<typeof Session>()),
  metaSessionByWebhookToken: vi.fn(async () => ({
    id: SESSAO,
    organizationId: ORG,
    wabaId: "WABA",
    phoneNumberId: "PNID",
  })),
  metaSessaoDoStatus: vi.fn(async () => ESTADO.sessaoDoOutroNumero),
}));
vi.mock("@/lib/channels/meta/sincronizacao-do-app", async (original) => ({
  ...(await original<typeof Sinc>()),
  registrarRecusaDoHistorico: vi.fn(async (...args: unknown[]) => {
    ESTADO.recusas.push(args);
    return ESTADO.desfechoDaRecusa;
  }),
}));

import type * as Session from "@/lib/channels/meta/session";
import type * as Sinc from "@/lib/channels/meta/sincronizacao-do-app";
import { POST } from "@/app/api/v1/webhooks/meta/[token]/route";

function msg(i: number, from = "5511999990001") {
  return { from, id: `wamid.${i}`, timestamp: String(1_700_000_000 + i), type: "text", text: { body: `m${i}` } };
}

async function entregar(value: Record<string, unknown>, waba = "WABA") {
  const corpo = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: waba, changes: [{ field: "history", value }] }],
  });
  const assinatura = createHmac("sha256", SEGREDO).update(corpo, "utf8").digest("hex");
  const r = await POST(
    new NextRequest("http://localhost/api/v1/webhooks/meta/token-do-teste", {
      method: "POST",
      body: corpo,
      headers: { "x-hub-signature-256": `sha256=${assinatura}` },
    }),
    { params: Promise.resolve({ token: "token-do-teste" }) } as never,
  );
  return r.status;
}

const metadata = (pnid = "PNID") => ({
  display_phone_number: "551140000000",
  phone_number_id: pnid,
});

beforeEach(() => {
  ESTADO.rpc = [];
  ESTADO.erroNoRpc = null;
  ESTADO.recusas = [];
  ESTADO.sessaoDoOutroNumero = null;
  ESTADO.desfechoDaRecusa = "registrada";
});

describe("rota do webhook oficial — history", () => {
  it("enfileira uma conversa por evento, com a org da sessão do token", async () => {
    const status = await entregar({
      messaging_product: "whatsapp",
      metadata: metadata(),
      history: [
        {
          metadata: { phase: 0, chunk_order: 1, progress: 10 },
          threads: [
            { id: "5511999990001", messages: [msg(1), msg(2)] },
            { id: "5511999990002", messages: [msg(3, "5511999990002")] },
          ],
        },
      ],
    });
    expect(status).toBe(200);
    const fios = ESTADO.rpc.filter(([n, a]) => n === "emit_event" && a.p_event_type === "meta.history_thread");
    expect(fios).toHaveLength(2);
    for (const [, a] of fios) {
      expect(a.p_organization_id).toBe(ORG);
      expect(a.p_entity_kind).toBe("channel_session");
      expect(a.p_entity_id).toBe(SESSAO);
      expect((a.p_payload as Record<string, unknown>).channel_session_id).toBe(SESSAO);
    }
    const contatos = fios.map(([, a]) => (a.p_payload as Record<string, unknown>).contato);
    expect(contatos).toEqual(["5511999990001", "5511999990002"]);
    expect(((fios[0]![1].p_payload as Record<string, unknown>).mensagens as unknown[]).length).toBe(2);
  });

  it("conversa longa é fatiada: nenhum evento passa de 500 mensagens", async () => {
    const muitas = Array.from({ length: 1201 }, (_, i) => msg(i));
    expect(
      await entregar({
        messaging_product: "whatsapp",
        metadata: metadata(),
        history: [{ metadata: { phase: 1, chunk_order: 1, progress: 50 }, threads: [{ id: "5511999990001", messages: muitas }] }],
      }),
    ).toBe(200);
    const tamanhos = ESTADO.rpc.map(([, a]) => ((a.p_payload as Record<string, unknown>).mensagens as unknown[]).length);
    expect(tamanhos).toEqual([500, 500, 201]);
  });

  it("banco fora ao enfileirar pede reentrega (503)", async () => {
    ESTADO.erroNoRpc = { message: "timeout" };
    expect(
      await entregar({
        messaging_product: "whatsapp",
        metadata: metadata(),
        history: [{ metadata: { phase: 0, chunk_order: 1, progress: 10 }, threads: [{ id: "5511999990001", messages: [msg(1)] }] }],
      }),
    ).toBe(503);
  });

  it("outro número da mesma conta: só com sessão própria", async () => {
    const corpo = {
      messaging_product: "whatsapp",
      metadata: metadata("OUTRO_PNID"),
      history: [{ metadata: { phase: 0, chunk_order: 1, progress: 10 }, threads: [{ id: "5511999990001", messages: [msg(1)] }] }],
    };
    ESTADO.sessaoDoOutroNumero = null;
    expect(await entregar(corpo)).toBe(200);
    expect(ESTADO.rpc).toHaveLength(0);

    ESTADO.sessaoDoOutroNumero = OUTRA_SESSAO;
    expect(await entregar(corpo)).toBe(200);
    expect(ESTADO.rpc).toHaveLength(1);
    expect(ESTADO.rpc[0]![1].p_entity_id).toBe(OUTRA_SESSAO);
  });

  it("evento de outra conta não enfileira nada", async () => {
    expect(
      await entregar(
        {
          messaging_product: "whatsapp",
          metadata: metadata(),
          history: [{ metadata: { phase: 0, chunk_order: 1, progress: 10 }, threads: [{ id: "5511999990001", messages: [msg(1)] }] }],
        },
        "OUTRA_WABA",
      ),
    ).toBe(200);
    expect(ESTADO.rpc).toHaveLength(0);
  });

  it("2593109: o dono recusou compartilhar — registra a recusa, sem enfileirar", async () => {
    expect(
      await entregar({
        messaging_product: "whatsapp",
        metadata: metadata(),
        history: [
          {
            errors: [{ code: 2593109, title: "History sync is turned off by the business", message: "x" }],
          },
        ],
      }),
    ).toBe(200);
    expect(ESTADO.rpc).toHaveLength(0);
    expect(ESTADO.recusas).toHaveLength(1);
    expect(ESTADO.recusas[0]![1]).toEqual({ organizationId: ORG, channelSessionId: SESSAO });
  });

  it("2593109 com o banco fora pede reentrega (503), senão o aviso some", async () => {
    ESTADO.desfechoDaRecusa = "falhou";
    expect(
      await entregar({
        messaging_product: "whatsapp",
        metadata: metadata(),
        history: [{ errors: [{ code: 2593109, title: "off", message: "x" }] }],
      }),
    ).toBe(503);
  });
});
