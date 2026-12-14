/**
 * O ENVIO ÓRFÃO NÃO PRENDE O NÚMERO.
 *
 * Medido em produção em 03/12/2026: um destinatário ficou em `sending` das 17:33
 * às 18:03 sem `message_id` e sem linha em `messages` — a execução morreu entre
 * a reserva e o insert da mensagem. A campanha mandou o resto até 17:46, ficou
 * sem pendentes e, sem poder concluir (há um `sending`), devolveu `aguardando`
 * e ocupou o número: a campanha seguinte do mesmo número não saiu por 17 min.
 */
import { describe, expect, it, vi } from "vitest";

import { destinoDoOrfao, resgatarEnviosOrfaos } from "./resgate";

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const AGORA = new Date("2026-12-03T21:20:00.000Z");

describe("o que fazer com um destinatário preso em `sending`", () => {
  it("sem mensagem nenhuma: nada saiu, volta para a fila", () => {
    expect(destinoDoOrfao({ attempt_count: 1 }, null)).toEqual({
      status: "pending",
      sending_at: null,
      next_attempt_at: null,
    });
  });

  it("sem mensagem pela 3ª vez: desiste, para não girar para sempre", () => {
    expect(destinoDoOrfao({ attempt_count: 3 }, null)).toEqual({
      status: "failed",
      sending_at: null,
      last_error_code: "envio_interrompido",
    });
  });

  it.each(["sent", "delivered", "read"])("mensagem %s: espelha o estado e a hora real do envio", (st) => {
    const m = { id: "m1", status: st, sent_at: "2026-12-03T20:33:10.000Z", delivered_at: null, read_at: null };
    expect(destinoDoOrfao({ attempt_count: 1 }, m)).toEqual({
      status: st,
      sent_at: "2026-12-03T20:33:10.000Z",
      delivered_at: null,
      read_at: null,
      message_id: "m1",
      sending_at: null,
    });
  });

  it("mensagem falhou: o destinatário falha com o motivo do envio", () => {
    const m = { id: "m1", status: "failed", sent_at: null, delivered_at: null, read_at: null };
    expect(destinoDoOrfao({ attempt_count: 1 }, m)).toEqual({
      status: "failed",
      message_id: "m1",
      sending_at: null,
      last_error_code: "send_failed",
    });
  });

  it.each(["queued", "sending"])("mensagem %s há mais de 10 min: falha, NUNCA volta à fila (poderia sair depois)", (st) => {
    const m = { id: "m1", status: st, sent_at: null, delivered_at: null, read_at: null };
    expect(destinoDoOrfao({ attempt_count: 1 }, m)).toEqual({
      status: "failed",
      message_id: "m1",
      sending_at: null,
      last_error_code: "envio_nao_confirmado",
    });
  });
});

/** Supabase falso: grava cada chamada e devolve o que o teste mandar por tabela. */
function fakeAdmin(dados: { orfaos: unknown[]; mensagens?: unknown[]; mudou?: unknown[] }) {
  const chamadas: { tabela: string; op: string; args: unknown[] }[] = [];
  const from = (tabela: string) => {
    const b: Record<string, unknown> = {};
    const reg = (op: string) => (...args: unknown[]) => (chamadas.push({ tabela, op, args }), b);
    let ehUpdate = false;
    for (const op of ["select", "eq", "neq", "lt", "order", "limit", "update"]) b[op] = reg(op);
    b.update = (...args: unknown[]) => ((ehUpdate = true), chamadas.push({ tabela, op: "update", args }), b);
    b.then = (ok: (v: unknown) => unknown) =>
      Promise.resolve({
        data: tabela === "messages" ? (dados.mensagens ?? []) : ehUpdate ? (dados.mudou ?? [{ id: "x" }]) : dados.orfaos,
        error: null,
      }).then(ok);
    return b;
  };
  return { admin: { from } as never, chamadas };
}

describe("a varredura", () => {
  it("só conta quem o update de fato mudou", async () => {
    const { admin } = fakeAdmin({
      orfaos: [{ id: "r1", organization_id: "o1", conversation_id: null, attempt_count: 1 }],
      mudou: [],
    });
    expect(await resgatarEnviosOrfaos(admin, AGORA)).toBe(0);
  });

  it("olha só quem está em `sending` há mais de 10 min", async () => {
    const { admin, chamadas } = fakeAdmin({ orfaos: [] });
    expect(await resgatarEnviosOrfaos(admin, AGORA)).toBe(0);
    expect(chamadas).toContainEqual({ tabela: "campaign_recipients", op: "eq", args: ["status", "sending"] });
    expect(chamadas).toContainEqual({
      tabela: "campaign_recipients",
      op: "lt",
      args: ["sending_at", "2026-12-03T21:10:00.000Z"],
    });
  });

  it("deixa a TRANSMISSÃO de fora, na consulta: lá `sending` é a espera pelo relatório do provedor", async () => {
    const { admin, chamadas } = fakeAdmin({ orfaos: [] });
    await resgatarEnviosOrfaos(admin, AGORA);
    const leitura = chamadas.filter((c) => c.tabela === "campaign_recipients" && c.op !== "update");
    expect(String(leitura.find((c) => c.op === "select")?.args[0])).toContain("campaigns!inner(velocidade)");
    expect(leitura).toContainEqual({ tabela: "campaign_recipients", op: "neq", args: ["campaigns.velocidade", "transmissao"] });
  });

  it("sem conversa gravada não consulta `messages`: a mensagem nunca existiu", async () => {
    const { admin, chamadas } = fakeAdmin({
      orfaos: [{ id: "r1", organization_id: "o1", conversation_id: null, attempt_count: 1 }],
    });
    expect(await resgatarEnviosOrfaos(admin, AGORA)).toBe(1);
    expect(chamadas.some((c) => c.tabela === "messages")).toBe(false);
    const upd = chamadas.find((c) => c.op === "update");
    expect(upd?.args[0]).toMatchObject({ status: "pending" });
    // Compare-and-set NO UPDATE (não na leitura): se o envio terminou ou a linha
    // foi reservada de novo nesse meio tempo, não escreve por cima.
    const depois = chamadas.slice(chamadas.findIndex((c) => c.op === "update")).map((c) => [c.op, ...c.args]);
    expect(depois).toContainEqual(["eq", "id", "r1"]);
    expect(depois).toContainEqual(["eq", "status", "sending"]);
    expect(depois).toContainEqual(["lt", "sending_at", "2026-12-03T21:10:00.000Z"]);
  });

  it("com conversa, procura a mensagem da org E da conversa daquele destinatário", async () => {
    const { admin, chamadas } = fakeAdmin({
      orfaos: [{ id: "r1", organization_id: "o1", conversation_id: "c1", attempt_count: 1 }],
      mensagens: [{ id: "m1", status: "delivered", sent_at: "2026-12-03T20:33:10.000Z", delivered_at: null, read_at: null }],
    });
    await resgatarEnviosOrfaos(admin, AGORA);
    const m = chamadas.filter((c) => c.tabela === "messages").map((c) => [c.op, ...c.args]);
    expect(m).toContainEqual(["eq", "organization_id", "o1"]);
    expect(m).toContainEqual(["eq", "conversation_id", "c1"]);
    expect(m).toContainEqual(["eq", "metadata->>campaign_recipient_id", "r1"]);
    expect(chamadas.find((c) => c.op === "update")?.args[0]).toMatchObject({ status: "delivered", message_id: "m1" });
  });
});
