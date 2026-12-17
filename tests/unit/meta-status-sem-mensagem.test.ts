import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * STATUS DA META SEM MENSAGEM NO BANCO (F3.3, H2/M4).
 *
 * O `sent`/`delivered`/`read` da Meta pode chegar para um `wamid` que o banco
 * não conhece: a linha ainda não recebeu o `external_id`, foi apagada, ou o
 * número foi trocado de sessão. A rota responde 200 de qualquer jeito (pedir
 * reentrega não traria a linha de volta), e o UPDATE sem linha alvo é um
 * no-op — sem este aviso o carimbo some sem rastro nenhum.
 *
 * O ramo `failed` NÃO avisa: ali "nenhuma linha" também é reentrega de uma
 * falha já gravada (`.neq("status","failed")`), e o aviso seria ruído.
 */

const SESSAO = {
  id: "sess-1",
  organizationId: "org-1",
  wabaId: "waba-1",
  phoneNumberId: "phone-1",
};
const APP_SECRET = "app-secret-de-teste";

const estado = vi.hoisted(() => ({
  carimbos: null as null | { delivered_at: string | null; read_at: string | null },
  avisos: [] as Array<{ msg: string; ctx: Record<string, unknown> }>,
}));

vi.mock("@/lib/channels/meta/session", () => ({
  metaSessionByWebhookToken: async () => SESSAO,
}));

vi.mock("@/lib/logger", () => ({
  logger: {
    info: () => {},
    error: () => {},
    debug: () => {},
    warn: (msg: string, ctx: Record<string, unknown>) => estado.avisos.push({ msg, ctx }),
  },
}));

vi.mock("@/lib/supabase/admin", () => {
  // Cadeia que aceita qualquer número de `.eq`/`.neq` e termina em
  // `maybeSingle()` (leitura dos carimbos / ramo failed) ou em `await` (update).
  const cadeia = (fim: () => unknown): Record<string, unknown> => {
    const c: Record<string, unknown> = {
      eq: () => c,
      neq: () => c,
      select: () => c,
      maybeSingle: async () => fim(),
      then: (ok: (v: unknown) => void) => ok({ error: null }),
    };
    return c;
  };
  return {
    createAdminClient: () => ({
      from: () => ({
        select: () => cadeia(() => ({ data: estado.carimbos, error: null })),
        update: () => cadeia(() => ({ data: null, error: null })),
      }),
    }),
  };
});

import { POST } from "@/app/api/v1/webhooks/meta/[token]/route";

function envelopeDeStatus(status: string) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: SESSAO.wabaId,
        changes: [
          {
            field: "messages",
            value: {
              metadata: { phone_number_id: SESSAO.phoneNumberId },
              statuses: [
                { id: "wamid.SEM_LINHA", status, timestamp: "1760000000", recipient_id: "5511999999999" },
              ],
            },
          },
        ],
      },
    ],
  };
}

function pedido(corpo: unknown) {
  const cru = JSON.stringify(corpo);
  return {
    text: async () => cru,
    headers: new Headers({
      "x-hub-signature-256": `sha256=${createHmac("sha256", APP_SECRET).update(cru, "utf8").digest("hex")}`,
    }),
  } as never;
}

const ctx = { params: Promise.resolve({ token: "token-de-teste" }) } as never;

const semMensagem = () => estado.avisos.filter((a) => a.ctx?.evento === "meta.status.sem_mensagem");

describe("status da Meta para um wamid que o banco não conhece", () => {
  beforeEach(() => {
    vi.stubEnv("META_APP_SECRET", APP_SECRET);
    estado.avisos.length = 0;
  });

  it("delivered sem linha: responde 200 e avisa meta.status.sem_mensagem, sem telefone", async () => {
    estado.carimbos = null;
    const res = await POST(pedido(envelopeDeStatus("delivered")), ctx);

    expect(res.status).toBe(200);
    expect(semMensagem()).toHaveLength(1);
    expect(semMensagem()[0]!.ctx).toMatchObject({
      organization_id: SESSAO.organizationId,
      status: "delivered",
      external_id: "wamid.SEM_LINHA",
    });
    expect(JSON.stringify(semMensagem()[0]!.ctx)).not.toContain("5511999999999");
  });

  it("delivered COM linha: nenhum aviso", async () => {
    estado.carimbos = { delivered_at: null, read_at: null };
    const res = await POST(pedido(envelopeDeStatus("delivered")), ctx);

    expect(res.status).toBe(200);
    expect(semMensagem()).toEqual([]);
  });

  it("failed sem linha: nenhum aviso (é a reentrega de falha já gravada)", async () => {
    estado.carimbos = null;
    const res = await POST(pedido(envelopeDeStatus("failed")), ctx);

    expect(res.status).toBe(200);
    expect(semMensagem()).toEqual([]);
  });
});
