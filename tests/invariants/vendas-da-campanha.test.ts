import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

/**
 * F3.5 — vendas da campanha (migration 9802, `fn_vendas_da_campanha`).
 *
 * A regra (spec §4.5): negócio `won` do MESMO contato, com `closed_at` em
 * `[sent_at, sent_at + atribuicao_dias)`, e nenhum envio NÃO FALHADO de outra
 * campanha ao mesmo contato entre o nosso envio e o fechamento (último toque).
 * Devolve por moeda as vendas e o valor de quem respondeu antes de fechar e de
 * quem não respondeu.
 *
 * `security invoker`: os papéis são provados como `authenticated` com o JWT do
 * usuário — conectar como `postgres` (rolbypassrls) mediria só a regra, nunca o
 * alcance. Os casos de regra rodam como `postgres` de propósito: ali o que se
 * mede é a conta, não quem a vê.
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

const ORG = "98020000-0000-4000-8000-0000000098a0";
const OUTRA_ORG = "98020000-0000-4000-8000-0000000098b0";
const SESSAO = "98020000-1111-4000-8000-0000000098a0";
const SESSAO_OUTRA = "98020000-1111-4000-8000-0000000098b0";
const FUNIL = "98020000-2222-4000-8000-0000000098a0";
const ETAPA = "98020000-3333-4000-8000-0000000098a0";
const MANAGER = "98020000-4444-4000-8000-0000000098a1";
const AGENT = "98020000-4444-4000-8000-0000000098a2";
const ADMIN_OUTRA = "98020000-4444-4000-8000-0000000098b1";

const T0 = new Date("2026-12-01T12:00:00.000Z");
const H = 3600_000;
const D = 24 * H;
const em = (ms: number) => new Date(T0.getTime() + ms).toISOString();

type Linha = {
  currency: string | null;
  vendas_com_resposta: number;
  valor_com_resposta_cents: number;
  vendas_sem_resposta: number;
  valor_sem_resposta_cents: number;
};

async function campanha(opcoes: { dias?: number; org?: string } = {}): Promise<string> {
  const id = randomUUID();
  const org = opcoes.org ?? ORG;
  await pool.query(
    `insert into campaigns (id, organization_id, name, channel_session_id, base_legal, status)
     values ($1, $2, 'vendas 9802', $3, 'consent', 'completed')`,
    [id, org, org === ORG ? SESSAO : SESSAO_OUTRA],
  );
  if (opcoes.dias !== undefined) {
    await pool.query(`update campaigns set atribuicao_dias = $2 where id = $1`, [id, opcoes.dias]);
  }
  return id;
}

async function contato(org = ORG): Promise<string> {
  const id = randomUUID();
  await pool.query(`insert into contacts (id, organization_id, display_name) values ($1, $2, 'Contato 9802')`, [
    id,
    org,
  ]);
  return id;
}

async function envio(
  campanhaId: string,
  contatoId: string,
  opcoes: { sentAt?: string; status?: string; repliedAt?: string | null; org?: string } = {},
) {
  await pool.query(
    `insert into campaign_recipients (organization_id, campaign_id, contact_id, status, eligibility_status,
                                      sent_at, replied_at)
     values ($1, $2, $3, $4, 'eligible', $5, $6)`,
    [
      opcoes.org ?? ORG,
      campanhaId,
      contatoId,
      opcoes.status ?? "sent",
      opcoes.sentAt ?? em(0),
      opcoes.repliedAt ?? null,
    ],
  );
}

async function venda(
  contatoId: string,
  opcoes: {
    closedAt: string;
    valor?: number | null;
    moeda?: string;
    dono?: string | null;
    status?: "won" | "lost" | "open";
    org?: string;
  },
) {
  const status = opcoes.status ?? "won";
  await pool.query(
    `insert into crm_leads (organization_id, pipeline_id, stage_id, contact_id, title, status, lost_reason,
                            closed_at, value_cents, currency, owner_user_id)
     values ($1, $2, $3, $4, 'Negócio 9802', $5, $6, $7, $8, $9, $10)`,
    [
      opcoes.org ?? ORG,
      FUNIL,
      ETAPA,
      contatoId,
      status,
      status === "lost" ? "price" : null,
      status === "open" ? null : opcoes.closedAt,
      opcoes.valor === undefined ? 10_000 : opcoes.valor,
      opcoes.moeda ?? "BRL",
      opcoes.dono ?? null,
    ],
  );
}

const numeros = (l: Linha): Linha => ({
  currency: l.currency,
  vendas_com_resposta: Number(l.vendas_com_resposta),
  valor_com_resposta_cents: Number(l.valor_com_resposta_cents),
  vendas_sem_resposta: Number(l.vendas_sem_resposta),
  valor_sem_resposta_cents: Number(l.valor_sem_resposta_cents),
});

/** Como `postgres`: mede a regra. */
async function vendas(campanhaId: string, org = ORG): Promise<Linha[]> {
  const { rows } = await pool.query(
    `select * from public.fn_vendas_da_campanha($1, $2) order by currency nulls last`,
    [org, campanhaId],
  );
  return (rows as Linha[]).map(numeros);
}

/** Como `authenticated`, com o JWT do usuário: mede o alcance. */
async function vendasComo(usuario: string, campanhaId: string, org = ORG): Promise<Linha[]> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local role authenticated");
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: usuario, role: "authenticated" }),
    ]);
    const { rows } = await c.query(
      `select * from public.fn_vendas_da_campanha($1, $2) order by currency nulls last`,
      [org, campanhaId],
    );
    return (rows as Linha[]).map(numeros);
  } finally {
    await c.query("rollback");
    c.release();
  }
}

const so = (l: Partial<Linha>): Linha => ({
  currency: "BRL",
  vendas_com_resposta: 0,
  valor_com_resposta_cents: 0,
  vendas_sem_resposta: 0,
  valor_sem_resposta_cents: 0,
  ...l,
});

beforeAll(async () => {
  for (const [org, sessao, slug] of [
    [ORG, SESSAO, "vendas-9802-a"],
    [OUTRA_ORG, SESSAO_OUTRA, "vendas-9802-b"],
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
  await pool.query(
    `insert into crm_pipelines (id, organization_id, name, slug) values ($1, $2, 'Funil 9802', 'funil-9802')
     on conflict (id) do nothing`,
    [FUNIL, ORG],
  );
  await pool.query(
    `insert into crm_stages (id, organization_id, pipeline_id, name, slug, position)
     values ($1, $2, $3, 'Entrada', 'entrada', 1) on conflict (id) do nothing`,
    [ETAPA, ORG, FUNIL],
  );
  for (const [id, email] of [
    [MANAGER, "vendas9802-manager@invariant.test"],
    [AGENT, "vendas9802-agent@invariant.test"],
    [ADMIN_OUTRA, "vendas9802-admin-b@invariant.test"],
  ] as const) {
    await pool.query(`insert into auth.users (id, email) values ($1, $2) on conflict (id) do nothing`, [id, email]);
  }
  await pool.query(
    `insert into user_organizations (user_id, organization_id, role, accepted_at) values
       ($1, $4, 'manager', now()), ($2, $4, 'agent', now()), ($3, $5, 'admin', now())
     on conflict do nothing`,
    [MANAGER, AGENT, ADMIN_OUTRA, ORG, OUTRA_ORG],
  );
});

afterAll(async () => {
  await pool.end();
});

describe("a janela de atribuição", () => {
  it("dentro conta; antes do envio e depois da janela não contam", async () => {
    const c = await campanha();
    const dentro = await contato();
    const antes = await contato();
    const depois = await contato();
    for (const k of [dentro, antes, depois]) await envio(c, k);
    await venda(dentro, { closedAt: em(3 * D), valor: 5_000 });
    await venda(antes, { closedAt: em(-H) });
    await venda(depois, { closedAt: em(8 * D) });

    expect(await vendas(c)).toEqual([so({ vendas_sem_resposta: 1, valor_sem_resposta_cents: 5_000 })]);
  });

  it("borda: um segundo antes de 7 dias conta; 7 dias exatos não", async () => {
    const c = await campanha();
    const quase = await contato();
    const exato = await contato();
    await envio(c, quase);
    await envio(c, exato);
    await venda(quase, { closedAt: em(7 * D - 1000), valor: 1 });
    await venda(exato, { closedAt: em(7 * D), valor: 1_000 });

    expect(await vendas(c)).toEqual([so({ vendas_sem_resposta: 1, valor_sem_resposta_cents: 1 })]);
  });

  it("a janela é a da campanha: com 3 dias, o fechamento no 4º dia fica de fora", async () => {
    const c = await campanha({ dias: 3 });
    const k = await contato();
    await envio(c, k);
    await venda(k, { closedAt: em(4 * D) });

    expect(await vendas(c)).toEqual([]);
  });

  it("a coluna nasce com 7 e recusa 0 e 31", async () => {
    const c = await campanha();
    const { rows } = await pool.query(`select atribuicao_dias from campaigns where id = $1`, [c]);
    expect(rows[0].atribuicao_dias).toBe(7);
    await expect(pool.query(`update campaigns set atribuicao_dias = 0 where id = $1`, [c])).rejects.toThrow();
    await expect(pool.query(`update campaigns set atribuicao_dias = 31 where id = $1`, [c])).rejects.toThrow();
  });
});

describe("o último toque", () => {
  it("envio não falhado de OUTRA campanha entre o envio e o fechamento leva a venda", async () => {
    const nossa = await campanha();
    const outra = await campanha();
    const k = await contato();
    await envio(nossa, k, { sentAt: em(0) });
    await envio(outra, k, { sentAt: em(D) });
    await venda(k, { closedAt: em(2 * D) });

    expect(await vendas(nossa)).toEqual([]);
    expect(await vendas(outra)).toEqual([so({ vendas_sem_resposta: 1, valor_sem_resposta_cents: 10_000 })]);
  });

  it("envio FALHADO da outra campanha não tira a venda", async () => {
    const nossa = await campanha();
    const outra = await campanha();
    const k = await contato();
    await envio(nossa, k, { sentAt: em(0) });
    await envio(outra, k, { sentAt: em(D), status: "failed" });
    await venda(k, { closedAt: em(2 * D) });

    expect(await vendas(nossa)).toEqual([so({ vendas_sem_resposta: 1, valor_sem_resposta_cents: 10_000 })]);
  });

  it("o NOSSO envio falhado não atribui nada", async () => {
    const c = await campanha();
    const k = await contato();
    await envio(c, k, { status: "failed" });
    await venda(k, { closedAt: em(D) });

    expect(await vendas(c)).toEqual([]);
  });

  it("outras campanhas ANTES do nosso envio não duplicam nem tiram o negócio", async () => {
    const nossa = await campanha();
    const velha1 = await campanha();
    const velha2 = await campanha();
    const k = await contato();
    await envio(velha1, k, { sentAt: em(-2 * D) });
    await envio(velha2, k, { sentAt: em(-D) });
    await envio(nossa, k, { sentAt: em(0) });
    await venda(k, { closedAt: em(D), valor: 7_000 });

    expect(await vendas(nossa)).toEqual([so({ vendas_sem_resposta: 1, valor_sem_resposta_cents: 7_000 })]);
    expect(await vendas(velha1)).toEqual([]);
    expect(await vendas(velha2)).toEqual([]);
  });
});

describe("respondeu, valor e moeda", () => {
  it("respondeu ANTES de fechar vai para com_resposta; depois de fechar ou nunca, para sem_resposta", async () => {
    const c = await campanha();
    const antes = await contato();
    const depois = await contato();
    const nunca = await contato();
    await envio(c, antes, { repliedAt: em(H) });
    await envio(c, depois, { repliedAt: em(3 * D) });
    await envio(c, nunca);
    for (const k of [antes, depois, nunca]) await venda(k, { closedAt: em(2 * D), valor: 100 });

    expect(await vendas(c)).toEqual([
      so({ vendas_com_resposta: 1, valor_com_resposta_cents: 100, vendas_sem_resposta: 2, valor_sem_resposta_cents: 200 }),
    ]);
  });

  it("negócio sem valor conta como venda e soma zero; perdido e aberto não contam", async () => {
    const c = await campanha();
    const semValor = await contato();
    const perdido = await contato();
    const aberto = await contato();
    for (const k of [semValor, perdido, aberto]) await envio(c, k);
    await venda(semValor, { closedAt: em(D), valor: null });
    await venda(perdido, { closedAt: em(D), status: "lost" });
    await venda(aberto, { closedAt: em(D), status: "open" });

    expect(await vendas(c)).toEqual([so({ vendas_sem_resposta: 1, valor_sem_resposta_cents: 0 })]);
  });

  it("duas moedas saem em duas linhas, nunca somadas", async () => {
    const c = await campanha();
    const real = await contato();
    const dolar = await contato();
    await envio(c, real);
    await envio(c, dolar);
    await venda(real, { closedAt: em(D), valor: 300, moeda: "BRL" });
    await venda(dolar, { closedAt: em(D), valor: 50, moeda: "USD" });

    expect(await vendas(c)).toEqual([
      so({ currency: "BRL", vendas_sem_resposta: 1, valor_sem_resposta_cents: 300 }),
      so({ currency: "USD", vendas_sem_resposta: 1, valor_sem_resposta_cents: 50 }),
    ]);
  });

  it("dois negócios ganhos do mesmo contato contam como duas vendas", async () => {
    const c = await campanha();
    const k = await contato();
    await envio(c, k);
    await venda(k, { closedAt: em(D), valor: 100 });
    await venda(k, { closedAt: em(2 * D), valor: 200 });

    expect(await vendas(c)).toEqual([so({ vendas_sem_resposta: 2, valor_sem_resposta_cents: 300 })]);
  });
});

describe("quem vê o quê (security invoker)", () => {
  it("manager soma todos; agent em own_and_unassigned soma só os seus e os sem dono", async () => {
    const c = await campanha();
    const doManager = await contato();
    const doAgent = await contato();
    const semDono = await contato();
    for (const k of [doManager, doAgent, semDono]) await envio(c, k);
    await venda(doManager, { closedAt: em(D), valor: 1_000, dono: MANAGER });
    await venda(doAgent, { closedAt: em(D), valor: 200, dono: AGENT });
    await venda(semDono, { closedAt: em(D), valor: 30, dono: null });

    expect(await vendasComo(MANAGER, c)).toEqual([so({ vendas_sem_resposta: 3, valor_sem_resposta_cents: 1_230 })]);
    expect(await vendasComo(AGENT, c)).toEqual([so({ vendas_sem_resposta: 2, valor_sem_resposta_cents: 230 })]);
  });

  it("outra organização vê zero, pela própria org ou pela org da campanha", async () => {
    const c = await campanha();
    const k = await contato();
    await envio(c, k);
    await venda(k, { closedAt: em(D) });

    expect(await vendasComo(ADMIN_OUTRA, c, OUTRA_ORG)).toEqual([]);
    expect(await vendasComo(ADMIN_OUTRA, c, ORG)).toEqual([]);
  });

  it("organização trocada no parâmetro não alcança a campanha, nem como postgres", async () => {
    const c = await campanha();
    const k = await contato();
    await envio(c, k);
    await venda(k, { closedAt: em(D) });

    expect(await vendas(c, OUTRA_ORG)).toEqual([]);
  });

  it("a função é invoker, e anon não executa", async () => {
    const { rows } = await pool.query(
      `select p.prosecdef as definer,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as autenticado
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'fn_vendas_da_campanha'`,
    );
    expect(rows).toEqual([{ definer: false, anon: false, autenticado: true }]);
  });
});
