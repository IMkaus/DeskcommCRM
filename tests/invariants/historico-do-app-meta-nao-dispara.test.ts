import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, seedGov } from "./gov-helpers";

/**
 * F2.7 — O HISTÓRICO DO APP WHATSAPP BUSINESS (canal oficial, coexistência).
 *
 * O importador (`lib/channels/meta/historico-do-app.ts`) chama três funções
 * pela REST com a service key e grava `messages` com a forma DELE: entrada com
 * `status='delivered'` e `sent_via='external_device'`, saída `sent`, mídia
 * antiga como texto com `media_status='indisponivel'`. O teste unitário só vê
 * um banco dublado; aqui as MESMAS chamadas (nomes de parâmetro inclusive, que
 * é como a REST casa a função) rodam como `service_role` num Postgres com o
 * baseline, e a linha gravada é a mesma que o importador monta.
 *
 * O que não pode acontecer: nascer `event_log` por causa da mensagem (a IA
 * responderia o passado), a conversa ganhar `last_inbound_at` (abriria a
 * janela de 24 h sem o cliente ter falado agora) ou ser reaberta. E a
 * reentrega da Meta não pode duplicar: `external_id` repetido é 23505, que o
 * importador conta como "já existia".
 */
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 3,
});

const SESSAO = randomUUID();

beforeAll(async () => {
  await seedGov();
  await pool.query(
    `insert into public.channel_sessions
       (id, organization_id, provider, meta_phone_number_id, meta_waba_id, status, webhook_secret_encrypted)
     values ($1, $2, 'meta_cloud', $3, 'f27-conta', 'WORKING', '\\x00'::bytea)`,
    [SESSAO, GOV_ORG, `f27-pn-${SESSAO.slice(0, 8)}`],
  );
});
afterAll(async () => pool.end());

/** Roda `fn` dentro de uma transação como `service_role` — o papel da service key. */
async function comoServiceRole<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local role service_role");
    const r = await fn(c);
    await c.query("commit");
    return r;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}

function linhaDoImportador(args: {
  conversation: string;
  contact: string;
  externalId: string;
  direction: "inbound" | "outbound";
  midia?: boolean;
}) {
  return [
    GOV_ORG,
    args.conversation,
    SESSAO,
    args.contact,
    args.externalId,
    args.direction,
    args.direction === "outbound" ? "sent" : "delivered",
    args.midia ? "Mídia anterior não disponível" : "Mensagem antiga",
    new Date(Date.now() - 30 * 24 * 3600_000).toISOString(),
    JSON.stringify(
      args.midia
        ? { historico_importado: "true", media_status: "indisponivel", raw_type: "image" }
        : { historico_importado: "true" },
    ),
  ];
}

const INSERT = `insert into public.messages
  (organization_id, conversation_id, channel_session_id, contact_id, external_id,
   direction, status, sent_via, type, body, sent_at, metadata)
  values ($1,$2,$3,$4,$5,$6,$7,'external_device','text',$8,$9,$10::jsonb)
  returning id`;

describe("F2.7 · o histórico do app entra sem acordar ninguém", () => {
  it("as três funções respondem como service_role, com os nomes de parâmetro do importador", async () => {
    const telefone = `+55119${String(Date.now()).slice(-8)}`;
    const r = await comoServiceRole(async (c) => {
      const apagado = await c.query(
        "select public.fn_titular_apagado_a_pedido(p_org => $1, p_telefone => $2, p_lid => null) as v",
        [GOV_ORG, telefone],
      );
      const contato = await c.query(
        `select public.fn_upsert_wa_contact(p_org => $1, p_kind => 'phone', p_phone => $2,
           p_lid => null, p_chat_id => $3, p_notify => null) as v`,
        [GOV_ORG, telefone, telefone.replace(/\D/g, "")],
      );
      const conversa = await c.query(
        `select public.fn_upsert_wa_conversation_importada(p_org => $1, p_contact => $2,
           p_session => $3, p_last_message_at => $4) as v`,
        [GOV_ORG, contato.rows[0].v, SESSAO, new Date(Date.now() - 86_400_000).toISOString()],
      );
      return { apagado: apagado.rows[0].v, contato: contato.rows[0].v, conversa: conversa.rows[0].v };
    });
    expect(r.apagado).toBe(false);
    expect(r.contato).toBeTruthy();
    expect(r.conversa).toBeTruthy();
  });

  it("mensagens do histórico: 0 eventos, sem janela, conversa continua fechada; reentrega é 23505", async () => {
    const telefone = `+55118${String(Date.now()).slice(-8)}`;
    const inicio = new Date().toISOString();
    const { contact, conversation } = await comoServiceRole(async (c) => {
      const contato = await c.query(
        `select public.fn_upsert_wa_contact(p_org => $1, p_kind => 'phone', p_phone => $2,
           p_lid => null, p_chat_id => $3, p_notify => null) as v`,
        [GOV_ORG, telefone, telefone.replace(/\D/g, "")],
      );
      const conversa = await c.query(
        `select public.fn_upsert_wa_conversation_importada(p_org => $1, p_contact => $2,
           p_session => $3, p_last_message_at => now() - interval '1 day') as v`,
        [GOV_ORG, contato.rows[0].v, SESSAO],
      );
      return { contact: contato.rows[0].v as string, conversation: conversa.rows[0].v as string };
    });

    const base = `wamid.f27.${randomUUID()}`;
    const ids = await comoServiceRole(async (c) => {
      const out: string[] = [];
      for (const [sufixo, direction, midia] of [
        ["a", "inbound", false],
        ["b", "outbound", false],
        ["c", "inbound", true],
      ] as const) {
        const { rows } = await c.query(
          INSERT,
          linhaDoImportador({ conversation, contact, externalId: `${base}.${sufixo}`, direction, midia }),
        );
        out.push(rows[0].id as string);
      }
      return out;
    });

    const eventos = await pool.query(
      `select event_type from public.event_log
        where organization_id = $1 and created_at >= $2
          and entity_id = any($3::uuid[])`,
      [GOV_ORG, inicio, [...ids, conversation, contact]],
    );
    expect(eventos.rows.map((r) => r.event_type), "o histórico importado emitiu evento").toEqual([]);

    const conv = await pool.query(
      "select status, last_inbound_at, unread_count_for_assignee from public.conversations where id = $1 and organization_id = $2",
      [conversation, GOV_ORG],
    );
    expect(conv.rows[0].status, "o histórico reabriu a conversa").toBe("closed");
    expect(conv.rows[0].last_inbound_at, "o histórico abriu a janela de 24 h").toBeNull();
    expect(conv.rows[0].unread_count_for_assignee, "o histórico virou mensagem não lida").toBe(0);

    const repetida = await comoServiceRole((c) =>
      c
        .query(INSERT, linhaDoImportador({ conversation, contact, externalId: `${base}.a`, direction: "inbound" }))
        .then(
          () => "passou",
          (e: { code?: string }) => e.code ?? "sem_codigo",
        ),
    ).catch((e: { code?: string }) => e.code ?? "sem_codigo");
    expect(repetida, "a reentrega duplicou a mensagem").toBe("23505");
  });

  it("a rota enfileira `meta.history_thread` pelo emit_event, na organização dada", async () => {
    const id = await comoServiceRole(async (c) => {
      const { rows } = await c.query(
        `select public.emit_event(
           p_event_type => 'meta.history_thread', p_entity_kind => 'channel_session',
           p_entity_id => $1, p_payload => $2::jsonb, p_metadata => '{}'::jsonb,
           p_organization_id => $3) as v`,
        [SESSAO, JSON.stringify({ channel_session_id: SESSAO, contato: "5511", mensagens: [] }), GOV_ORG],
      );
      return rows[0].v as string;
    });
    const { rows } = await pool.query(
      "select organization_id, event_type, entity_id from public.event_log where id = $1",
      [id],
    );
    expect(rows[0]).toMatchObject({ organization_id: GOV_ORG, event_type: "meta.history_thread", entity_id: SESSAO });
  });
});
