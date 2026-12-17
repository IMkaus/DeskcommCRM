import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

/**
 * F3.1 — ritmo por campanha e trava da rajada (migration 9805).
 *
 * O que não pode quebrar:
 *   1. `ritmo_por_minuto` aceita nulo e 1..600, recusa fora disso;
 *   2. `fn_tomar_rajada` toma a trava em compare-and-set no relógio do banco:
 *      quem não é dono não toma trava viva; o dono renova; trava vencida é de
 *      quem chegar; duas rodadas ao mesmo tempo → exatamente uma toma;
 *   3. só `service_role` executa (medido sob o default ACL do Supabase).
 */
const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 4,
});

const ORG = "98050000-0000-4000-8000-0000000098a0";
const SESSAO = "98050000-1111-4000-8000-0000000098a0";

async function novaCampanha(): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into campaigns (id, organization_id, name, channel_session_id, base_legal, message_mode,
                            provider_template_name, provider_template_language, velocidade)
     values ($1, $2, 'ritmo 9805', $3, 'consent', 'template', 'oferta', 'pt_BR', 'rapida')`,
    [id, ORG, SESSAO],
  );
  return id;
}

async function tomar(campanha: string, dono: string, segundos = 90, cliente: pg.Pool | pg.PoolClient = pool) {
  const { rows } = await cliente.query(`select public.fn_tomar_rajada($1, $2, $3) as tomou`, [campanha, dono, segundos]);
  return rows[0].tomou as boolean;
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, 'ritmo-9805', 'R 9805 LTDA', 'ritmo-9805')
     on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, provider, meta_phone_number_id, status, webhook_secret_encrypted)
     values ($1, $2, 'meta_cloud', '9805-pn', 'WORKING', '\\x00'::bytea) on conflict (id) do nothing`,
    [SESSAO, ORG],
  );
});

afterAll(async () => {
  await pool.query(`delete from organizations where id = $1`, [ORG]);
  await pool.end();
});

describe("campaigns.ritmo_por_minuto", () => {
  it("nulo, 1 e 600 entram; 0 e 601 são recusados pelo CHECK", async () => {
    const c = await novaCampanha();
    for (const ok of [null, 1, 600]) {
      await pool.query(`update campaigns set ritmo_por_minuto = $2 where id = $1`, [c, ok]);
    }
    for (const fora of [0, 601]) {
      await expect(pool.query(`update campaigns set ritmo_por_minuto = $2 where id = $1`, [c, fora])).rejects.toThrow(
        /campaigns_ritmo_por_minuto_check/,
      );
    }
  });
});

describe("fn_tomar_rajada", () => {
  it("outro dono não toma trava viva; o dono renova; vencida é de quem chegar", async () => {
    const c = await novaCampanha();
    const a = randomUUID();
    const b = randomUUID();
    expect(await tomar(c, a)).toBe(true);
    expect(await tomar(c, b)).toBe(false);
    expect(await tomar(c, a)).toBe(true);
    await pool.query(`update campaigns set rajada_ate = now() - interval '1 second' where id = $1`, [c]);
    expect(await tomar(c, b)).toBe(true);
    const { rows } = await pool.query(`select rajada_dono from campaigns where id = $1`, [c]);
    expect(rows[0].rajada_dono).toBe(b);
  });

  it("o prazo é limitado a 300 s, no relógio do banco", async () => {
    const c = await novaCampanha();
    await tomar(c, randomUUID(), 99_999);
    const { rows } = await pool.query(
      `select extract(epoch from (rajada_ate - now()))::int as s from campaigns where id = $1`,
      [c],
    );
    expect(rows[0].s).toBeGreaterThan(290);
    expect(rows[0].s).toBeLessThanOrEqual(300);
  });

  it("⭐ duas rodadas ao mesmo tempo: exatamente uma toma", async () => {
    const c = await novaCampanha();
    const um = await pool.connect();
    const dois = await pool.connect();
    try {
      // A primeira segura a linha numa transação aberta; a segunda espera o
      // lock e, ao reler a linha depois do commit, vê a trava viva.
      await um.query("begin");
      const primeira = await tomar(c, randomUUID(), 90, um);
      const segunda = tomar(c, randomUUID(), 90, dois);
      await new Promise((ok) => setTimeout(ok, 200));
      await um.query("commit");
      expect([primeira, await segunda].sort()).toEqual([false, true]);
    } finally {
      um.release();
      dois.release();
    }
  });

  it("só service_role executa", async () => {
    const { rows } = await pool.query(
      `select has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as autenticado,
              has_function_privilege('service_role', p.oid, 'execute') as servico
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'fn_tomar_rajada'`,
    );
    expect(rows).toEqual([{ anon: false, autenticado: false, servico: true }]);
  });
});
