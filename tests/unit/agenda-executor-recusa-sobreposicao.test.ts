// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import { reconcileAppointment } from "@/lib/agenda/google/sync-executor";
import { checkpoint, localProjection } from "@/lib/agenda/google/sync-model";
import { appointmentSnapshotSchema } from "@/lib/agenda/google/sync-store";

/**
 * O EXECUTOR DA SINCRONIZAÇÃO NÃO REPETE PARA SEMPRE UMA MUDANÇA QUE A AGENDA RECUSA.
 *
 * O atendente arrastou o evento no Google por cima de outro compromisso dele. O executor tenta
 * aplicar essa mudança (`commit` com `apply_remote`) e o BANCO recusa pela restrição de
 * sobreposição (migration 0659, `23P01`). Sem o desvio em `commit`, o erro subia, a rodada contava
 * `failed` e repetia a mesma falha a cada ciclo, sem avisar ninguém. Com o desvio, a rodada grava o
 * conflito `overlap`, e a rodada seguinte, vendo o mesmo conflito, não tenta de novo.
 *
 * Aqui o executor REAL roda contra um `db` que só tem `rpc` (a ponte para `fn_google_appointment`)
 * e um Google falso. O banco de verdade fica com `tests/invariants/agenda-google-reconciliacao.test.ts`.
 */
const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const ATENDENTE = "bbbbbbbb-0000-4000-8000-00000000000b";
const CONEXAO = "cccccccc-0000-4000-8000-00000000000c";
const POSSE = "dddddddd-0000-4000-8000-00000000000d";
const AGENDAMENTO = "ffffffff-0000-4000-8000-00000000000f";
const EVENTO = "evento-do-google";
const CALENDARIO = "destino";

type Erro = { code: string; message: string };

const RECUSA_DA_RESTRICAO: Erro = {
  code: "23P01",
  message: 'conflicting key value violates exclusion constraint "calendar_appointments_sem_sobreposicao"',
};
const ERRO_QUALQUER: Erro = { code: "XX000", message: "boom" };

type Resultado = Record<string, unknown>;
type Chamada = { acao: string; resultado: Resultado | undefined };

/** O compromisso como o claim o devolve: publicado, em dia com o Google, sem conflito nem escrita pendente. */
function compromissoPublicado(sobrescreve: Record<string, unknown> = {}) {
  const cru = {
    id: AGENDAMENTO,
    organization_id: ORG,
    owner_user_id: ATENDENTE,
    contact_id: null,
    title: "Consulta",
    description: null,
    starts_at: "2030-01-10T10:00:00.000Z",
    ends_at: "2030-01-10T11:00:00.000Z",
    time_zone: "America/Sao_Paulo",
    status: "confirmed",
    location_kind: "in_person",
    location_details: null,
    guest_email: null,
    revision: "1",
    google_local_revision: "1",
    google_synced_local_revision: "1",
    google_connection_id: CONEXAO,
    google_calendar_id: CALENDARIO,
    google_event_id: EVENTO,
    google_etag: '"v1"',
    google_base_projection: null,
    google_conflict: null,
    google_pending_write: null,
    claim: { token: POSSE, epoch: "1", lease_until: "2030-01-01T00:00:00.000Z" },
  };
  const local = localProjection(appointmentSnapshotSchema.parse(cru));
  return appointmentSnapshotSchema.parse({
    ...cru,
    google_base_projection: checkpoint(null, local, local, [], true),
    ...sobrescreve,
  });
}

/** O evento do Google depois de o atendente movê-lo duas horas adiante: só o horário mudou. */
const EVENTO_MOVIDO = {
  id: EVENTO,
  etag: '"v2"',
  status: "confirmed",
  summary: "Consulta",
  start: { dateTime: "2030-01-10T12:00:00.000Z", timeZone: "America/Sao_Paulo" },
  end: { dateTime: "2030-01-10T13:00:00.000Z", timeZone: "America/Sao_Paulo" },
  extendedProperties: {
    private: { deskcomm_org: ORG, deskcomm_appointment: AGENDAMENTO },
  },
};

type Cenario = {
  /** Qual `commit` o banco recusa, e com qual erro. Sem isto o banco aceita tudo. */
  recusa?: { quando: (resultado: Resultado) => boolean; erro: Erro };
  compromisso?: ReturnType<typeof compromissoPublicado>;
};

function cenario({ recusa, compromisso = compromissoPublicado() }: Cenario = {}) {
  let estado = compromisso;
  const chamadas: Chamada[] = [];
  const db = {
    rpc: async (_nome: string, args: { p_action: string; p_args?: { result?: Resultado } }) => {
      const resultado = args.p_args?.result;
      chamadas.push({ acao: args.p_action, resultado });
      if (args.p_action === "commit") {
        if (resultado && recusa?.quando(resultado)) return { data: null, error: recusa.erro };
        // O banco guarda o conflito que o executor mandou gravar (ou o limpa, com `conflict: null`).
        if (resultado && resultado.conflict !== undefined) {
          estado = appointmentSnapshotSchema.parse({ ...estado, google_conflict: resultado.conflict });
        }
        return { data: estado, error: null };
      }
      return { data: args.p_action === "claim" ? estado : null, error: null };
    },
  } as unknown as SupabaseClient;

  const transport = (async () =>
    new Response(JSON.stringify(EVENTO_MOVIDO), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;

  return {
    chamadas,
    estado: () => estado,
    roda: () => reconcileAppointment(db, ORG, AGENDAMENTO, { token: "token-de-teste", transport }),
  };
}

const commits = (chamadas: Chamada[]) =>
  chamadas.filter((c) => c.acao === "commit").map((c) => c.resultado ?? {});
const aplicaDoGoogle = (resultado: Resultado) => resultado.apply_remote === true;

describe("mudança do Google que o banco recusa por sobreposição", () => {
  const recusaAoAplicar = { quando: aplicaDoGoogle, erro: RECUSA_DA_RESTRICAO };

  it("a rodada termina 'processed', não 'failed'", async () => {
    const c = cenario({ recusa: recusaAoAplicar });

    expect(await c.roda()).toBe("processed");
    // Controle de que o cenário chegou onde devia: houve uma tentativa de aplicar a mudança.
    expect(commits(c.chamadas).filter(aplicaDoGoogle)).toHaveLength(1);
    expect(c.chamadas.some((x) => x.acao === "error")).toBe(false);
  });

  it("o commit seguinte grava o conflito 'overlap' com a versão do Google", async () => {
    const c = cenario({ recusa: recusaAoAplicar });
    await c.roda();

    const todos = commits(c.chamadas);
    const tentativa = todos.findIndex(aplicaDoGoogle);
    expect(tentativa).toBeGreaterThanOrEqual(0);
    const seguinte = todos[tentativa + 1];
    expect(seguinte).toBeDefined();
    expect(seguinte?.conflict).toMatchObject({
      reason: "overlap",
      remote: { starts_at: "2030-01-10T12:00:00.000Z", ends_at: "2030-01-10T13:00:00.000Z" },
      etag: '"v2"',
    });
    expect(c.estado().google_conflict?.reason).toBe("overlap");
  });

  it("a rodada seguinte não tenta aplicar de novo (sem laço)", async () => {
    const c = cenario({ recusa: recusaAoAplicar });
    await c.roda();
    const antes = c.chamadas.length;

    expect(await c.roda()).toBe("processed");

    const daSegunda = commits(c.chamadas.slice(antes));
    expect(daSegunda.filter(aplicaDoGoogle)).toHaveLength(0);
    expect(c.chamadas.slice(antes).some((x) => x.acao === "error")).toBe(false);
  });

  it("controle: um erro que NÃO é de sobreposição segue derrubando a rodada", async () => {
    const c = cenario({ recusa: { quando: aplicaDoGoogle, erro: ERRO_QUALQUER } });

    expect(await c.roda()).toBe("failed");
    expect(commits(c.chamadas).some((r) => r.conflict !== undefined)).toBe(false);
    expect(c.chamadas.some((x) => x.acao === "error")).toBe(true);
  });
});

describe("o desvio vale só para o commit que aplica a mudança do Google", () => {
  it("um commit que não é 'apply_remote' recusado com 23P01 NÃO é engolido", async () => {
    // Sem evento publicado e já cancelado, a primeira coisa que o executor faz é `commit({ ack: true })`.
    // Esse commit só atualiza colunas `google_*`; um 23P01 ali não é "horário ocupado", é defeito.
    const c = cenario({
      compromisso: compromissoPublicado({ google_event_id: null, status: "cancelled" }),
      recusa: { quando: () => true, erro: RECUSA_DA_RESTRICAO },
    });

    expect(await c.roda()).toBe("failed");
    expect(commits(c.chamadas)).toHaveLength(1);
    expect(commits(c.chamadas)[0]).toEqual({ ack: true });
    expect(c.chamadas.some((x) => x.acao === "error")).toBe(true);
  });
});
