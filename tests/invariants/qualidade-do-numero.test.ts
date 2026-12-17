import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

/**
 * F3.2 — qualidade e limite do número oficial (migration 9804).
 *
 * O que não pode quebrar:
 *   1. as três colunas de cache existem em `channel_sessions`;
 *   2. `fn_meta_contatos_abordados_24h` conta CONTATOS DISTINTOS abordados com
 *      modelo pelos números oficiais da organização desde `p_desde` — sem
 *      falhadas, sem texto livre, sem entrada, sem número por QR, sem outra
 *      organização;
 *   3. só `service_role` executa (medido sob o default ACL do Supabase).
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

const ORG = "98040000-0000-4000-8000-0000000098a0";
const OUTRA = "98040000-0000-4000-8000-0000000098b0";
const OFICIAL = "98040000-1111-4000-8000-0000000098a0";
const QR = "98040000-1111-4000-8000-0000000098a1";
const OFICIAL_DA_OUTRA = "98040000-1111-4000-8000-0000000098b0";
const DESDE = "2026-12-16T12:00:00Z";

async function contato(org: string): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into contacts (id, organization_id, display_name, phone_number) values ($1, $2, 'Q 9804', $3)`,
    [id, org, `+55119${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  return id;
}

const conversas = new Map<string, string>();

async function mensagem(
  org: string,
  sessao: string,
  contatoId: string,
  o: { sentAt?: string; tipo?: string; direcao?: string; status?: string } = {},
) {
  // Uma conversa por contato e número (uniq_conversations_1to1_per_contact_session).
  const chave = `${contatoId}:${sessao}`;
  let conversa = conversas.get(chave);
  if (!conversa) {
    conversa = randomUUID();
    conversas.set(chave, conversa);
    await pool.query(
      `insert into conversations (id, organization_id, contact_id, channel_session_id, status) values ($1, $2, $3, $4, 'open')`,
      [conversa, org, contatoId, sessao],
    );
  }
  await pool.query(
    `insert into messages (organization_id, conversation_id, channel_session_id, contact_id, type, direction, status, sent_via, sent_at)
     values ($1, $2, $3, $4, $5, $6, $7, 'user', $8)`,
    [org, conversa, sessao, contatoId, o.tipo ?? "template", o.direcao ?? "outbound", o.status ?? "sent", o.sentAt ?? "2026-12-17T10:00:00Z"],
  );
}

async function abordados(org: string): Promise<number> {
  const { rows } = await pool.query(`select public.fn_meta_contatos_abordados_24h($1, $2) as n`, [org, DESDE]);
  return Number(rows[0].n);
}

beforeAll(async () => {
  for (const [id, slug] of [
    [ORG, "qualidade-9804"],
    [OUTRA, "qualidade-9804-b"],
  ] as const) {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name) values ($1, $2, 'Q 9804 LTDA', $3) on conflict (id) do nothing`,
      [id, slug, slug],
    );
  }
  await pool.query(
    `insert into channel_sessions (id, organization_id, provider, meta_phone_number_id, status, webhook_secret_encrypted) values
       ($1, $2, 'meta_cloud', '9804-pn-a', 'WORKING', '\\x00'::bytea),
       ($3, $4, 'meta_cloud', '9804-pn-b', 'WORKING', '\\x00'::bytea)
     on conflict (id) do nothing`,
    [OFICIAL, ORG, OFICIAL_DA_OUTRA, OUTRA],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
     values ($1, $2, 'qualidade-9804', '\\x00'::bytea) on conflict (id) do nothing`,
    [QR, ORG],
  );
});

afterAll(async () => {
  await pool.query(`delete from organizations where id in ($1, $2)`, [ORG, OUTRA]);
  await pool.end();
});

describe("as colunas do cache da qualidade", () => {
  it("channel_sessions tem meta_quality_rating, meta_messaging_limit e meta_quality_checked_at", async () => {
    const { rows } = await pool.query(
      `select column_name, data_type from information_schema.columns
        where table_schema = 'public' and table_name = 'channel_sessions'
          and column_name like 'meta_quality%' or (table_schema = 'public' and table_name = 'channel_sessions' and column_name = 'meta_messaging_limit')
        order by column_name`,
    );
    expect(rows).toEqual([
      { column_name: "meta_messaging_limit", data_type: "text" },
      { column_name: "meta_quality_checked_at", data_type: "timestamp with time zone" },
      { column_name: "meta_quality_rating", data_type: "text" },
    ]);
  });
});

describe("fn_meta_contatos_abordados_24h", () => {
  it("conta contatos distintos com modelo de saída não falhado pelos números oficiais da organização", async () => {
    const a = await contato(ORG);
    const b = await contato(ORG);
    const c = await contato(ORG);
    const d = await contato(ORG);
    const e = await contato(ORG);
    const f = await contato(ORG);
    const g = await contato(ORG);
    const outro = await contato(OUTRA);

    await mensagem(ORG, OFICIAL, a); // conta
    await mensagem(ORG, OFICIAL, a, { sentAt: "2026-12-17T11:00:00Z" }); // mesmo contato: não soma
    await mensagem(ORG, OFICIAL, b); // conta
    await mensagem(ORG, OFICIAL, c, { status: "failed" }); // falhada: fora
    await mensagem(ORG, OFICIAL, d, { tipo: "text" }); // texto livre: fora
    await mensagem(ORG, OFICIAL, e, { direcao: "inbound", tipo: "text" }); // entrada: fora
    await mensagem(ORG, QR, f); // número por QR: fora
    await mensagem(ORG, OFICIAL, g, { sentAt: "2026-12-16T11:59:59Z" }); // antes de p_desde: fora
    await mensagem(OUTRA, OFICIAL_DA_OUTRA, outro); // outra organização: fora

    expect(await abordados(ORG)).toBe(2);
    expect(await abordados(OUTRA)).toBe(1);
  });

  it("só service_role executa", async () => {
    const { rows } = await pool.query(
      `select has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as autenticado,
              has_function_privilege('service_role', p.oid, 'execute') as servico
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'fn_meta_contatos_abordados_24h'`,
    );
    expect(rows).toEqual([{ anon: false, autenticado: false, servico: true }]);
  });
});
