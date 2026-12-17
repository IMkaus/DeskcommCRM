/**
 * F2.7 — o consumidor que importa, fora da resposta do webhook, cada conversa do
 * histórico do app WhatsApp Business. A organização vem da LINHA do evento,
 * nunca do payload; a sessão tem de ser da Meta e não arquivada.
 */
import { describe, expect, it, vi } from "vitest";

import type { EventRow } from "@/lib/event-log/dispatcher";
import {
  EVENTO_FIO_DO_HISTORICO,
  historicoDoAppHandler,
  tratarFioDoHistorico,
} from "@/lib/channels/meta/historico-do-app.handler";
import { CONSUMIDORES_DOS_CANAIS } from "@/lib/channels/consumidores";

const SESSAO = "11111111-1111-4111-8111-111111111111";

function linha(payload: unknown, org = "org-1"): EventRow {
  return {
    id: "ev-1",
    organization_id: org,
    event_type: EVENTO_FIO_DO_HISTORICO,
    entity_kind: "channel_session",
    entity_id: SESSAO,
    payload,
    attempts: 0,
    created_at: new Date().toISOString(),
  } as unknown as EventRow;
}

const payloadBom = {
  channel_session_id: SESSAO,
  display_phone: "+55 11 4000-0000",
  contato: "5511999990000",
  mensagens: [{ id: "wamid.1", from: "5511999990000", timestamp: 1_700_000_000, type: "text", body: "oi" }],
};

/** Admin falso: a consulta da sessão devolve `sessao` (ou o erro). */
function adminCom(sessao: { id: string } | null, erro: { message: string } | null = null) {
  const filtros: Array<[string, string, unknown]> = [];
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is"]) {
    q[m] = vi.fn((...a: unknown[]) => {
      if (m !== "select") filtros.push([m, String(a[0]), a[1]]);
      return q;
    });
  }
  q.maybeSingle = vi.fn(async () => ({ data: sessao, error: erro }));
  const admin = { from: vi.fn(() => q) };
  return { admin, filtros };
}

describe("tratarFioDoHistorico", () => {
  it("importa a conversa com a organização da linha do evento", async () => {
    const { admin, filtros } = adminCom({ id: SESSAO });
    const importar = vi.fn(async () => ({ status: "importada" as const, gravadas: 1, existentes: 0 }));
    const r = await tratarFioDoHistorico(linha(payloadBom), { admin: admin as never, importar });
    expect(r.status).toBe("ok");
    expect(importar).toHaveBeenCalledWith(admin, {
      organizationId: "org-1",
      channelSessionId: SESSAO,
      displayPhone: "+55 11 4000-0000",
      contato: "5511999990000",
      mensagens: payloadBom.mensagens,
    });
    expect(filtros).toContainEqual(["eq", "organization_id", "org-1"]);
    expect(filtros).toContainEqual(["eq", "id", SESSAO]);
    expect(filtros).toContainEqual(["eq", "provider", "meta_cloud"]);
  });

  it("payload inválido é descartado sem tentar de novo", async () => {
    const { admin } = adminCom({ id: SESSAO });
    const importar = vi.fn();
    const r = await tratarFioDoHistorico(linha({ channel_session_id: SESSAO, mensagens: "x" }), {
      admin: admin as never,
      importar,
    });
    expect(r.status).toBe("skipped");
    expect(importar).not.toHaveBeenCalled();
  });

  it("sessão de outra organização (ou apagada) não importa nada", async () => {
    const { admin } = adminCom(null);
    const importar = vi.fn();
    const r = await tratarFioDoHistorico(linha(payloadBom, "org-2"), { admin: admin as never, importar });
    expect(r.status).toBe("skipped");
    expect(r.detail).toBe("sessao_inexistente");
    expect(importar).not.toHaveBeenCalled();
  });

  it("banco fora na consulta da sessão vira erro (nova tentativa)", async () => {
    const { admin } = adminCom(null, { message: "timeout" });
    const r = await tratarFioDoHistorico(linha(payloadBom), { admin: admin as never, importar: vi.fn() });
    expect(r.status).toBe("error");
  });

  it("falha do importador vira erro (nova tentativa), nunca ok", async () => {
    const { admin } = adminCom({ id: SESSAO });
    const importar = vi.fn(async () => {
      throw new Error("insert: timeout");
    });
    const r = await tratarFioDoHistorico(linha(payloadBom), { admin: admin as never, importar });
    expect(r.status).toBe("error");
    expect(r.detail).toContain("insert: timeout");
  });

  it("conversa ignorada pelo importador (grupo, LGPD) fecha como skipped", async () => {
    const { admin } = adminCom({ id: SESSAO });
    const importar = vi.fn(async () => ({ status: "ignorada" as const, motivo: "titular_apagado" as const }));
    const r = await tratarFioDoHistorico(linha(payloadBom), { admin: admin as never, importar });
    expect(r.status).toBe("skipped");
    expect(r.detail).toBe("titular_apagado");
  });
});

describe("registro do consumidor", () => {
  it("consome meta.history_thread e está entre os consumidores dos canais", () => {
    expect(historicoDoAppHandler.events).toEqual([EVENTO_FIO_DO_HISTORICO]);
    expect(CONSUMIDORES_DOS_CANAIS).toContain(historicoDoAppHandler);
  });
});
