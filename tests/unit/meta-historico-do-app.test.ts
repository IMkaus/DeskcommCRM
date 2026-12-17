import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * F2.7 — O HISTÓRICO DO APP WHATSAPP BUSINESS (webhook `history`).
 *
 * Até 180 dias de conversas chegam em pedaços (`value.history[].threads[]`). O
 * webhook só enfileira (`event_log`), e o trabalho pesado acontece fora da
 * resposta. Cada conversa entra como histórico importado: com a marca
 * `metadata.historico_importado = "true"` (que o banco já respeita: sem evento,
 * demanda, rodízio, notificação), `sent_at` original, sem abrir a janela de
 * 24 h, sem duplicar o que o webhook ao vivo já gravou, e nunca de volta para
 * quem pediu para ser apagado.
 */

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/escalacao/numero-interno-de-aviso", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  ehNumeroInternoDeAviso: vi.fn(async () => false),
}));

import { ehNumeroInternoDeAviso } from "@/lib/escalacao/numero-interno-de-aviso";
import { importarConversaDoHistorico, MIDIA_ANTERIOR_INDISPONIVEL } from "@/lib/channels/meta/historico-do-app";
import { parseMetaWebhook, type MetaWebhookEnvelope } from "@/lib/channels/meta/webhook";

const ORG = "org-1";
const SESSAO = "sess-1";
const NEGOCIO = "5511900000000";

// ---------------------------------------------------------------------------

describe("parseMetaWebhook — history", () => {
  const envelope = (value: Record<string, unknown>): MetaWebhookEnvelope => ({
    object: "whatsapp_business_account",
    entry: [{ id: "WABA", changes: [{ field: "history", value }] }],
  });
  const metadata = { display_phone_number: NEGOCIO, phone_number_id: "PNID" };

  it("cada pedaço vira um evento com as conversas e as mensagens legíveis", () => {
    const eventos = parseMetaWebhook(
      envelope({
        messaging_product: "whatsapp",
        metadata,
        history: [
          {
            metadata: { phase: 0, chunk_order: 1, progress: 55 },
            threads: [
              {
                id: "5511988887777",
                messages: [
                  { from: "5511988887777", id: "wamid.A", timestamp: "1734000000", type: "text", text: { body: "oi" }, history_context: { status: "READ" } },
                  { from: NEGOCIO, id: "wamid.B", timestamp: "1734000060", type: "image", image: { caption: "a foto" } },
                  { from: NEGOCIO, id: "wamid.C", timestamp: "1734000120", type: "media_placeholder" },
                  { id: "", timestamp: "1734000180", type: "text", text: { body: "sem id" } },
                  { id: "wamid.D", timestamp: "ontem", type: "text", text: { body: "sem hora" } },
                ],
              },
              { context: { wa_id: "5511977776666" }, messages: [] },
            ],
          },
        ],
      }),
    );
    expect(eventos).toEqual([
      {
        kind: "history_chunk",
        wabaId: "WABA",
        phoneNumberId: "PNID",
        displayPhone: NEGOCIO,
        threads: [
          {
            contato: "5511988887777",
            mensagens: [
              { id: "wamid.A", from: "5511988887777", timestamp: 1734000000, type: "text", body: "oi" },
              { id: "wamid.B", from: NEGOCIO, timestamp: 1734000060, type: "image", body: "a foto" },
              { id: "wamid.C", from: NEGOCIO, timestamp: 1734000120, type: "media_placeholder", body: null },
            ],
          },
          { contato: "5511977776666", mensagens: [] },
        ],
      },
    ]);
  });

  it("erro 2593109 vira recusa do histórico", () => {
    const eventos = parseMetaWebhook(
      envelope({
        metadata,
        history: [
          {
            errors: [
              {
                code: 2593109,
                title: "History sync is turned off by the business from the WhatsApp Business App",
                error_data: { details: "History sharing is turned off by the business" },
              },
            ],
          },
        ],
      }),
    );
    expect(eventos).toEqual([{ kind: "history_declined", wabaId: "WABA", phoneNumberId: "PNID" }]);
  });

  it("a mídia que chega depois (value.messages) é ignorada: mídia antiga não é trazida", () => {
    expect(
      parseMetaWebhook(envelope({ metadata, messages: [{ id: "wamid.M", type: "image", image: { id: "MID" } }] })),
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------

interface Gravacao {
  rpc: { nome: string; args: Record<string, unknown> }[];
  inseridas: Record<string, unknown>[];
  consultas: unknown[][];
}

function bancoFalso(opcoes: {
  existentes?: string[];
  apagado?: boolean;
  falharApagado?: boolean;
  colisaoNoLote?: string[];
} = {}) {
  const g: Gravacao = { rpc: [], inseridas: [], consultas: [] };
  const existentes = new Set(opcoes.existentes ?? []);
  const banco = {
    rpc: async (nome: string, args: Record<string, unknown>) => {
      g.rpc.push({ nome, args });
      if (nome === "fn_titular_apagado_a_pedido") {
        if (opcoes.falharApagado) return { data: null, error: { message: "banco fora" } };
        return { data: opcoes.apagado === true, error: null };
      }
      if (nome === "fn_upsert_wa_contact") return { data: "contato-1", error: null };
      if (nome === "fn_upsert_wa_conversation_importada") return { data: "conversa-1", error: null };
      return { data: null, error: { message: `rpc inesperada ${nome}` } };
    },
    from: (tabela: string) => {
      const filtros: [string, unknown][] = [];
      let inserindo: Record<string, unknown>[] | null = null;
      const q: Record<string, unknown> = {};
      Object.assign(q, {
        select: () => q,
        eq: (c: string, v: unknown) => {
          filtros.push([c, v]);
          return q;
        },
        in: (_c: string, lista: unknown[]) => {
          g.consultas.push(lista);
          filtros.push(["in", lista]);
          return q;
        },
        insert: (linhas: Record<string, unknown> | Record<string, unknown>[]) => {
          inserindo = Array.isArray(linhas) ? linhas : [linhas];
          return q;
        },
        then: (ok: (r: unknown) => unknown) => {
          if (tabela !== "messages") return ok({ data: null, error: { message: `tabela ${tabela}` } });
          if (inserindo) {
            const colide = inserindo.some(
              (l) => existentes.has(String(l.external_id)) || (opcoes.colisaoNoLote ?? []).includes(String(l.external_id)),
            );
            if (colide) {
              if (inserindo.length > 1) return ok({ data: null, error: { code: "23505", message: "dup" } });
              const id = String(inserindo[0]!.external_id);
              if (existentes.has(id) || (opcoes.colisaoNoLote ?? []).includes(id)) {
                return ok({ data: null, error: { code: "23505", message: "dup" } });
              }
            }
            g.inseridas.push(...inserindo);
            return ok({ data: null, error: null });
          }
          const lista = (filtros.find(([c]) => c === "in")?.[1] ?? []) as string[];
          return ok({ data: lista.filter((id) => existentes.has(id)).map((external_id) => ({ external_id })), error: null });
        },
      });
      return q;
    },
  };
  return { banco, g };
}

const conversa = (mensagens: Array<Record<string, unknown>>, contato: string | null = "5511988887777") => ({
  organizationId: ORG,
  channelSessionId: SESSAO,
  displayPhone: NEGOCIO,
  contato,
  mensagens: mensagens as never,
});

const texto = (id: string, from: string | null, ts: number, body = "oi") => ({ id, from, timestamp: ts, type: "text", body });

beforeEach(() => {
  vi.mocked(ehNumeroInternoDeAviso).mockResolvedValue(false);
});

describe("importarConversaDoHistorico", () => {
  it("grava como histórico importado: marca, sentido, hora original, sem carimbar a conversa", async () => {
    const { banco, g } = bancoFalso();
    const r = await importarConversaDoHistorico(
      banco as never,
      conversa([texto("wamid.A", "5511988887777", 1734000000), texto("wamid.B", NEGOCIO, 1734000060, "olá")]),
    );
    expect(r).toEqual({ status: "importada", gravadas: 2, existentes: 0 });

    expect(g.rpc.map((x) => x.nome)).toEqual([
      "fn_titular_apagado_a_pedido",
      "fn_upsert_wa_contact",
      "fn_upsert_wa_conversation_importada",
    ]);
    expect(g.rpc[1]!.args).toMatchObject({ p_org: ORG, p_kind: "phone", p_phone: "+5511988887777" });
    // A conversa nasce com a hora da última mensagem; nada de fn_mark_conversation_message.
    expect(g.rpc[2]!.args).toMatchObject({
      p_org: ORG,
      p_contact: "contato-1",
      p_session: SESSAO,
      p_last_message_at: new Date(1734000060 * 1000).toISOString(),
    });
    expect(g.inseridas).toEqual([
      expect.objectContaining({
        organization_id: ORG,
        conversation_id: "conversa-1",
        channel_session_id: SESSAO,
        contact_id: "contato-1",
        external_id: "wamid.A",
        direction: "inbound",
        status: "delivered",
        type: "text",
        body: "oi",
        sent_at: new Date(1734000000 * 1000).toISOString(),
        metadata: expect.objectContaining({ historico_importado: "true" }),
      }),
      expect.objectContaining({ external_id: "wamid.B", direction: "outbound", status: "sent", body: "olá" }),
    ]);
  });

  it("mídia antiga vira texto de mídia indisponível, com a legenda quando houver", async () => {
    const { banco, g } = bancoFalso();
    await importarConversaDoHistorico(
      banco as never,
      conversa([
        { id: "wamid.M", from: NEGOCIO, timestamp: 1734000000, type: "image", body: "a foto" },
        { id: "wamid.P", from: NEGOCIO, timestamp: 1734000001, type: "media_placeholder", body: null },
      ]),
    );
    expect(g.inseridas[0]).toMatchObject({
      type: "text",
      body: `${MIDIA_ANTERIOR_INDISPONIVEL}\na foto`,
      metadata: { historico_importado: "true", media_status: "indisponivel", raw_type: "image" },
    });
    expect(g.inseridas[0]).not.toHaveProperty("media_url");
    expect(g.inseridas[1]).toMatchObject({ body: MIDIA_ANTERIOR_INDISPONIVEL });
  });

  it("não duplica o que já existe, nem o que se repete no próprio pedaço", async () => {
    const { banco, g } = bancoFalso({ existentes: ["wamid.A"] });
    const r = await importarConversaDoHistorico(
      banco as never,
      conversa([texto("wamid.A", "5511988887777", 1), texto("wamid.B", "5511988887777", 2), texto("wamid.B", "5511988887777", 2)]),
    );
    expect(r).toEqual({ status: "importada", gravadas: 1, existentes: 2 });
    expect(g.inseridas.map((l) => l.external_id)).toEqual(["wamid.B"]);
  });

  it("corrida com o webhook ao vivo (23505 no lote): cada linha vai sozinha", async () => {
    const { banco, g } = bancoFalso({ colisaoNoLote: ["wamid.B"] });
    const r = await importarConversaDoHistorico(
      banco as never,
      conversa([texto("wamid.A", "5511988887777", 1), texto("wamid.B", "5511988887777", 2)]),
    );
    expect(r).toEqual({ status: "importada", gravadas: 1, existentes: 1 });
    expect(g.inseridas.map((l) => l.external_id)).toEqual(["wamid.A"]);
  });

  it("quem pediu para ser apagado não volta pelo histórico", async () => {
    const { banco, g } = bancoFalso({ apagado: true });
    const r = await importarConversaDoHistorico(banco as never, conversa([texto("wamid.A", "5511988887777", 1)]));
    expect(r).toMatchObject({ status: "ignorada", motivo: "titular_apagado" });
    expect(g.rpc.map((x) => x.nome)).toEqual(["fn_titular_apagado_a_pedido"]);
    expect(g.inseridas).toHaveLength(0);
  });

  it("na dúvida sobre o apagamento, falha (e o evento tenta de novo) em vez de importar", async () => {
    const { banco, g } = bancoFalso({ falharApagado: true });
    await expect(
      importarConversaDoHistorico(banco as never, conversa([texto("wamid.A", "5511988887777", 1)])),
    ).rejects.toThrow(/fn_titular_apagado_a_pedido/);
    expect(g.inseridas).toHaveLength(0);
  });

  it("o número interno de avisos não vira conversa", async () => {
    vi.mocked(ehNumeroInternoDeAviso).mockResolvedValueOnce(true);
    const { banco, g } = bancoFalso();
    const r = await importarConversaDoHistorico(banco as never, conversa([texto("wamid.A", "5511988887777", 1)]));
    expect(r).toMatchObject({ status: "ignorada", motivo: "numero_interno_de_aviso" });
    expect(g.inseridas).toHaveLength(0);
  });

  it("sem telefone do contato (só identificador da Meta), não chuta", async () => {
    const { banco, g } = bancoFalso();
    const r = await importarConversaDoHistorico(banco as never, conversa([texto("wamid.A", null, 1)], null));
    expect(r).toMatchObject({ status: "ignorada", motivo: "sem_telefone" });
    expect(g.rpc).toHaveLength(0);
  });

  it("grupo é ignorado", async () => {
    const { banco } = bancoFalso();
    const r = await importarConversaDoHistorico(
      banco as never,
      conversa([texto("wamid.A", "5511988887777", 1)], "120363000000000000@g.us"),
    );
    expect(r).toMatchObject({ status: "ignorada", motivo: "grupo" });
  });

  it("conversa sem mensagens não cria contato nem conversa", async () => {
    const { banco, g } = bancoFalso();
    expect(await importarConversaDoHistorico(banco as never, conversa([]))).toMatchObject({ status: "ignorada", motivo: "vazia" });
    expect(g.rpc).toHaveLength(0);
  });
});
