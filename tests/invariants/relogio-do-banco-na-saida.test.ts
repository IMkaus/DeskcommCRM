/**
 * F4.1 — A MENSAGEM DE SAÍDA NASCE COM O RELÓGIO DO BANCO.
 *
 * O histórico do agente (`getLeadContext`) pega as mensagens de saída com
 * `sent_at >= service_started_at`, e `service_started_at` é o `now()` do banco
 * (`fn_service_begin`). Enquanto `_handler.ts` e o `ai-response-worker` gravavam
 * `sent_at` com o relógio do APP, um app alguns segundos atrasado gravava a
 * abertura da campanha ANTES do começo do atendimento que ela mesma abriu: o
 * cliente respondia à oferta, e o agente não via a oferta.
 *
 * O que este arquivo prova, num Postgres com o baseline:
 *   1. o defeito: a abertura gravada com o relógio de um app 2 s atrasado fica
 *      FORA do contexto — é por isso que o código não pode mandar `sent_at`;
 *   2. a correção: a mesma abertura gravada sem `sent_at` (o `DEFAULT now()`
 *      assume) entra, antes da resposta;
 *   3. o isolamento continua: a mensagem do atendimento anterior segue fora.
 *
 * Que o código de fato não manda `sent_at` é provado nos testes de unidade que
 * capturam o insert (`tests/unit/relogio-do-banco-na-saida.test.ts`).
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getLeadContext } from "@/lib/agent-engine/edge/crm/get-lead-context";

import { GOV_ORG, GOV_SESSION, seedGov } from "./gov-helpers";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 5,
});

type Conversa = { contato: string; conversa: string };

async function novoContatoEConversa(): Promise<Conversa> {
  const contato = randomUUID();
  const conversa = randomUUID();
  await pool.query("insert into contacts(id,organization_id,display_name) values($1,$2,'Relógio')", [
    contato,
    GOV_ORG,
  ]);
  await pool.query(
    `insert into conversations(id,organization_id,contact_id,channel_session_id,status) values($1,$2,$3,$4,'open')`,
    [conversa, GOV_ORG, contato, GOV_SESSION],
  );
  return { contato, conversa };
}

/** `sentAt` = SQL do instante; `null` = não manda a coluna (o banco escolhe). */
async function mensagem(
  c: Conversa,
  m: { direcao: "inbound" | "outbound"; corpo: string; sentAt: string | null },
): Promise<void> {
  const colunas = "id,organization_id,conversation_id,channel_session_id,contact_id,type,direction,status,sent_via,body";
  const valores = "$1,$2,$3,$4,$5,'text',$6,$7,'ai',$8";
  await pool.query(
    m.sentAt === null
      ? `insert into messages(${colunas}) values(${valores})`
      : `insert into messages(${colunas},sent_at) values(${valores},${m.sentAt})`,
    [
      randomUUID(),
      GOV_ORG,
      c.conversa,
      GOV_SESSION,
      c.contato,
      m.direcao,
      m.direcao === "inbound" ? "received" : "sent",
      m.corpo,
    ],
  );
  await pool.query(`select fn_mark_conversation_message($1,$2,$3,${m.sentAt ?? "now()"})`, [
    c.conversa,
    m.direcao,
    m.corpo,
  ]);
}

async function fecharAtendimento(conversa: string): Promise<void> {
  const { rows } = await pool.query("select service_revision from conversations where id=$1", [conversa]);
  await pool.query("select * from fn_service_status($1,$2,'closed',$3)", [
    GOV_ORG,
    conversa,
    rows[0].service_revision,
  ]);
}

/** A campanha abre um atendimento novo antes de mandar (`beginServiceAtOrigin`). */
async function campanhaAbreAtendimento(c: Conversa): Promise<void> {
  await pool.query("select fn_service_begin($1,$2,$3)", [GOV_ORG, c.contato, GOV_SESSION]);
}

async function contexto(c: Conversa): Promise<string[]> {
  const r = await getLeadContext(
    pool,
    {} as never,
    { tenantId: GOV_ORG, leadId: c.contato, conversationId: c.conversa, fuso: "America/Sao_Paulo" },
    { historyLimit: 20, maxTokens: 4000 },
  );
  if (!r.ok) throw new Error("contexto não montou");
  return r.context.messages.map((m) => m.body);
}

/** Atendimento anterior fechado, campanha abre o novo. */
async function cenario(): Promise<Conversa> {
  const c = await novoContatoEConversa();
  await mensagem(c, { direcao: "inbound", corpo: "OI_DO_ATENDIMENTO_ANTERIOR", sentAt: "now() - interval '1 day'" });
  await mensagem(c, { direcao: "outbound", corpo: "RESPOSTA_DO_ATENDIMENTO_ANTERIOR", sentAt: "now() - interval '1 day'" });
  await fecharAtendimento(c.conversa);
  await campanhaAbreAtendimento(c);
  return c;
}

beforeAll(() => {
  seedGov();
});
afterAll(async () => {
  await pool.end();
});

describe("F4.1: relógio do banco nas mensagens de saída", () => {
  it("o defeito: abertura com o relógio de um app 2 s atrasado fica fora do contexto", async () => {
    const c = await cenario();
    await mensagem(c, {
      direcao: "outbound",
      corpo: "ABERTURA_COM_RELOGIO_DO_APP",
      sentAt: "clock_timestamp() - interval '2 seconds'",
    });
    await mensagem(c, { direcao: "inbound", corpo: "Quero saber mais", sentAt: null });

    expect(await contexto(c)).toEqual(["Quero saber mais"]);
  });

  it("a correção: abertura sem sent_at (DEFAULT now()) entra antes da resposta; o anterior segue fora", async () => {
    const c = await cenario();
    await mensagem(c, { direcao: "outbound", corpo: "ABERTURA_DA_CAMPANHA", sentAt: null });
    await mensagem(c, { direcao: "inbound", corpo: "Quero saber mais", sentAt: null });

    const corpos = await contexto(c);
    expect(corpos).toEqual(["ABERTURA_DA_CAMPANHA", "Quero saber mais"]);
    expect(corpos).not.toContain("RESPOSTA_DO_ATENDIMENTO_ANTERIOR");
    expect(corpos).not.toContain("OI_DO_ATENDIMENTO_ANTERIOR");
  });
});
