import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

/**
 * F3.6 — custo da Meta para o super-admin (migration 9803).
 *
 * O que não pode quebrar:
 *   1. o cliente nunca alcança o dinheiro da Meta: nem a tabela de preços nem a
 *      função têm grant a anon/authenticated — medido SOB o default ACL do
 *      Supabase que o prelude do `test-db.sh` reproduz;
 *   2. o dia é o de São Paulo (virada da meia-noite = 03:00 UTC);
 *   3. país `BR` pelo prefixo 55, o resto `*`;
 *   4. o preço é o vigente NAQUELE dia, o específico do país antes do `*`, e
 *      categoria sem preço sai nula — nunca zero.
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

const ORG = "98030000-0000-4000-8000-0000000098a0";
const SESSAO = "98030000-1111-4000-8000-0000000098a0";

type Linha = {
  organization_id: string;
  channel_session_id: string;
  dia: string;
  categoria: string;
  pais: string;
  mensagens: number;
  cobradas: number;
  preco_micros: number | null;
  moeda: string | null;
};

async function mensagem(opcoes: { sentAt: string; telefone: string; categoria: string; tipo?: string }) {
  const contato = randomUUID();
  const conversa = randomUUID();
  await pool.query(
    `insert into contacts (id, organization_id, display_name, phone_number) values ($1, $2, 'Custo 9803', $3)`,
    [contato, ORG, opcoes.telefone],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status) values ($1, $2, $3, $4, 'open')`,
    [conversa, ORG, contato, SESSAO],
  );
  await pool.query(
    `insert into messages (organization_id, conversation_id, channel_session_id, contact_id, type, direction,
                           status, sent_via, sent_at, pricing_type, pricing_category)
     values ($1, $2, $3, $4, 'template', 'outbound', 'sent', 'user', $5, $6, $7)`,
    [ORG, conversa, SESSAO, contato, opcoes.sentAt, opcoes.tipo ?? "regular", opcoes.categoria],
  );
}

async function custo(de: string, ate: string): Promise<Linha[]> {
  const { rows } = await pool.query(
    `select organization_id, channel_session_id, dia::text as dia, categoria, pais, mensagens, cobradas,
            preco_micros, moeda
       from public.fn_custo_meta_por_dia($1::date, $2::date)
      where organization_id = $3
      order by dia, categoria, pais collate "C"`,
    [de, ate, ORG],
  );
  return (rows as Linha[]).map((l) => ({
    ...l,
    mensagens: Number(l.mensagens),
    cobradas: Number(l.cobradas),
    preco_micros: l.preco_micros === null ? null : Number(l.preco_micros),
  }));
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, 'custo-9803', 'Custo 9803 LTDA', 'custo-9803')
     on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
     values ($1, $2, 'custo-9803', '\\x00'::bytea) on conflict (id) do nothing`,
    [SESSAO, ORG],
  );
  await pool.query(`delete from platform_meta_precos`);
  await pool.query(
    `insert into platform_meta_precos (categoria, pais, moeda, preco_micros, vigente_desde) values
       ('marketing', 'BR', 'USD', 62500, '2026-11-01'),
       ('marketing', 'BR', 'USD', 70000, '2026-12-01'),
       ('marketing', '*',  'USD', 99000, '2026-11-01')`,
  );
  // 30/11 23:59:59 em São Paulo e 01/12 00:00:00 em São Paulo.
  await mensagem({ sentAt: "2026-12-01T02:59:59Z", telefone: "+5511999990001", categoria: "marketing" });
  await mensagem({ sentAt: "2026-12-01T03:00:00Z", telefone: "+5511999990002", categoria: "marketing" });
  await mensagem({ sentAt: "2026-12-01T15:00:00Z", telefone: "+15551234567", categoria: "marketing" });
  await mensagem({ sentAt: "2026-12-01T15:00:00Z", telefone: "+5511999990003", categoria: "utility" });
  await mensagem({
    sentAt: "2026-12-01T16:00:00Z",
    telefone: "+5511999990004",
    categoria: "marketing",
    tipo: "free_entry_point",
  });
  // Fora do intervalo pedido.
  await mensagem({ sentAt: "2026-12-05T15:00:00Z", telefone: "+5511999990005", categoria: "marketing" });
});

afterAll(async () => {
  await pool.end();
});

describe("o dinheiro da Meta não chega ao cliente", () => {
  it("platform_meta_precos: RLS ligada e nenhum privilégio para anon/authenticated", async () => {
    const { rows: rls } = await pool.query(
      `select relrowsecurity from pg_class where oid = 'public.platform_meta_precos'::regclass`,
    );
    expect(rls[0].relrowsecurity).toBe(true);
    const { rows } = await pool.query(
      `select grantee, privilege_type from information_schema.role_table_grants
        where table_schema = 'public' and table_name = 'platform_meta_precos'
          and grantee in ('anon', 'authenticated', 'PUBLIC')`,
    );
    expect(rows).toEqual([]);
  });

  it("fn_custo_meta_por_dia: só service_role executa", async () => {
    const { rows } = await pool.query(
      `select has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as autenticado,
              has_function_privilege('service_role', p.oid, 'execute') as servico
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'fn_custo_meta_por_dia'`,
    );
    expect(rows).toEqual([{ anon: false, autenticado: false, servico: true }]);
  });
});

describe("a conta por dia de São Paulo", () => {
  it("vira o dia às 03:00 UTC, separa país e usa o preço vigente no dia", async () => {
    expect(await custo("2026-11-30", "2026-12-01")).toEqual([
      expect.objectContaining({ dia: "2026-11-30", categoria: "marketing", pais: "BR", mensagens: 1, cobradas: 1, preco_micros: 62500, moeda: "USD" }),
      expect.objectContaining({ dia: "2026-12-01", categoria: "marketing", pais: "*", mensagens: 1, cobradas: 1, preco_micros: 99000 }),
      expect.objectContaining({ dia: "2026-12-01", categoria: "marketing", pais: "BR", mensagens: 2, cobradas: 1, preco_micros: 70000 }),
      expect.objectContaining({ dia: "2026-12-01", categoria: "utility", pais: "BR", mensagens: 1, cobradas: 1, preco_micros: null, moeda: null }),
    ]);
  });

  it("o intervalo é inclusivo nos dois dias e não alcança o resto", async () => {
    const dias = (await custo("2026-12-01", "2026-12-01")).map((l) => l.dia);
    expect(new Set(dias)).toEqual(new Set(["2026-12-01"]));
    expect(await custo("2026-12-02", "2026-12-04")).toEqual([]);
  });
});
