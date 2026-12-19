/**
 * QUEM RECUSOU NÃO É COBRADO PELO SILÊNCIO.
 *
 * O agente registra a recusa encerrando o negócio como perdido
 * (`crm_close_demand`). A resposta da pessoa já cancela a cadência em curso
 * (`cancel_on_reply`), mas o sweep matriculava o contato de novo no próximo
 * silêncio: ele só olhava conversa, bloqueio, portão e segmento, nunca o
 * negócio. Quem disse "não tenho interesse" recebia a cadência inteira outra
 * vez, uma hora depois.
 *
 * Regra: contato com negócio perdido e NENHUM aberto fica fora. Negócio aberto
 * ao lado (reabriu, ou outro funil) devolve o contato ao sweep, e contato sem
 * negócio segue como sempre foi (controle).
 */
import { describe, expect, it } from "vitest";

import { createSupabaseSilenceSweepDb } from "./silence-sweep";

type Chamada = { tabela: string; metodo: string; args: unknown[] };

/** Dublê do PostgREST que responde por tabela e registra a cadeia. */
function supabase(porTabela: Record<string, { data: unknown[] | null; error: { message: string } | null }>) {
  const chamadas: Chamada[] = [];
  const client = {
    from(tabela: string) {
      const chain: Record<string, unknown> = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === "then") {
              // A 1.129 lê a organização à parte (#4311) e só varre org operante.
              const r =
                porTabela[tabela] ??
                (tabela === "organizations"
                  ? { data: { status: "active", settings: {} }, error: null }
                  : { data: [], error: null });
              return (resolve: (v: unknown) => unknown) => resolve(r);
            }
            return (...args: unknown[]) => {
              chamadas.push({ tabela, metodo: String(prop), args });
              return chain;
            };
          },
        },
      );
      return chain;
    },
  } as never;
  return { client, chamadas };
}

function conversa(contactId: string) {
  const conversationId = `conversation-${contactId}`;
  return {
    id: conversationId,
    service_revision: 1,
    current_demanda_id: null,
    demandas: null,
    status: "open",
    contact_id: contactId,
    last_inbound_at: "2026-12-01T10:00:00.000Z",
    messages: [{
      organization_id: "org",
      contact_id: contactId,
      conversation_id: conversationId,
      service_revision: 1,
      demanda_id: null,
      demanda_revision: null,
      sent_at: "2026-12-01T10:00:00.000Z",
    }],
    contacts: { tags: [], is_blocked: false, ai_authorized_at: null, phone_number: "+5511999990000" },
    sessao: { metadata: { ai_gate: "all" } },
  };
}

const CORTE = "2026-12-01T12:00:00.000Z";

describe("sweep de silêncio × negócio perdido", () => {
  const conversas = ["recusou", "reabriu", "sem-negocio", "em-andamento"].map(conversa);
  const leads = [
    { contact_id: "recusou", status: "lost" },
    { contact_id: "reabriu", status: "lost" },
    { contact_id: "reabriu", status: "open" },
    { contact_id: "em-andamento", status: "open" },
  ];

  it("tira quem só tem negócio perdido e mantém os demais", async () => {
    const { client } = supabase({
      conversations: { data: conversas, error: null },
      crm_leads: { data: leads, error: null },
    });
    const ids = await createSupabaseSilenceSweepDb(client).loadSilentContactIds("org", CORTE, []);
    expect(ids.sort()).toEqual(["em-andamento", "reabriu", "sem-negocio"]);
  });

  it("CONTROLE: sem negócio perdido, todos os silenciosos continuam candidatos", async () => {
    const { client } = supabase({
      conversations: { data: conversas, error: null },
      crm_leads: { data: [], error: null },
    });
    const ids = await createSupabaseSilenceSweepDb(client).loadSilentContactIds("org", CORTE, []);
    expect(ids.sort()).toEqual(["em-andamento", "reabriu", "recusou", "sem-negocio"]);
  });

  it("filtra os negócios pela organização (o client é service role)", async () => {
    const { client, chamadas } = supabase({
      conversations: { data: conversas, error: null },
      crm_leads: { data: leads, error: null },
    });
    await createSupabaseSilenceSweepDb(client).loadSilentContactIds("org", CORTE, []);
    const doLead = chamadas.filter((c) => c.tabela === "crm_leads");
    expect(doLead.some((c) => c.metodo === "eq" && c.args[0] === "organization_id" && c.args[1] === "org")).toBe(true);
  });

  it("falha na leitura dos negócios derruba a rodada em vez de cobrar quem recusou", async () => {
    const { client } = supabase({
      conversations: { data: conversas, error: null },
      crm_leads: { data: null, error: { message: "boom" } },
    });
    await expect(
      createSupabaseSilenceSweepDb(client).loadSilentContactIds("org", CORTE, []),
    ).rejects.toThrow("boom");
  });

  it("não consulta negócios quando não há candidato", async () => {
    const { client, chamadas } = supabase({
      conversations: { data: [], error: null },
      crm_leads: { data: null, error: { message: "não devia ser chamado" } },
    });
    await expect(
      createSupabaseSilenceSweepDb(client).loadSilentContactIds("org", CORTE, []),
    ).resolves.toEqual([]);
    expect(chamadas.some((c) => c.tabela === "crm_leads")).toBe(false);
  });
});

describe("sweep de silêncio × fluxo que já rodou", () => {
  it.each([
    [[{ id: "e1" }], true],
    [[], false],
  ])("pergunta ao banco por matrícula desde a última mensagem do contato (%o → %s)", async (linhas, esperado) => {
    const { client, chamadas } = supabase({
      conversations: { data: [conversa("calado")], error: null },
      followup_enrollments: { data: linhas, error: null },
    });
    const db = createSupabaseSilenceSweepDb(client);
    await db.loadSilentContactIds("org", CORTE, []);
    expect(await db.jaRodouNesteSilencio!("org", "fluxo", "calado")).toBe(esperado);
    expect(chamadas).toContainEqual({
      tabela: "followup_enrollments",
      metodo: "gte",
      args: ["started_at", "2026-12-01T10:00:00.000Z"],
    });
  });
});
