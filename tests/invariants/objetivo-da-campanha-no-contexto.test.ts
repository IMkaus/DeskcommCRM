/**
 * F4.2 — O AGENTE SABE QUE A CONVERSA COMEÇOU PELA CAMPANHA, E PARA QUÊ.
 *
 * Quando o atendimento corrente contém a mensagem de uma campanha (as duas rotas
 * de envio carimbam `metadata.source='campaign'` e `campaign_id`), o contexto do
 * agente ganha uma frase: `Esta conversa começou pela campanha "<nome>".
 * Objetivo: <objetivo>.` O objetivo é texto da empresa: entra como dado, com as
 * quebras de linha normalizadas. Sem objetivo, só a primeira frase. No
 * atendimento seguinte, nada.
 *
 * E a coluna (migration 9806): `campaigns.objetivo_para_agente`, até 500 letras.
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { projetarContexto } from "@/lib/agent-engine/agent/projecao";
import { getLeadContext, type LeadContext } from "@/lib/agent-engine/edge/crm/get-lead-context";

import { GOV_ORG, GOV_SESSION, seedGov } from "./gov-helpers";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 5,
});

type Conversa = { contato: string; conversa: string };

async function novoContatoEConversa(): Promise<Conversa> {
  const contato = randomUUID();
  const conversa = randomUUID();
  await pool.query("insert into contacts(id,organization_id,display_name) values($1,$2,'Objetivo')", [
    contato,
    GOV_ORG,
  ]);
  await pool.query(
    `insert into conversations(id,organization_id,contact_id,channel_session_id,status) values($1,$2,$3,$4,'open')`,
    [conversa, GOV_ORG, contato, GOV_SESSION],
  );
  return { contato, conversa };
}

async function campanha(nome: string, objetivo: string | null): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into campaigns (id, organization_id, name, channel_session_id, base_legal, status, objetivo_para_agente)
     values ($1, $2, $3, $4, 'consent', 'running', $5)`,
    [id, GOV_ORG, nome, GOV_SESSION, objetivo],
  );
  return id;
}

async function mensagem(
  c: Conversa,
  m: { direcao: "inbound" | "outbound"; corpo: string; campanhaId?: string; status?: string },
): Promise<void> {
  const metadata = m.campanhaId ? { source: "campaign", campaign_id: m.campanhaId } : {};
  await pool.query(
    `insert into messages(id,organization_id,conversation_id,channel_session_id,contact_id,type,direction,status,sent_via,body,metadata)
     values($1,$2,$3,$4,$5,'text',$6,$7,$8,$9,$10)`,
    [
      randomUUID(),
      GOV_ORG,
      c.conversa,
      GOV_SESSION,
      c.contato,
      m.direcao,
      m.status ?? (m.direcao === "inbound" ? "received" : "sent"),
      m.campanhaId ? "user" : "ai",
      m.corpo,
      JSON.stringify(metadata),
    ],
  );
  await pool.query("select fn_mark_conversation_message($1,$2,$3,now())", [c.conversa, m.direcao, m.corpo]);
}

async function fecharAtendimento(conversa: string): Promise<void> {
  const { rows } = await pool.query("select service_revision from conversations where id=$1", [conversa]);
  await pool.query("select * from fn_service_status($1,$2,'closed',$3)", [
    GOV_ORG,
    conversa,
    rows[0].service_revision,
  ]);
}

async function novoAtendimento(c: Conversa): Promise<void> {
  await pool.query("select fn_service_begin($1,$2,$3)", [GOV_ORG, c.contato, GOV_SESSION]);
}

async function contexto(c: Conversa): Promise<LeadContext> {
  const r = await getLeadContext(
    pool,
    {} as never,
    { tenantId: GOV_ORG, leadId: c.contato, conversationId: c.conversa, fuso: "America/Sao_Paulo" },
    { historyLimit: 20, maxTokens: 4000 },
  );
  if (!r.ok) throw new Error("contexto não montou");
  return r.context;
}

/** A campanha abre o atendimento, manda a abertura, o cliente responde. */
async function conversaDaCampanha(campanhaId: string): Promise<Conversa> {
  const c = await novoContatoEConversa();
  await novoAtendimento(c);
  await mensagem(c, { direcao: "outbound", corpo: "ABERTURA", campanhaId });
  await mensagem(c, { direcao: "inbound", corpo: "Quero saber mais" });
  return c;
}

beforeAll(() => {
  seedGov();
});
afterAll(async () => {
  await pool.end();
});

describe("F4.2: coluna objetivo_para_agente (9806)", () => {
  it("aceita 500 letras e recusa 501", async () => {
    await expect(campanha("Quinhentas", "a".repeat(500))).resolves.toBeTruthy();
    await expect(campanha("Quinhentas e uma", "a".repeat(501))).rejects.toMatchObject({ code: "23514" });
  });
});

describe("F4.2: objetivo da campanha no contexto do agente", () => {
  it("atendimento aberto pela campanha: nome e objetivo, quebras de linha normalizadas", async () => {
    const id = await campanha("Avaliação de dezembro", "Agendar uma\n  avaliação\r\ngratuita");
    const ctx = await contexto(await conversaDaCampanha(id));

    const frase =
      'Esta conversa começou pela campanha "Avaliação de dezembro". Objetivo: Agendar uma avaliação gratuita.';
    expect(ctx.campaign_origin).toBe(frase);
    expect(projetarContexto(ctx).origem_da_campanha).toBe(frase);
  });

  it("objetivo que já termina em ponto não ganha outro", async () => {
    const id = await campanha("Retorno", "Marcar o retorno.");
    const ctx = await contexto(await conversaDaCampanha(id));
    expect(ctx.campaign_origin).toBe('Esta conversa começou pela campanha "Retorno". Objetivo: Marcar o retorno.');
  });

  it("sem objetivo (nulo ou só espaço): só a primeira frase", async () => {
    const nula = await contexto(await conversaDaCampanha(await campanha("Sem objetivo", null)));
    expect(nula.campaign_origin).toBe('Esta conversa começou pela campanha "Sem objetivo".');
    const branca = await contexto(await conversaDaCampanha(await campanha("Em branco", "  \n ")));
    expect(branca.campaign_origin).toBe('Esta conversa começou pela campanha "Em branco".');
  });

  it("atendimento seguinte: a frase some", async () => {
    const c = await conversaDaCampanha(await campanha("Antiga", "Vender o plano anual"));
    await fecharAtendimento(c.conversa);
    await novoAtendimento(c);
    await mensagem(c, { direcao: "inbound", corpo: "Oi de novo" });

    const ctx = await contexto(c);
    expect(ctx.campaign_origin).toBeUndefined();
    expect(projetarContexto(ctx)).not.toHaveProperty("origem_da_campanha");
  });

  it("a mensagem da campanha que FALHOU não abriu a conversa: a pessoa nunca a recebeu", async () => {
    const id = await campanha("Não entregue", "Vender o plano anual");
    const c = await novoContatoEConversa();
    await novoAtendimento(c);
    await mensagem(c, { direcao: "outbound", corpo: "ABERTURA", campanhaId: id, status: "failed" });
    await mensagem(c, { direcao: "inbound", corpo: "Oi, tudo bem?" });

    expect(await contexto(c)).not.toHaveProperty("campaign_origin");
  });

  it("conversa sem campanha: nenhum campo novo no contexto", async () => {
    const c = await novoContatoEConversa();
    await novoAtendimento(c);
    await mensagem(c, { direcao: "inbound", corpo: "Olá" });

    const ctx = await contexto(c);
    expect(ctx).not.toHaveProperty("campaign_origin");
    expect(projetarContexto(ctx)).not.toHaveProperty("origem_da_campanha");
  });
});
