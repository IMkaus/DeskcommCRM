/**
 * REINICIAR CONVERSA (fork Scalium) — A ORDEM DE APAGAR NÃO TRAVA NO BANCO.
 *
 * `lib/contacts/reiniciar-contato.ts` apaga, por `organization_id` + `contact_id`,
 * as tabelas de `TABELAS_DO_REINICIO`, nessa ordem e sem transação. Duas coisas
 * podem quebrar quando o schema muda (o original muda muito):
 *
 *   1. uma tabela da lista perder `organization_id` ou `contact_id` — o filtro
 *      que protege as outras organizações (o client é de serviço) deixa de existir;
 *   2. uma chave estrangeira NOVA sem `on delete cascade/set null` apontar para uma
 *      tabela da lista, vinda de uma tabela que NÃO é limpa antes dela — o delete
 *      falha com 23503 para todo contato que tiver aquela linha, e o reinício para
 *      no meio.
 *
 * Por que banco e não `grep`: no apêndice do baseline as colunas vêm separadas por
 * vírgula sem espaço (`timestamptz,send_job_id uuid unique references ...`), e uma
 * sonda de texto ficou cega para a FK que o próprio cabeçalho do módulo cita. Aqui
 * quem responde é `pg_constraint`, depois de o baseline ter sido aplicado.
 */
import { describe, expect, it } from "vitest";

import { TABELAS_DO_REINICIO } from "@/lib/contacts/reiniciar-contato";

import { sql } from "./gov-helpers";

const LISTA = TABELAS_DO_REINICIO.map((t) => `'${t}'`).join(",");

function linhas(saida: string): string[][] {
  return saida
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.split("|"));
}

/** Toda FK de `public`: origem, destino e a regra do `on delete` (a=no action, r=restrict, c=cascade, n=set null, d=set default). */
function chaves(): { de: string; para: string; regra: string }[] {
  return linhas(
    sql(`
      select src.relname, dst.relname, c.confdeltype
      from pg_constraint c
      join pg_class src on src.oid = c.conrelid
      join pg_class dst on dst.oid = c.confrelid
      join pg_namespace n on n.oid = src.relnamespace
      where c.contype = 'f' and n.nspname = 'public';
    `),
  ).map(([de, para, regra]) => ({ de: de!, para: para!, regra: regra! }));
}

/** Tabelas cujas linhas saem junto, por cascata, quando se apaga em `raiz`. */
function fechoDaCascata(raiz: string, todas: { de: string; para: string; regra: string }[]): Set<string> {
  const fecho = new Set([raiz]);
  for (let mudou = true; mudou; ) {
    mudou = false;
    for (const k of todas) {
      if (k.regra === "c" && fecho.has(k.para) && !fecho.has(k.de)) {
        fecho.add(k.de);
        mudou = true;
      }
    }
  }
  return fecho;
}

describe("reiniciar conversa: a ordem de apagar não trava no banco", () => {
  it("toda tabela da lista existe e tem organization_id e contact_id", () => {
    const achadas = linhas(
      sql(`
        select table_name,
               bool_or(column_name = 'organization_id'),
               bool_or(column_name = 'contact_id')
        from information_schema.columns
        where table_schema = 'public' and table_name in (${LISTA})
        group by table_name;
      `),
    );
    const porTabela = new Map(achadas.map(([t, org, contato]) => [t, `${org}|${contato}`]));
    for (const t of TABELAS_DO_REINICIO) expect(`${t}:${porTabela.get(t)}`).toBe(`${t}:t|t`);
  });

  it("CONTROLE: a sonda enxerga a FK que o cabeçalho do módulo cita (ai_reply_drafts → job_queue)", () => {
    const k = chaves().find((x) => x.de === "ai_reply_drafts" && x.para === "job_queue");
    expect(k, "se a sonda não vê esta FK, o verde abaixo não vale nada").toBeDefined();
    expect(["a", "r"]).toContain(k!.regra);
  });

  it("nenhuma FK sem cascata aponta para uma tabela da lista vinda de tabela que não foi limpa antes", () => {
    const todas = chaves();
    const limpas = new Set<string>();
    const travas: string[] = [];
    for (const alvo of TABELAS_DO_REINICIO) {
      for (const k of todas) {
        if (k.para !== alvo || !["a", "r"].includes(k.regra)) continue;
        if (k.de === alvo || limpas.has(k.de)) continue;
        travas.push(`${k.de} → ${alvo} (on delete ${k.regra === "r" ? "restrict" : "no action"})`);
      }
      for (const t of fechoDaCascata(alvo, todas)) limpas.add(t);
    }
    expect(travas).toEqual([]);
  });
});
