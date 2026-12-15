// tests/invariants/agenda-prestadores-por-servico.test.ts
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";

/**
 * Migration 9720 (era a 0662 do fork) — `calendar_event_type_owners`: quem faz cada serviço.
 *
 * Antes dela um tipo tinha UM `default_owner_user_id`. Agora o conjunto de prestadores mora numa
 * tabela de junção, com a mesma regra de acesso do tipo: qualquer membro lê, só manager+ escreve,
 * e nunca cruza organização.
 */
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 4,
});

const orgA = randomUUID();
const orgB = randomUUID();
const manager = randomUUID();
const agente = randomUUID();
const dono = randomUUID();
const tipoA = randomUUID();
const tipoB = randomUUID();
const tipoComPadrao = randomUUID();

async function comoUsuario<T>(user: string, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role authenticated");
    await client.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ sub: user, role: "authenticated", aal: "aal1" }),
    ]);
    return await fn(client);
  } finally {
    await client.query("rollback");
    client.release();
  }
}

beforeAll(async () => {
  for (const org of [orgA, orgB])
    await pool.query(
      "insert into organizations(id,slug,display_name,legal_name) values($1,$2,'Prestadores','Prestadores')",
      [org, `prestadores-${org}`],
    );
  for (const u of [manager, agente, dono])
    await pool.query("insert into auth.users(id,email) values($1,$2)", [u, `${u}@invariant.test`]);
  for (const [org, user, role] of [
    [orgA, manager, "manager"],
    [orgA, agente, "agent"],
    [orgB, dono, "admin"],
  ])
    await pool.query(
      "insert into user_organizations(organization_id,user_id,role,accepted_at) values($1,$2,$3,now())",
      [org, user, role],
    );
  await pool.query(
    "insert into calendar_event_types(id,organization_id,name,slug) values($1,$2,'Corte','corte'),($3,$4,'Corte','corte')",
    [tipoA, orgA, tipoB, orgB],
  );
  await pool.query(
    "insert into calendar_event_types(id,organization_id,name,slug,default_owner_user_id) values($1,$2,'Barba','barba',$3)",
    [tipoComPadrao, orgA, manager],
  );
});
afterAll(() => pool.end());

it("a tabela existe, com chave (tipo, pessoa) e RLS ligada", async () => {
  const r = await pool.query(
    "select relrowsecurity from pg_class where oid = 'public.calendar_event_type_owners'::regclass",
  );
  expect(r.rows[0].relrowsecurity).toBe(true);
  await pool.query(
    "insert into calendar_event_type_owners(organization_id,event_type_id,user_id) values($1,$2,$3)",
    [orgA, tipoA, manager],
  );
  await expect(
    pool.query(
      "insert into calendar_event_type_owners(organization_id,event_type_id,user_id) values($1,$2,$3)",
      [orgA, tipoA, manager],
    ),
  ).rejects.toMatchObject({ code: "23505" });
});

it("apagar o tipo leva os vínculos junto (cascata)", async () => {
  const id = randomUUID();
  await pool.query(
    "insert into calendar_event_types(id,organization_id,name,slug) values($1,$2,'Temp','temp')",
    [id, orgA],
  );
  await pool.query(
    "insert into calendar_event_type_owners(organization_id,event_type_id,user_id) values($1,$2,$3)",
    [orgA, id, manager],
  );
  await pool.query("delete from calendar_event_types where id=$1", [id]);
  const r = await pool.query("select count(*)::int n from calendar_event_type_owners where event_type_id=$1", [id]);
  expect(r.rows[0].n).toBe(0);
});

it("o backfill espelha o dono padrão que já existia (o conjunto nunca nasce vazio)", async () => {
  // Reaplica o bloco do apêndice do baseline no ponto onde o backfill roda: idempotente.
  await pool.query(
    `insert into public.calendar_event_type_owners (organization_id, event_type_id, user_id)
     select t.organization_id, t.id, t.default_owner_user_id
       from public.calendar_event_types t
      where t.default_owner_user_id is not null
     on conflict do nothing`,
  );
  const r = await pool.query(
    "select user_id from calendar_event_type_owners where event_type_id=$1",
    [tipoComPadrao],
  );
  expect(r.rows.map((x) => x.user_id)).toEqual([manager]);
});

it("membro da organização LÊ o conjunto; quem é de outra organização não vê nada", async () => {
  const dentro = await comoUsuario(agente, (c) =>
    c.query("select user_id from calendar_event_type_owners where event_type_id=$1", [tipoA]),
  );
  expect(dentro.rows.map((x) => x.user_id)).toContain(manager);
  const fora = await comoUsuario(dono, (c) =>
    c.query("select user_id from calendar_event_type_owners where event_type_id=$1", [tipoA]),
  );
  expect(fora.rows).toHaveLength(0);
});

it("agent (abaixo de manager) NÃO escreve", async () => {
  await expect(
    comoUsuario(agente, (c) =>
      c.query(
        "insert into calendar_event_type_owners(organization_id,event_type_id,user_id) values($1,$2,$3)",
        [orgA, tipoA, agente],
      ),
    ),
  ).rejects.toMatchObject({ code: "42501" });
});

it("manager escreve na PRÓPRIA organização e é barrado na alheia", async () => {
  await comoUsuario(manager, (c) =>
    c.query(
      "insert into calendar_event_type_owners(organization_id,event_type_id,user_id) values($1,$2,$3)",
      [orgA, tipoA, agente],
    ),
  );
  await expect(
    comoUsuario(manager, (c) =>
      c.query(
        "insert into calendar_event_type_owners(organization_id,event_type_id,user_id) values($1,$2,$3)",
        [orgB, tipoB, manager],
      ),
    ),
  ).rejects.toMatchObject({ code: "42501" });
});

it("anon não tem acesso nenhum à tabela", async () => {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role anon");
    await expect(client.query("select 1 from calendar_event_type_owners limit 1")).rejects.toMatchObject({
      code: "42501",
    });
  } finally {
    await client.query("rollback");
    client.release();
  }
});
