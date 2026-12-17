import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { gravarDesfechoDoEnvio } from "@/lib/campanhas/desfecho-do-envio";
import { statusUpdate } from "@/lib/channels/meta/status-update";
import type { MessageStatusEvent } from "@/lib/channels/meta/webhook";
import type { SupabaseClient } from "@supabase/supabase-js";

import { pgComoSupabase } from "../pg-como-supabase";

/**
 * F3.3 — o entregue e o lido nunca se perdem, mesmo quando o ack chega ANTES de
 * a rodada gravar `campaign_recipients.message_id`.
 *
 * ═══ A ORDEM REAL, QUE A V1 DO PLANO NÃO VIU ═══
 *
 * 1. a rodada reserva o destinatário (`sending`, `sending_at = T`) e chama o
 *    handler, que insere a mensagem `queued` com o metadata da campanha;
 * 2. o handler grava `sent` + `external_id` num UPDATE só (`marcarEnviada`) —
 *    esse UPDATE já dispara o gatilho, com o destinatário ainda sem `message_id`;
 * 3. a Meta confirma a entrega: a rota grava o patch de `statusUpdate()` (status
 *    continua `sent`, só `delivered_at` muda);
 * 4. a rodada grava o desfecho.
 *
 * O gatilho casa pelo metadata no passo 2 e grava, ele mesmo, o `message_id`.
 * Se só adiantasse o status, a gravação do passo 4 (guardada por `sending`) não
 * acharia a linha e o vínculo nunca seria gravado — o defeito B1 da v1.
 */
const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 3,
});
const admin = pgComoSupabase(pool) as unknown as SupabaseClient;

const ORG = "98010000-0000-4000-8000-000000009801";
const OUTRA_ORG = "98010000-0000-4000-8000-000000009802";
const SESSAO = "98010000-1111-4000-8000-000000009801";
const SESSAO_OUTRA = "98010000-1111-4000-8000-000000009802";
const T = "2026-12-17T13:00:00.000Z";

type Envio = { campanha: string; destinatario: string; mensagem: string; contato: string };

async function montar(
  rotulo: string,
  opcoes: {
    org?: string;
    sessao?: string;
    tipo?: "template" | "text";
    statusDoDestinatario?: string;
    metadata?: (e: { campanha: string; destinatario: string }) => unknown;
  } = {},
): Promise<Envio> {
  const org = opcoes.org ?? ORG;
  const sessao = opcoes.sessao ?? SESSAO;
  const contato = randomUUID();
  const conversa = randomUUID();
  const campanha = randomUUID();
  const destinatario = randomUUID();
  const mensagem = randomUUID();
  await pool.query("insert into contacts (id, organization_id, display_name) values ($1, $2, $3)", [contato, org, rotulo]);
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status) values ($1, $2, $3, $4, 'open')`,
    [conversa, org, contato, sessao],
  );
  await pool.query(
    `insert into campaigns (id, organization_id, name, channel_session_id, base_legal, status)
     values ($1, $2, $3, $4, 'consent', 'running')`,
    [campanha, org, rotulo, sessao],
  );
  await pool.query(
    `insert into campaign_recipients (id, organization_id, campaign_id, contact_id, status, eligibility_status,
                                      sending_at, last_attempt_at, last_error_code, last_error_detail)
     values ($1, $2, $3, $4, $5, 'eligible', $6, $6, 'limite_de_velocidade', 'tentativa anterior')`,
    [destinatario, org, campanha, contato, opcoes.statusDoDestinatario ?? "sending", T],
  );
  const metadata = opcoes.metadata
    ? opcoes.metadata({ campanha, destinatario })
    : { source: "campaign", campaign_id: campanha, campaign_recipient_id: destinatario };
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                           type, direction, status, sent_via, metadata)
     values ($1, $2, $3, $4, $5, $6, 'outbound', 'queued', 'user', $7)`,
    [mensagem, org, conversa, sessao, contato, opcoes.tipo ?? "template", JSON.stringify(metadata)],
  );
  return { campanha, destinatario, mensagem, contato };
}

/** O `marcarEnviada` do handler: `sent` + `external_id` num UPDATE só. */
async function marcarEnviada(mensagem: string) {
  await pool.query(`update messages set status = 'sent', external_id = $2, sent_at = now() where id = $1`, [
    mensagem,
    `wamid.${mensagem}`,
  ]);
}

/** O que a rota do webhook da Meta grava, montado pelo `statusUpdate()` de verdade. */
async function statusDaMeta(mensagem: string, status: string, erro?: { code: number; title: string }) {
  const { rows } = await pool.query(`select delivered_at, read_at from messages where id = $1`, [mensagem]);
  const evento: MessageStatusEvent = {
    kind: "message_status",
    wabaId: "waba-9801",
    externalId: `wamid.${mensagem}`,
    status,
    recipient: "5531999990000",
    errorCode: erro?.code ?? null,
    errorTitle: erro?.title ?? null,
    pricing: null,
  };
  const patch = statusUpdate(evento, new Date().toISOString(), rows[0] ?? {});
  const chaves = Object.keys(patch);
  await pool.query(
    `update messages set ${chaves.map((k, i) => `"${k}" = $${i + 2}`).join(", ")} where id = $1`,
    [mensagem, ...chaves.map((k) => patch[k])],
  );
}

async function destinatario(id: string) {
  const { rows } = await pool.query(
    `select status, message_id, last_error_code, delivered_at is not null as entregue, read_at is not null as lido
       from campaign_recipients where id = $1`,
    [id],
  );
  return rows[0];
}

beforeAll(async () => {
  for (const [org, sessao, slug] of [
    [ORG, SESSAO, "ack-9801"],
    [OUTRA_ORG, SESSAO_OUTRA, "ack-9802"],
  ] as const) {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name) values ($1, $2, $3, $4) on conflict (id) do nothing`,
      [org, slug, `${slug} LTDA`, slug],
    );
    await pool.query(
      `insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
       values ($1, $2, $3, '\\x00'::bytea) on conflict (id) do nothing`,
      [sessao, org, slug],
    );
  }
});

afterAll(async () => {
  await pool.end();
});

describe("ack antes do message_id (F3.3)", () => {
  it("na ordem real da Meta o vínculo é gravado, a entrega chega e a rodada não regride nada", async () => {
    const e = await montar("ordem real");
    await marcarEnviada(e.mensagem);
    expect(await destinatario(e.destinatario)).toMatchObject({
      status: "sent",
      message_id: e.mensagem,
      last_error_code: null,
    });
    await statusDaMeta(e.mensagem, "delivered");
    await gravarDesfechoDoEnvio(admin, {
      destinatarioId: e.destinatario,
      reservadoEm: T,
      messageId: e.mensagem,
      falhou: false,
      codigo: null,
      detalhe: null,
      agora: new Date(T),
    });
    expect(await destinatario(e.destinatario)).toMatchObject({
      status: "delivered",
      message_id: e.mensagem,
      last_error_code: null,
      entregue: true,
    });
    await statusDaMeta(e.mensagem, "read");
    expect(await destinatario(e.destinatario)).toMatchObject({ status: "read", entregue: true, lido: true });
  });

  it("leitura antes da gravação da rodada também fica", async () => {
    const e = await montar("lida cedo");
    await marcarEnviada(e.mensagem);
    await statusDaMeta(e.mensagem, "read");
    await gravarDesfechoDoEnvio(admin, {
      destinatarioId: e.destinatario,
      reservadoEm: T,
      messageId: e.mensagem,
      falhou: false,
      codigo: null,
      detalhe: null,
      agora: new Date(T),
    });
    expect(await destinatario(e.destinatario)).toMatchObject({ status: "read", message_id: e.mensagem, lido: true });
  });

  it("recusa síncrona (sem external_id) não casa: quem decide é a rodada", async () => {
    const e = await montar("recusa sincrona");
    await pool.query(`update messages set status = 'failed', error_code = '130429' where id = $1`, [e.mensagem]);
    expect(await destinatario(e.destinatario)).toMatchObject({ status: "sending", message_id: null });
  });

  it("falha síncrona: a rodada grava failed e o vínculo", async () => {
    const e = await montar("falha sincrona");
    await pool.query(`update messages set status = 'failed', error_code = '131026' where id = $1`, [e.mensagem]);
    await gravarDesfechoDoEnvio(admin, {
      destinatarioId: e.destinatario,
      reservadoEm: T,
      messageId: e.mensagem,
      falhou: true,
      codigo: "131026",
      detalhe: "Message Undeliverable",
      agora: new Date(T),
    });
    expect(await destinatario(e.destinatario)).toMatchObject({
      status: "failed",
      message_id: e.mensagem,
      last_error_code: "131026",
    });
  });

  it("falha assíncrona da Meta, depois do aceite, chega ao destinatário", async () => {
    const e = await montar("falha assincrona");
    await marcarEnviada(e.mensagem);
    await statusDaMeta(e.mensagem, "failed", { code: 131049, title: "limite de marketing" });
    expect(await destinatario(e.destinatario)).toMatchObject({ status: "failed", last_error_code: "131049" });
  });

  it("mensagem de texto não casa pelo metadata (balões); a rodada liga", async () => {
    const e = await montar("texto", { tipo: "text" });
    await marcarEnviada(e.mensagem);
    expect(await destinatario(e.destinatario)).toMatchObject({ status: "sending", message_id: null });
    await gravarDesfechoDoEnvio(admin, {
      destinatarioId: e.destinatario,
      reservadoEm: T,
      messageId: e.mensagem,
      falhou: false,
      codigo: null,
      detalhe: null,
      agora: new Date(T),
    });
    expect(await destinatario(e.destinatario)).toMatchObject({
      status: "sent",
      message_id: e.mensagem,
      last_error_code: null,
    });
  });

  it("uuid malformado no metadata não derruba o UPDATE da mensagem", async () => {
    const e = await montar("malformado", {
      metadata: ({ campanha }) => ({ campaign_id: campanha, campaign_recipient_id: "nao-e-uuid" }),
    });
    await marcarEnviada(e.mensagem);
    expect(await destinatario(e.destinatario)).toMatchObject({ status: "sending", message_id: null });
  });

  it("campaign_id do metadata diferente do destinatário não casa", async () => {
    const e = await montar("outra campanha", {
      metadata: ({ destinatario }) => ({ campaign_id: randomUUID(), campaign_recipient_id: destinatario }),
    });
    await marcarEnviada(e.mensagem);
    expect(await destinatario(e.destinatario)).toMatchObject({ status: "sending", message_id: null });
  });

  it("mensagem de outra organização não alcança o destinatário", async () => {
    const alvo = await montar("alvo");
    const intrusa = await montar("intrusa", {
      org: OUTRA_ORG,
      sessao: SESSAO_OUTRA,
      metadata: () => ({ campaign_id: alvo.campanha, campaign_recipient_id: alvo.destinatario }),
    });
    await marcarEnviada(intrusa.mensagem);
    expect(await destinatario(alvo.destinatario)).toMatchObject({ status: "sending", message_id: null });
  });

  for (const estado of ["pending", "failed"]) {
    it(`marcarEnviada tardio não liga a mensagem velha a quem já está ${estado}`, async () => {
      const e = await montar(`tardio ${estado}`, { statusDoDestinatario: estado });
      await marcarEnviada(e.mensagem);
      expect(await destinatario(e.destinatario)).toMatchObject({ status: estado, message_id: null });
    });
  }

  it("reserva perdida: o desfecho de uma rodada velha não escreve por cima da nova", async () => {
    const e = await montar("reserva perdida");
    await pool.query(`update campaign_recipients set sending_at = $2 where id = $1`, [
      e.destinatario,
      "2026-12-17T13:10:00.000Z",
    ]);
    await gravarDesfechoDoEnvio(admin, {
      destinatarioId: e.destinatario,
      reservadoEm: T,
      messageId: e.mensagem,
      falhou: true,
      codigo: "131026",
      detalhe: "velha",
      agora: new Date(T),
    });
    expect(await destinatario(e.destinatario)).toMatchObject({ status: "sending", message_id: null });
  });
});
