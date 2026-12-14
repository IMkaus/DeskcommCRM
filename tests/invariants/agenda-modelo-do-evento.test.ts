import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

import { beforeAll, describe, expect, it } from "vitest";

import {
  LIMITE_DO_MODELO_DA_DESCRICAO,
  LIMITE_DO_MODELO_DO_TITULO,
  MODOS_DO_TITULO_DO_EVENTO,
} from "@/lib/agenda/modelo-do-evento";

/**
 * O TÍTULO E A DESCRIÇÃO DO EVENTO SÃO ESCOLHA DO TIPO (migrations 0660 e 0661).
 *
 * Três colunas novas em `calendar_event_types`, todas opcionais ou com default, para que NENHUM tipo
 * existente mude de comportamento: sem modelo de título → título do sistema; modo da descrição
 * `padrao` → bloco do sistema. O banco é a última guarda dos limites (200 e 2000) e do vocabulário
 * do modo; o resto da regra vive no TypeScript.
 */
const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`");
const nomeDoContainer: string = container;
const execFileAsync = promisify(execFile);

const ARGS_PSQL = [
  "exec", "-i", nomeDoContainer, "psql", "-U", "postgres", "-d", "postgres",
  "-v", "ON_ERROR_STOP=1", "-tA",
];

function sql(script: string): string {
  return execFileSync("docker", [...ARGS_PSQL, "-f", "-"], { input: script, encoding: "utf8" }).trim();
}

/**
 * `verboso` pede ao psql o SQLSTATE na mensagem (`ERROR:  23502: ...`): é a forma de provar a CLASSE do
 * erro (not-null, check, ...) sem depender do texto em inglês do Postgres.
 */
async function tentar(script: string, verboso = false): Promise<{ ok: boolean; saida: string }> {
  try {
    const { stdout } = await execFileAsync("docker", [
      ...ARGS_PSQL, ...(verboso ? ["-v", "VERBOSITY=verbose"] : []), "-c", script,
    ]);
    return { ok: true, saida: stdout.trim() };
  } catch (e) {
    const err = e as { stderr?: string; message: string };
    return { ok: false, saida: (err.stderr ?? err.message).trim() };
  }
}

const ORG = "5eed0000-0000-4000-8000-0000000000c1";
const MIGRATION = join(
  __dirname, "..", "..", "supabase", "migrations", "20261214160100_9719_titulo_e_descricao_do_evento_por_tipo.sql",
);

const insereTipo = (slug: string, extra = "") =>
  `insert into public.calendar_event_types (organization_id, name, slug${extra ? ", " + extra.split("=")[0] : ""})
   values ('${ORG}', 'Corte', '${slug}'${extra ? ", " + extra.split("=").slice(1).join("=") : ""});`;

beforeAll(() => {
  sql(`insert into public.organizations (id, slug, legal_name, display_name)
       values ('${ORG}', 'evento-por-tipo', 'Evento Por Tipo', 'Evento Por Tipo')
       on conflict (id) do nothing;
       delete from public.calendar_event_types where organization_id = '${ORG}';`);
});

describe("migration 0660 — as colunas do modelo do evento", () => {
  it("as três colunas existem", () => {
    const colunas = sql(`select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'calendar_event_types'
        and column_name in ('event_title_template', 'event_description_mode', 'event_description_template')
      order by 1;`).split("\n");
    expect(colunas).toEqual(["event_description_mode", "event_description_template", "event_title_template"]);
  });

  it("um tipo criado SEM mencionar as colunas ganha o comportamento de antes: modo padrao e sem modelos", () => {
    sql(insereTipo("padrao-de-fabrica"));
    expect(
      sql(`select event_description_mode || '|' || coalesce(event_title_template, '-') || '|' || coalesce(event_description_template, '-')
             from public.calendar_event_types where organization_id = '${ORG}' and slug = 'padrao-de-fabrica';`),
    ).toBe("padrao|-|-");
  });

  it("o modo da descrição só aceita o vocabulário do TypeScript", async () => {
    const ruim = await tentar(insereTipo("modo-invalido", "event_description_mode='robo'"));
    expect(ruim.ok).toBe(false);
    expect(ruim.saida).toMatch(/violates check constraint/);
    for (const modo of ["padrao", "modelo", "ia"]) {
      const r = await tentar(insereTipo(`modo-${modo}`, `event_description_mode='${modo}'`));
      expect(r.ok, `modo ${modo} deveria ser aceito: ${r.saida}`).toBe(true);
    }
  });

  it("os limites do título e da descrição são do banco também (o mesmo número do TypeScript)", async () => {
    const dentro = await tentar(
      insereTipo("titulo-no-limite", `event_title_template='${"a".repeat(LIMITE_DO_MODELO_DO_TITULO)}'`),
    );
    expect(dentro.ok, dentro.saida).toBe(true);
    const fora = await tentar(
      insereTipo("titulo-acima", `event_title_template='${"a".repeat(LIMITE_DO_MODELO_DO_TITULO + 1)}'`),
    );
    expect(fora.ok).toBe(false);
    expect(fora.saida).toMatch(/violates check constraint/);
    const descOk = await tentar(
      insereTipo("desc-no-limite", `event_description_template='${"b".repeat(LIMITE_DO_MODELO_DA_DESCRICAO)}'`),
    );
    expect(descOk.ok, descOk.saida).toBe(true);
    const descRuim = await tentar(
      insereTipo("desc-acima", `event_description_template='${"b".repeat(LIMITE_DO_MODELO_DA_DESCRICAO + 1)}'`),
    );
    expect(descRuim.ok).toBe(false);
    expect(descRuim.saida).toMatch(/violates check constraint/);
  });

  it("o modo da descrição não aceita nulo: o default cobre a omissão, mas null explícito é recusado (23502)", async () => {
    const r = await tentar(insereTipo("modo-nulo", "event_description_mode=null"), true);
    expect(r.ok).toBe(false);
    expect(r.saida).toMatch(/23502/);
    expect(r.saida).toMatch(/violates not-null constraint/);
  });

  it("re-aplicar a migration é inerte (update.sh em banco existente): nada quebra, nada muda", () => {
    const antes = sql(`select count(*) from public.calendar_event_types where organization_id = '${ORG}';`);
    sql(readFileSync(MIGRATION, "utf8"));
    sql(readFileSync(MIGRATION, "utf8"));
    expect(sql(`select count(*) from public.calendar_event_types where organization_id = '${ORG}';`)).toBe(antes);
    expect(
      sql(`select event_description_mode from public.calendar_event_types
            where organization_id = '${ORG}' and slug = 'padrao-de-fabrica';`),
    ).toBe("padrao");
  });
});

describe("migration 0660 — quem já tinha tipos antes dela", () => {
  const colunasNovas = `alter table public.calendar_event_types
    drop column if exists event_title_template,
    drop column if exists event_description_mode,
    drop column if exists event_description_template;`;

  it("um tipo que existia ANTES da migration passa a ler como padrao, sem modelos, depois de aplicá-la", () => {
    // Volta o banco ao estado de antes: sem as três colunas (o CHECK de cada uma cai junto com ela).
    sql(colunasNovas);
    sql(insereTipo("de-antes-da-migration"));
    sql(readFileSync(MIGRATION, "utf8"));
    expect(
      sql(`select event_description_mode || '|' || coalesce(event_title_template, '-') || '|' || coalesce(event_description_template, '-')
             from public.calendar_event_types where organization_id = '${ORG}' and slug = 'de-antes-da-migration';`),
    ).toBe("padrao|-|-");
  });
});

/**
 * O TÍTULO TAMBÉM TEM MODO (migration 0661): `padrao` | `modelo` | `ia`.
 *
 * Nada muda para quem já usa: a coluna nasce `padrao`, e só o tipo que JÁ tinha um texto de título
 * guardado pela 0660 vira `modelo` — senão o modelo dele deixaria de valer em silêncio. Esse acerto
 * roda UMA vez, junto da criação da coluna: o `update.sh` re-aplica o baseline inteiro, e reaplicar
 * não pode desfazer uma escolha que o dono fez depois.
 */
const MIGRATION_0661 = join(
  __dirname, "..", "..", "supabase", "migrations", "20261214160100_9719_titulo_e_descricao_do_evento_por_tipo.sql",
);

describe("migration 0661 — o modo do título", () => {
  it("a coluna existe, não aceita nulo e nasce `padrao` para um tipo criado sem mencioná-la", () => {
    expect(
      sql(`select is_nullable || '|' || column_default from information_schema.columns
            where table_schema = 'public' and table_name = 'calendar_event_types' and column_name = 'event_title_mode';`),
    ).toBe("NO|'padrao'::text");
    sql(insereTipo("titulo-de-fabrica"));
    expect(
      sql(`select event_title_mode from public.calendar_event_types where organization_id = '${ORG}' and slug = 'titulo-de-fabrica';`),
    ).toBe("padrao");
  });

  it("o modo do título só aceita o vocabulário do TypeScript", async () => {
    const ruim = await tentar(insereTipo("titulo-modo-invalido", "event_title_mode='robo'"));
    expect(ruim.ok).toBe(false);
    expect(ruim.saida).toMatch(/violates check constraint/);
    for (const modo of MODOS_DO_TITULO_DO_EVENTO) {
      const r = await tentar(insereTipo(`titulo-modo-${modo}`, `event_title_mode='${modo}'`));
      expect(r.ok, `modo ${modo} deveria ser aceito: ${r.saida}`).toBe(true);
    }
  });

  it("o modo do título não aceita nulo: null explícito é recusado (23502)", async () => {
    const r = await tentar(insereTipo("titulo-modo-nulo", "event_title_mode=null"), true);
    expect(r.ok).toBe(false);
    expect(r.saida).toMatch(/23502/);
  });

  it("o modo `ia` e o `padrao` aceitam um texto guardado de antes: o texto fica, só não vale", async () => {
    const r = await tentar(
      `insert into public.calendar_event_types (organization_id, name, slug, event_title_mode, event_title_template)
       values ('${ORG}', 'Corte', 'titulo-ia-com-texto', 'ia', '{{tipo}}');`,
    );
    expect(r.ok, r.saida).toBe(true);
  });

  it("um tipo que já tinha texto de título antes dela vira `modelo`; o que não tinha, `padrao`", () => {
    // Volta o banco ao estado da 0660: sem a coluna (o CHECK cai junto).
    sql(`alter table public.calendar_event_types drop column if exists event_title_mode;`);
    sql(insereTipo("antes-com-texto", "event_title_template='{{tipo}} - {{nome}}'"));
    sql(insereTipo("antes-sem-texto"));
    sql(readFileSync(MIGRATION_0661, "utf8"));
    expect(
      sql(`select slug || '=' || event_title_mode from public.calendar_event_types
            where organization_id = '${ORG}' and slug in ('antes-com-texto', 'antes-sem-texto') order by slug;`),
    ).toBe("antes-com-texto=modelo\nantes-sem-texto=padrao");
  });

  it("re-aplicar a migration é inerte: NÃO desfaz a escolha que o dono fez depois (o texto fica, o modo manda)", () => {
    sql(`update public.calendar_event_types set event_title_mode = 'padrao'
          where organization_id = '${ORG}' and slug = 'antes-com-texto';`);
    sql(readFileSync(MIGRATION_0661, "utf8"));
    sql(readFileSync(MIGRATION_0661, "utf8"));
    expect(
      sql(`select event_title_mode || '|' || event_title_template from public.calendar_event_types
            where organization_id = '${ORG}' and slug = 'antes-com-texto';`),
    ).toBe("padrao|{{tipo}} - {{nome}}");
  });
});
