// tests/invariants/agenda-sem-sobreposicao.test.ts
import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

import { beforeAll, describe, expect, it } from "vitest";

/**
 * O BANCO É O JUIZ DA DISPUTA PELO MESMO HORÁRIO.
 *
 * Até a migration 0659 a única guarda do produto era uma LEITURA no handler
 * (`exigeHorarioLivre`) seguida de um INSERT: dois passos sem trava. O índice
 * `calendar_appointments_sem_duplicata_idx` só pegava o MESMO INÍCIO exato; um
 * serviço de 1h às 10:30 contra um corte às 11:00 coexistia se os dois pedidos
 * corressem juntos.
 *
 * Estes casos disparam sessões SIMULTÂNEAS de verdade: cada uma abre transação,
 * grava e DORME 400 ms antes do commit, então a segunda precisa esperar a
 * primeira. Sem o sono, o processo `docker exec` de cada sessão sobe em tempos
 * diferentes e a corrida não aconteceria.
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

async function tentar(script: string): Promise<{ ok: boolean; saida: string }> {
  try {
    const { stdout } = await execFileAsync("docker", [...ARGS_PSQL, "-c", script]);
    return { ok: true, saida: stdout.trim() };
  } catch (e) {
    const err = e as { stderr?: string; message: string };
    return { ok: false, saida: (err.stderr ?? err.message).trim() };
  }
}

const ORG = "5eed0000-0000-4000-8000-0000000000a1";
const DONO = "5eed0000-0000-4000-8000-0000000000b1";
const OUTRO_DONO = "5eed0000-0000-4000-8000-0000000000b2";

// A 0659 do fork virou a 9594 na 1.129 e a 9718 na atualização de 14/12/2026: a regra passou a deixar de fora a
// turma e o bloqueio da agenda por serviço do principal.
const MIGRATION = join(
  __dirname, "..", "..", "supabase", "migrations", "20261214160000_9718_agenda_sem_sobreposicao_v2.sql",
);

// Próxima terça, 17:00Z: o horário da grade da turma abaixo (dia 2, minuto 840 no fuso do
// tipo), calculado como em agenda-servicos.test.ts para não vencer no CI.
const diaDaAula = new Date();
diaDaAula.setUTCHours(0, 0, 0, 0);
diaDaAula.setUTCDate(diaDaAula.getUTCDate() + ((2 - diaDaAula.getUTCDay() + 7) % 7 || 7));
const DIA_DA_AULA = diaDaAula.toISOString().slice(0, 10);
const AULA = `${DIA_DA_AULA}T17:00:00Z`;

/** Um INSERT de compromisso. `cancelled` exige `cancelled_at` (CHECK `cancelamento_coerente`). */
function insere(dono: string | null, inicio: string, fim: string, status = "confirmed"): string {
  const cancelado = status === "cancelled";
  return `insert into public.calendar_appointments
            (organization_id, owner_user_id, title, starts_at, ends_at, status${cancelado ? ", cancelled_at" : ""})
          values ('${ORG}', ${dono ? `'${dono}'` : "null"}, 't', '${inicio}', '${fim}', '${status}'${cancelado ? ", now()" : ""});`;
}

/** A mesma gravação, mas segurando a transação aberta para forçar a corrida. */
const emTransacaoLenta = (insert: string) => `begin; ${insert} select pg_sleep(0.4); commit;`;

const conta = (dono: string | null) =>
  Number(sql(`select count(*) from public.calendar_appointments
               where organization_id = '${ORG}' and owner_user_id ${dono ? `= '${dono}'` : "is null"};`));

/**
 * Roda o comando num bloco que só responde `CONDICAO_<nome>_OK` se o erro tiver o SQLSTATE da
 * condição pedida: `exclusion_violation` = 23P01 (a restrição nova), `unique_violation` = 23505
 * (o índice de mesmo início). Casar o TEXTO da mensagem não prova o código — o texto muda com o
 * idioma do servidor, e a rota (`ehRecusaDeSobreposicao`) decide pelo CÓDIGO. Se o comando passar,
 * o bloco levanta `CONDICAO_NAO_RECUSOU` e a gravação é desfeita junto: o caso não suja o banco.
 */
const comoCondicao = (comando: string, condicao: "exclusion_violation" | "unique_violation") =>
  `do $$ begin ${comando} raise exception 'CONDICAO_NAO_RECUSOU';
   exception when ${condicao} then raise exception 'CONDICAO_${condicao}_OK'; end $$;`;

beforeAll(() => {
  sql(`insert into public.organizations (id, slug, legal_name, display_name)
       values ('${ORG}', 'agenda-sobreposicao', 'Agenda Sobreposicao', 'Agenda Sobreposicao')
       on conflict (id) do nothing;
       insert into auth.users (id, email) values
         ('${DONO}', 'dono-0659@invariant.test'),
         ('${OUTRO_DONO}', 'outro-0659@invariant.test')
       on conflict (id) do nothing;
       delete from public.calendar_appointments where organization_id = '${ORG}';`);
});

describe("a agenda não aceita dois compromissos ao mesmo tempo para o mesmo atendente", () => {
  it("8 sessões pedindo o MESMO horário ao mesmo tempo: UMA vence", async () => {
    const r = await Promise.all(
      Array.from({ length: 8 }, () =>
        tentar(emTransacaoLenta(insere(DONO, "2030-01-15 13:00+00", "2030-01-15 13:30+00"))),
      ),
    );
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    expect(r.filter((x) => !x.ok).every((x) => /violates (exclusion|unique) constraint/.test(x.saida))).toBe(true);
    expect(conta(DONO)).toBe(1);
  });

  it("8 sessões com horários que se SOBREPÕEM mas começam diferente: UMA vence", async () => {
    // A (13:30-14:30) contra B (14:00-14:30), alternados. O índice antigo não pegava isto.
    const pedidos = Array.from({ length: 8 }, (_, i) =>
      i % 2 === 0
        ? insere(DONO, "2030-01-16 13:30+00", "2030-01-16 14:30+00")
        : insere(DONO, "2030-01-16 14:00+00", "2030-01-16 14:30+00"),
    );
    const r = await Promise.all(pedidos.map((p) => tentar(emTransacaoLenta(p))));
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    const perdedoras = r.filter((x) => !x.ok);
    // As de MESMO início batem no índice `sem_duplicata_idx` (que fica, e a rota traduz o 23505);
    // as de início DIFERENTE só a restrição de exclusão alcança. Sempre há as do segundo tipo.
    expect(perdedoras.every((x) => /violates (exclusion|unique) constraint/.test(x.saida))).toBe(true);
    expect(perdedoras.some((x) => /exclusion constraint/.test(x.saida))).toBe(true);
    expect(
      sql(`select count(*) from public.calendar_appointments
            where organization_id = '${ORG}' and owner_user_id = '${DONO}'
              and starts_at >= '2030-01-16 00:00+00' and starts_at < '2030-01-17 00:00+00';`),
    ).toBe("1");
  });

  it("encostar não é sobrepor: o fim de um é o início do próximo", async () => {
    const a = await tentar(insere(DONO, "2030-01-17 13:00+00", "2030-01-17 13:30+00"));
    const b = await tentar(insere(DONO, "2030-01-17 13:30+00", "2030-01-17 14:00+00"));
    expect([a.ok, b.ok]).toEqual([true, true]);
  });

  it("atendentes diferentes não disputam o mesmo horário", async () => {
    const a = await tentar(insere(DONO, "2030-01-18 13:00+00", "2030-01-18 13:30+00"));
    const b = await tentar(insere(OUTRO_DONO, "2030-01-18 13:00+00", "2030-01-18 13:30+00"));
    expect([a.ok, b.ok]).toEqual([true, true]);
  });

  it("cancelado e não compareceu LIBERAM o horário", async () => {
    sql(insere(DONO, "2030-01-19 13:00+00", "2030-01-19 13:30+00", "cancelled"));
    const reocupa = await tentar(insere(DONO, "2030-01-19 13:00+00", "2030-01-19 13:30+00"));
    expect(reocupa.ok).toBe(true);

    sql(insere(DONO, "2030-01-20 13:00+00", "2030-01-20 13:30+00", "no_show"));
    const reocupa2 = await tentar(insere(DONO, "2030-01-20 13:00+00", "2030-01-20 13:30+00"));
    expect(reocupa2.ok).toBe(true);
  });

  it("realizado (completed) OCUPA: espelha LIBERAM_O_HORARIO", async () => {
    sql(insere(DONO, "2030-01-21 13:00+00", "2030-01-21 13:30+00", "completed"));
    const r = await tentar(insere(DONO, "2030-01-21 13:15+00", "2030-01-21 13:45+00"));
    expect(r.ok).toBe(false);
    expect(r.saida).toMatch(/exclusion constraint/);
  });

  it("compromisso SEM responsável não é coberto (limite documentado, igual ao índice atual)", async () => {
    const a = await tentar(insere(null, "2030-01-22 13:00+00", "2030-01-22 13:30+00"));
    const b = await tentar(insere(null, "2030-01-22 13:00+00", "2030-01-22 13:30+00"));
    expect([a.ok, b.ok]).toEqual([true, true]);
  });

  it("REABRIR um cancelado por cima de outro é recusado, e a linha não muda", async () => {
    // O outro começa 15 min depois: com o MESMO início quem recusa é o índice antigo, e aqui o que
    // se prova é a restrição de exclusão no caminho do UPDATE.
    sql(insere(DONO, "2030-01-23 13:00+00", "2030-01-23 13:30+00", "cancelled"));
    sql(insere(DONO, "2030-01-23 13:15+00", "2030-01-23 13:45+00"));
    const r = await tentar(
      `update public.calendar_appointments set status = 'confirmed', cancelled_at = null
        where organization_id = '${ORG}' and owner_user_id = '${DONO}'
          and starts_at = '2030-01-23 13:00+00' and status = 'cancelled';`,
    );
    expect(r.ok).toBe(false);
    expect(r.saida).toMatch(/exclusion constraint/);
    expect(
      sql(`select count(*) from public.calendar_appointments
            where organization_id = '${ORG}' and owner_user_id = '${DONO}'
              and starts_at = '2030-01-23 13:00+00' and status = 'cancelled';`),
    ).toBe("1");
  });

  it("REMARCAR para cima de outro é recusado", async () => {
    sql(insere(DONO, "2030-01-24 13:00+00", "2030-01-24 13:30+00"));
    sql(insere(DONO, "2030-01-24 15:00+00", "2030-01-24 15:30+00"));
    const r = await tentar(
      `update public.calendar_appointments
          set starts_at = '2030-01-24 14:45+00', ends_at = '2030-01-24 15:15+00'
        where organization_id = '${ORG}' and owner_user_id = '${DONO}' and starts_at = '2030-01-24 13:00+00';`,
    );
    expect(r.ok).toBe(false);
    expect(r.saida).toMatch(/exclusion constraint/);
  });

  it("REABRIR um cancelado com o MESMO início de outro vivo é recusado pelo banco", async () => {
    // Quem recusa primeiro depende da ordem em que o Postgres confere os índices: no fork (0659)
    // era o `sem_duplicata_idx` (23505); na 1.129 o apêndice recria esse índice e a regra de
    // exclusão chega antes (23P01). A rota traduz os DOIS para o mesmo "horário ocupado"
    // (`ehRecusaDeSobreposicao`), então o que importa aqui é: o banco recusa.
    sql(insere(DONO, "2030-01-25 13:00+00", "2030-01-25 13:30+00", "cancelled"));
    sql(insere(DONO, "2030-01-25 13:00+00", "2030-01-25 13:30+00"));
    const reabre = `update public.calendar_appointments set status = 'confirmed', cancelled_at = null
                     where organization_id = '${ORG}' and owner_user_id = '${DONO}'
                       and starts_at = '2030-01-25 13:00+00' and status = 'cancelled';`;

    const r = await tentar(reabre);
    expect(r.ok).toBe(false);
    expect(r.saida).toMatch(
      /unique constraint "calendar_appointments_sem_duplicata_idx"|exclusion constraint "calendar_appointments_sem_sobreposicao"/,
    );
    expect(
      sql(`select count(*) from public.calendar_appointments
            where organization_id = '${ORG}' and owner_user_id = '${DONO}'
              and starts_at = '2030-01-25 13:00+00' and status = 'cancelled';`),
    ).toBe("1");
  });

  it("a recusa da restrição de exclusão tem SQLSTATE 23P01, no INSERT e no UPDATE (o código de que a rota depende)", async () => {
    // INSERT por cima de um vivo, início diferente (só a restrição de exclusão alcança).
    sql(insere(DONO, "2030-01-26 13:00+00", "2030-01-26 13:30+00"));
    const insert = await tentar(comoCondicao(insere(DONO, "2030-01-26 13:15+00", "2030-01-26 13:45+00"), "exclusion_violation"));
    expect(insert.ok).toBe(false);
    expect(insert.saida).toContain("CONDICAO_exclusion_violation_OK");

    // UPDATE (remarcar) para cima de outro vivo.
    sql(insere(DONO, "2030-01-27 13:00+00", "2030-01-27 13:30+00"));
    sql(insere(DONO, "2030-01-27 15:00+00", "2030-01-27 15:30+00"));
    const update = await tentar(
      comoCondicao(
        `update public.calendar_appointments
            set starts_at = '2030-01-27 14:45+00', ends_at = '2030-01-27 15:15+00'
          where organization_id = '${ORG}' and owner_user_id = '${DONO}' and starts_at = '2030-01-27 13:00+00';`,
        "exclusion_violation",
      ),
    );
    expect(update.ok).toBe(false);
    expect(update.saida).toContain("CONDICAO_exclusion_violation_OK");
  });

  it("o BLOQUEIO não disputa horário com o compromisso individual (a regra não o vê)", async () => {
    const a = await tentar(insere(DONO, "2030-01-28 14:00+00", "2030-01-28 15:00+00"));
    const bloqueio = await tentar(
      `insert into public.calendar_appointments
         (organization_id, owner_user_id, title, starts_at, ends_at, status, service_block)
       values ('${ORG}', '${DONO}', 'Bloqueio', '2030-01-28 14:30+00', '2030-01-28 15:30+00', 'confirmed', true);`,
    );
    expect(a.ok, a.saida).toBe(true);
    expect(bloqueio.ok, bloqueio.saida).toBe(true);
  });

  it("linha de TURMA não entra na regra: duas no mesmo horário, mesmo dono, passam", async () => {
    // Só o predicado da regra. A turma de verdade, pela função do principal, vem no caso seguinte.
    const turma = (inicio: string, fim: string) =>
      `insert into public.calendar_appointments
         (organization_id, owner_user_id, title, starts_at, ends_at, status, service_booking_mode)
       values ('${ORG}', '${DONO}', 'Turma', '${inicio}', '${fim}', 'confirmed', 'collective_limited');`;
    const a = await tentar(turma("2030-01-29 14:00+00", "2030-01-29 15:00+00"));
    const b = await tentar(turma("2030-01-29 14:30+00", "2030-01-29 15:30+00"));
    expect(a.ok, a.saida).toBe(true);
    expect(b.ok, b.saida).toBe(true);
  });

  it("turma de verdade: dois participantes com o MESMO profissional no MESMO horário entram, e o individual por cima é recusado pela guarda do principal", async () => {
    const tipo = randomUUID();
    const [c1, c2] = [randomUUID(), randomUUID()];
    sql(`insert into public.user_organizations (organization_id, user_id, role, accepted_at)
           values ('${ORG}', '${DONO}', 'manager', now()) on conflict do nothing;
         insert into public.calendar_event_types
           (id, organization_id, name, slug, duration_minutes, minimum_notice_minutes, service_enabled, booking_mode, service_capacity)
           values ('${tipo}', '${ORG}', 'Turma', '${tipo}', 40, 0, true, 'collective_limited', 2);
         insert into public.calendar_service_schedule (organization_id, event_type_id, weekday, timing_kind, start_minute)
           values ('${ORG}', '${tipo}', 2, 'fixed', 840);
         insert into public.calendar_service_professionals (organization_id, event_type_id, user_id)
           values ('${ORG}', '${tipo}', '${DONO}');
         insert into public.attendant_availability (organization_id, user_id, is_available, schedule)
           values ('${ORG}', '${DONO}', true,
                   '{"timezone":"America/Sao_Paulo","windows":[{"dow":2,"start":"08:00","end":"20:00"}]}'::jsonb)
           on conflict (organization_id, user_id) do update set is_available = true, schedule = excluded.schedule;
         insert into public.contacts (id, organization_id, display_name)
           values ('${c1}', '${ORG}', 'Participante 1'), ('${c2}', '${ORG}', 'Participante 2');`);
    const reservar = (contato: string) =>
      tentar(`select public.fn_calendar_service_book('${ORG}', '{"type":"user","id":"${DONO}"}'::jsonb,
                jsonb_build_object('event_type_id', '${tipo}', 'starts_at', '${AULA}', 'contact_id', '${contato}',
                                   'operation_key', gen_random_uuid()::text, 'owner_user_id', '${DONO}'));`);

    const p1 = await reservar(c1);
    const p2 = await reservar(c2);
    expect(p1.ok, p1.saida).toBe(true);
    expect(p2.ok, p2.saida).toBe(true);
    // Sem o mesmo dono nas duas linhas o caso não prova nada: dono nulo nunca entra na regra.
    expect(
      sql(`select count(*) from public.calendar_appointments
            where organization_id = '${ORG}' and event_type_id = '${tipo}' and owner_user_id = '${DONO}'
              and status in ('pending', 'confirmed');`),
    ).toBe("2");

    const porCima = await tentar(insere(DONO, `${DIA_DA_AULA} 17:20+00`, `${DIA_DA_AULA} 17:50+00`));
    expect(porCima.ok).toBe(false);
    expect(porCima.saida).toMatch(/professional_unavailable/);
  });

  it("MEDIÇÃO (Review Focus 2): compromisso COMUM por cima de um bloqueio do profissional é ACEITO pelo principal", async () => {
    // Não é desejo, é o comportamento medido da 1.129: o bloqueio (`calendar_service_blocks`) só é
    // conferido na reserva de SERVIÇO (`fn_calendar_service_check`), e sem Google publicado ele nem
    // projeta linha na agenda. Fica escrito para o dono decidir; se o principal passar a recusar,
    // este caso fica vermelho e avisa.
    sql(`insert into public.user_organizations (organization_id, user_id, role, accepted_at)
           values ('${ORG}', '${DONO}', 'manager', now()) on conflict do nothing;`);
    const bloqueio = await tentar(
      `select public.fn_calendar_service_block('${ORG}', '{"type":"user","id":"${DONO}"}'::jsonb,
         jsonb_build_object('operation_key', gen_random_uuid()::text, 'scope_kind', 'professional',
                            'owner_user_id', '${DONO}', 'starts_at', '2030-01-30 14:00+00',
                            'ends_at', '2030-01-30 15:00+00', 'reason', 'Bloqueio de teste'));`,
    );
    expect(bloqueio.ok, bloqueio.saida).toBe(true);
    const comum = await tentar(insere(DONO, "2030-01-30 14:30+00", "2030-01-30 15:00+00"));
    expect(comum.ok, comum.saida).toBe(true);
  });

  it("a extensão btree_gist mora em `extensions`, e `public` não ganha função dela", () => {
    expect(sql(`select extnamespace::regnamespace::text from pg_extension where extname = 'btree_gist';`)).toBe(
      "extensions",
    );
    const funcoesDaExtensaoEm = (schema: string) =>
      sql(`select count(*) from pg_proc p
             join pg_depend d on d.objid = p.oid and d.classid = 'pg_proc'::regclass and d.deptype = 'e'
             join pg_extension e on e.oid = d.refobjid
            where e.extname = 'btree_gist' and p.pronamespace = '${schema}'::regnamespace;`);
    // Função criada em `public` depois do varrimento de `anon` nasce com EXECUTE por default
    // privileges e viraria RPC alcançável pela anon key. O controle ao lado impede que "zero em
    // public" valha por a extensão não ter função nenhuma.
    expect(funcoesDaExtensaoEm("public")).toBe("0");
    expect(Number(funcoesDaExtensaoEm("extensions"))).toBeGreaterThan(0);
  });

  it("duas aplicações simultâneas: quem chega segundo ao `add constraint` já criado segue, não derruba (42P07)", () => {
    const migration = readFileSync(MIGRATION, "utf8");
    // Cega a consulta ao catálogo: ela é o que, SEM concorrência, impede a segunda aplicação de
    // chegar ao `add constraint`. Com a regra já criada, isto reproduz o instante em que a consulta
    // devolveu "não existe" e outra sessão criou a regra antes do `alter table`.
    const consulta = "c.conname = 'calendar_appointments_sem_sobreposicao'";
    const semAConsulta = migration.replace(consulta, "c.conname = 'regra_que_nao_existe'");
    expect(semAConsulta, "o instrumento não achou a consulta ao catálogo para cegar").not.toBe(migration);
    // Controle: sem a guarda, re-adicionar a restrição de exclusão derruba — e com o SQLSTATE 42P07
    // (`duplicate_table`, o índice que sustenta a restrição), não o 42710 de uma CHECK repetida.
    const cru = `do $$ begin
      alter table public.calendar_appointments add constraint calendar_appointments_sem_sobreposicao
        exclude using gist (organization_id with =, owner_user_id with =, tstzrange(starts_at, ends_at, '[)') with &&)
        where (owner_user_id is not null and status not in ('cancelled', 'no_show') and not service_block
               and coalesce(service_booking_mode, 'individual') = 'individual');
    exception when others then raise exception 'SQLSTATE_%', sqlstate; end $$;`;
    expect(() => sql(cru)).toThrow(/SQLSTATE_42P07/);
    expect(() => sql(semAConsulta)).not.toThrow();
    expect(sql(`select count(*) from pg_constraint where conname = 'calendar_appointments_sem_sobreposicao';`)).toBe("1");
  });

  it("banco com a regra ANTIGA (0659, sem exceção para turma) ganha a nova, e reaplicar não recria", () => {
    const migration = readFileSync(MIGRATION, "utf8");
    const definicao = () =>
      sql(`select pg_get_constraintdef(oid) from pg_constraint where conname = 'calendar_appointments_sem_sobreposicao';`);
    const oid = () => sql(`select oid from pg_constraint where conname = 'calendar_appointments_sem_sobreposicao';`);

    // A regra antiga não nasce sobre as turmas e bloqueios dos casos acima: é o próprio defeito.
    sql(`delete from public.calendar_appointments
          where organization_id = '${ORG}' and (service_block or service_booking_mode is not null);
         alter table public.calendar_appointments drop constraint calendar_appointments_sem_sobreposicao;
         alter table public.calendar_appointments add constraint calendar_appointments_sem_sobreposicao
           exclude using gist (organization_id with =, owner_user_id with =, tstzrange(starts_at, ends_at, '[)') with &&)
           where (owner_user_id is not null and status not in ('cancelled', 'no_show'));`);
    expect(definicao()).not.toMatch(/service_booking_mode/);

    sql(migration);
    expect(definicao()).toMatch(/service_booking_mode/);
    expect(definicao()).toMatch(/service_block/);

    const antes = oid();
    sql(migration);
    expect(oid()).toBe(antes);
  });

  // ⚠️ ESTE CASO TEM DE SER O ÚLTIMO: ele derruba a restrição e a recria.
  it("banco com sobreposição JÁ GRAVADA não quebra a migration, e a regra só nasce depois da limpeza", () => {
    const migration = readFileSync(MIGRATION, "utf8");
    const existe = () =>
      sql(`select count(*) from pg_constraint where conname = 'calendar_appointments_sem_sobreposicao';`);

    sql(`alter table public.calendar_appointments drop constraint calendar_appointments_sem_sobreposicao;`);
    sql(insere(DONO, "2030-02-01 13:00+00", "2030-02-01 14:00+00"));
    sql(insere(DONO, "2030-02-01 13:30+00", "2030-02-01 14:30+00"));

    // Re-aplicar com dados sujos: não lança (ON_ERROR_STOP está ligado) e NÃO cria a regra.
    expect(() => sql(migration)).not.toThrow();
    expect(existe()).toBe("0");

    // Limpou a sobreposição: a próxima aplicação cria a regra.
    sql(`delete from public.calendar_appointments
          where organization_id = '${ORG}' and owner_user_id = '${DONO}' and starts_at = '2030-02-01 13:30+00';`);
    sql(migration);
    expect(existe()).toBe("1");
  });
});
