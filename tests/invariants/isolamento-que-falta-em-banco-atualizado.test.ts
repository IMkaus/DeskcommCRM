// tests/invariants/isolamento-que-falta-em-banco-atualizado.test.ts
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";

/**
 * Migration 9722 (fork Scalium) — o isolamento que falta num banco que veio ATUALIZANDO.
 *
 * Uma instalação nova dá `tenant_isolation_<t>_all` a estas 29 tabelas. O banco de produção, que veio
 * atualizando, tem as mesmas tabelas com RLS ligada e SEM nenhuma policy permissiva (medido em
 * 15/12/2026): `fn_proteger_tabelas_de_organizacao` pula tabela com RLS já ligada, e o cliente do
 * usuário lê vazio sem erro. O teste reproduz esse estado e reaplica o bloco do apêndice do baseline
 * — o MESMO texto que o update.sh aplica, extraído do arquivo.
 */
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 4,
});

const AS_29 = [
  "agent_inbox_items", "channel_knobs", "channel_session_health", "cron_jobs",
  "disclosure_template_pointers", "disclosure_template_versions",
  "flywheel_distiller_proposals", "job_queue", "judge_alignment_pool", "lead_checkpoints",
  "lead_notes", "lead_state", "lead_state_transitions", "metrics", "org_memory_entries",
  "org_memory_pointers", "org_memory_versions", "outbound_copies", "pacing_ledger",
  "playbook_pointers", "playbook_versions", "promise_table_pointers",
  "promise_table_versions", "reentry_knob_pointers", "reentry_knob_versions",
  "reentry_template_pointers", "reentry_template_versions", "send_ledger",
  "skill_activations",
];
// Server-only de propósito: também na instalação nova não têm policy permissiva.
const SERVER_ONLY = ["channel_integrations", "ad_platform_connections", "prospecting_settings"];

const MARCA = "-- ---- isolamento por organização que falta em banco ATUALIZADO (migration 9722";

function blocoDoBaseline(): string {
  const s = readFileSync(join(process.cwd(), "supabase/baseline.sql"), "utf8");
  const i = s.lastIndexOf(MARCA);
  if (i < 0) throw new Error("bloco da 9722 ausente do baseline");
  const fim = s.indexOf("end $$;", i);
  return s.slice(i, fim + "end $$;".length);
}

async function permissivas(tabela: string): Promise<string[]> {
  const r = await pool.query(
    `select p.polname from pg_policy p join pg_class c on c.oid = p.polrelid
      where c.relnamespace = 'public'::regnamespace and c.relname = $1 and p.polpermissive
      order by 1`,
    [tabela],
  );
  return r.rows.map((x) => x.polname as string);
}

const orgA = randomUUID();
const orgB = randomUUID();
const membroA = randomUUID();
const membroB = randomUUID();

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
      "insert into organizations(id,slug,display_name,legal_name) values($1,$2,'Iso','Iso')",
      [org, `iso-${org}`],
    );
  for (const u of [membroA, membroB])
    await pool.query("insert into auth.users(id,email) values($1,$2)", [u, `${u}@invariant.test`]);
  for (const [org, user] of [[orgA, membroA], [orgB, membroB]])
    await pool.query(
      "insert into user_organizations(organization_id,user_id,role,accepted_at) values($1,$2,'agent',now())",
      [org, user],
    );
  await pool.query(
    "insert into metrics(organization_id,name,value) values($1,'iso.a',1),($2,'iso.b',2)",
    [orgA, orgB],
  );
});
afterAll(() => pool.end());

it("numa instalação nova o bloco é no-op: as 29 já têm a policy e nada muda", async () => {
  const antes = await Promise.all(AS_29.map(permissivas));
  for (const [i, t] of AS_29.entries()) expect(antes[i], t).toContain(`tenant_isolation_${t}_all`);
  await pool.query(blocoDoBaseline());
  expect(await Promise.all(AS_29.map(permissivas))).toEqual(antes);
});

it("banco no estado de produção (RLS ligada, sem permissiva): o bloco devolve a leitura isolada", async () => {
  for (const t of AS_29)
    await pool.query(`drop policy if exists tenant_isolation_${t}_all on public.${t}`);
  for (const t of AS_29) expect(await permissivas(t), t).toEqual([]);
  // Sintoma de produção: o membro lê vazio, sem erro.
  const cego = await comoUsuario(membroA, (c) => c.query("select name from metrics"));
  expect(cego.rows).toEqual([]);

  await pool.query(blocoDoBaseline());

  for (const t of AS_29) expect(await permissivas(t), t).toEqual([`tenant_isolation_${t}_all`]);
  const a = await comoUsuario(membroA, (c) => c.query("select name from metrics"));
  expect(a.rows.map((x) => x.name)).toEqual(["iso.a"]);
  const b = await comoUsuario(membroB, (c) => c.query("select name from metrics"));
  expect(b.rows.map((x) => x.name)).toEqual(["iso.b"]);
});

it("reaplicar é idempotente e nunca abre tabela server-only", async () => {
  await pool.query(blocoDoBaseline());
  for (const t of AS_29) expect(await permissivas(t), t).toEqual([`tenant_isolation_${t}_all`]);
  for (const t of SERVER_ONLY) expect(await permissivas(t), t).toEqual([]);
});

it("a migration e o apêndice do baseline têm o mesmo corpo", () => {
  const m = readFileSync(
    join(process.cwd(), "supabase/migrations/20261214160400_9722_isolamento_que_falta_em_banco_atualizado.sql"),
    "utf8",
  );
  // Cada texto aqui tem um único bloco do; lastIndexOf mantém a sonda ancorada na última ocorrência.
  const corpo = (s: string) => s.slice(s.lastIndexOf("do $$"), s.lastIndexOf("end $$;") + 7);
  expect(corpo(blocoDoBaseline())).toBe(corpo(m));
});
