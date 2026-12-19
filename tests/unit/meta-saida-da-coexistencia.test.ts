import { createHmac } from "node:crypto";

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * F2.8 — SAÍDA DA COEXISTÊNCIA (`account_update`).
 *
 * Quando o cliente desconecta o número no app WhatsApp Business
 * (`PARTNER_REMOVED`) ou troca de aparelho / reinstala o app
 * (`ACCOUNT_OFFBOARDED`), a Cloud API para de enviar por aquele número. Sem
 * tratar o evento, a tela seguia "conectado" e a fila acumulava envio que não
 * sai. `ACCOUNT_RECONNECTED` desfaz: religa e fecha o aviso.
 *
 * O que se prova aqui é o que se erra com facilidade: derrubar a sessão de
 * OUTRO número da mesma conta, abrir o aviso duas vezes na reentrega, a
 * varredura de 5 em 5 minutos religar o que o evento derrubou, e o religamento
 * ressuscitar uma sessão que caiu por outro motivo.
 */

const ESTADO = vi.hoisted(() => ({
  banco: null as unknown,
  sincronizar: [] as unknown[][],
  aplicar: [] as unknown[][],
  desfechoDoAplicar: "conta_fora_do_ar" as string,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ESTADO.banco,
}));
vi.mock("@/lib/channels/health", async (original) => ({
  ...(await original<typeof Health>()),
  sincronizarSaudeDaConexao: vi.fn(async (...args: unknown[]) => {
    ESTADO.sincronizar.push(args);
    return "aviso_aberto";
  }),
}));

import type * as Health from "@/lib/channels/health";
import type * as Session from "@/lib/channels/meta/session";
import type * as Saida from "@/lib/channels/meta/saida-da-coexistencia";
import { avisoDaConexao, sincronizarSaudeDaConexao } from "@/lib/channels/health";
import { parseMetaWebhook, type MetaWebhookEnvelope } from "@/lib/channels/meta/webhook";
import {
  aplicarSaidaDaCoexistencia,
  CONTA_REENTREGAR,
  foraDoArPelaConta,
} from "@/lib/channels/meta/saida-da-coexistencia";

const ORG = "org-1";

interface Linha {
  id: string;
  organization_id: string;
  provider: string;
  meta_waba_id: string;
  phone_number: string | null;
  display_name: string | null;
  status: string;
  status_reason: string | null;
  archived_at: string | null;
}

function bancoFalso(linhas: Linha[], opcoes: { falharLeitura?: boolean } = {}) {
  const updates: { patch: Record<string, unknown>; filtros: [string, unknown][] }[] = [];
  const from = (tabela: string) => {
    const filtros: [string, unknown][] = [];
    let patch: Record<string, unknown> | null = null;
    const q: Record<string, unknown> = {};
    const casam = () =>
      linhas.filter((l) =>
        filtros.every(([c, v]) => (v === null ? (l as never)[c] === null : (l as never)[c] === v)),
      );
    Object.assign(q, {
      select: () => q,
      update: (p: Record<string, unknown>) => {
        patch = p;
        return q;
      },
      eq: (c: string, v: unknown) => {
        filtros.push([c, v]);
        return q;
      },
      is: (c: string, v: unknown) => {
        filtros.push([c, v]);
        return q;
      },
      then: (ok: (r: unknown) => unknown) => {
        if (tabela !== "channel_sessions") return ok({ data: [], error: null });
        if (patch) {
          updates.push({ patch, filtros: [...filtros] });
          for (const l of casam()) Object.assign(l, patch);
          return ok({ data: null, error: null });
        }
        if (opcoes.falharLeitura) return ok({ data: null, error: { message: "banco fora" } });
        return ok({ data: casam().map((l) => ({ ...l })), error: null });
      },
    });
    return q;
  };
  return { banco: { from }, updates };
}

function sessao(extra: Partial<Linha> = {}): Linha {
  return {
    id: "sess-a",
    organization_id: ORG,
    provider: "meta_cloud",
    meta_waba_id: "WABA",
    phone_number: "+5511999990001",
    display_name: "Comercial",
    status: "WORKING",
    status_reason: null,
    archived_at: null,
    ...extra,
  };
}

const alvo = (sessaoDoToken = "sess-a") => ({ organizationId: ORG, wabaId: "WABA", sessaoDoToken });

beforeEach(() => {
  ESTADO.sincronizar = [];
  ESTADO.aplicar = [];
});

// ---------------------------------------------------------------------------

describe("parseMetaWebhook — account_update", () => {
  const envelope = (value: Record<string, unknown>): MetaWebhookEnvelope => ({
    object: "whatsapp_business_account",
    entry: [{ id: "WABA", changes: [{ field: "account_update", value }] }],
  });

  it.each(["PARTNER_REMOVED", "ACCOUNT_OFFBOARDED", "ACCOUNT_RECONNECTED"])(
    "%s vira evento da conta, com o número quando vem",
    (evento) => {
      const eventos = parseMetaWebhook(envelope({ event: evento, phone_number: "5511999990001" }));
      expect(eventos).toEqual([
        { kind: "account_update", wabaId: "WABA", evento, phoneNumber: "5511999990001" },
      ]);
    },
  );

  it("sem número no corpo, o evento segue com phoneNumber null", () => {
    expect(parseMetaWebhook(envelope({ event: "PARTNER_REMOVED" }))).toEqual([
      { kind: "account_update", wabaId: "WABA", evento: "PARTNER_REMOVED", phoneNumber: null },
    ]);
  });

  it("outro evento de conta é ignorado, não vira erro", () => {
    expect(parseMetaWebhook(envelope({ event: "VERIFIED_ACCOUNT" }))).toEqual([]);
    expect(parseMetaWebhook(envelope({}))).toEqual([]);
  });

  it("o que cai fora deixa rastro: o evento ignorado e o corpo sem evento ficam no log", async () => {
    const { logger } = await import("@/lib/logger");
    const info = vi.spyOn(logger, "info").mockImplementation(() => {});
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    parseMetaWebhook(envelope({ event: "VERIFIED_ACCOUNT" }));
    parseMetaWebhook(envelope({ outra: "coisa" }));
    expect(info).toHaveBeenCalledWith("meta.account_update.ignorado", { evento: "VERIFIED_ACCOUNT" });
    expect(warn).toHaveBeenCalledWith("meta.account_update.sem_evento", { chaves: ["outra"] });
    info.mockRestore();
    warn.mockRestore();
  });

  it("pedaço do histórico sem fios nem recusa deixa rastro no log", async () => {
    const { logger } = await import("@/lib/logger");
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const eventos = parseMetaWebhook({
      object: "whatsapp_business_account",
      entry: [{ id: "WABA", changes: [{ field: "history", value: { history: [{ formato: "novo" }] } }] }],
    } as MetaWebhookEnvelope);
    expect(eventos).toEqual([]);
    expect(warn).toHaveBeenCalledWith("meta.history.pedaco_sem_fios", { chaves: ["formato"] });
    warn.mockRestore();
  });
});

describe("o aviso da Central diz o que aconteceu e o que fazer", () => {
  it("PARTNER_REMOVED fala do app e do botão de reconectar, como crítico", () => {
    const aviso = avisoDaConexao(
      { reachable: true, status: "FAILED", detail: "meta_conta:PARTNER_REMOVED" },
      "Comercial",
    );
    expect(aviso?.severity).toBe("critical");
    expect(aviso?.title).toContain("Comercial");
    expect(aviso?.body).toMatch(/WhatsApp Business/);
    expect(aviso?.body).toMatch(/Conectar com o Facebook/);
    expect(aviso?.episodio).toBe("META_CONTA_PARTNER_REMOVED");
  });

  it("ACCOUNT_OFFBOARDED tem episódio próprio", () => {
    const aviso = avisoDaConexao(
      { reachable: true, status: "FAILED", detail: "meta_conta:ACCOUNT_OFFBOARDED" },
      "Comercial",
    );
    expect(aviso?.episodio).toBe("META_CONTA_ACCOUNT_OFFBOARDED");
    expect(aviso?.body).toMatch(/aparelho|celular/);
  });
});

describe("aplicarSaidaDaCoexistencia", () => {
  it("PARTNER_REMOVED derruba a sessão com motivo e abre o aviso pelo empurrão", async () => {
    const linhas = [sessao()];
    const { banco, updates } = bancoFalso(linhas);
    const desfecho = await aplicarSaidaDaCoexistencia(banco as never, alvo(), {
      evento: "PARTNER_REMOVED",
      phoneNumber: "5511999990001",
    });
    expect(desfecho).toBe("conta_fora_do_ar");
    expect(linhas[0]).toMatchObject({ status: "FAILED", status_reason: "meta_conta:PARTNER_REMOVED" });
    // A escrita casa a organização além do id: service role não confia no id sozinho.
    expect(updates[0]!.filtros).toEqual(
      expect.arrayContaining([
        ["id", "sess-a"],
        ["organization_id", ORG],
      ]),
    );
    expect(ESTADO.sincronizar).toHaveLength(1);
    const [, sess, saude, apelido, origem] = ESTADO.sincronizar[0]!;
    expect(sess).toMatchObject({ id: "sess-a", organization_id: ORG, status: "FAILED" });
    expect(saude).toMatchObject({ reachable: true, status: "FAILED", detail: "meta_conta:PARTNER_REMOVED" });
    expect(apelido).toBe("Comercial");
    expect(origem).toBe("empurrao");
  });

  it.each(["PARTNER_REMOVED", "ACCOUNT_OFFBOARDED"] as const)("a reentrega de %s não escreve de novo", async (evento) => {
    const linhas = [sessao({ status: "FAILED", status_reason: `meta_conta:${evento}` })];
    const { banco, updates } = bancoFalso(linhas);
    await aplicarSaidaDaCoexistencia(banco as never, alvo(), {
      evento,
      phoneNumber: "5511999990001",
    });
    expect(updates).toHaveLength(0);
  });

  it("o número do evento escolhe a sessão certa entre as da mesma conta", async () => {
    const linhas = [
      sessao(),
      sessao({ id: "sess-b", phone_number: "+5511999990002", display_name: "Suporte" }),
    ];
    const { banco } = bancoFalso(linhas);
    await aplicarSaidaDaCoexistencia(banco as never, alvo("sess-a"), {
      evento: "ACCOUNT_OFFBOARDED",
      phoneNumber: "+55 11 99999-0002",
    });
    expect(linhas[0]!.status).toBe("WORKING");
    expect(linhas[1]).toMatchObject({ status: "FAILED", status_reason: "meta_conta:ACCOUNT_OFFBOARDED" });
  });

  it("número que não é de nenhuma sessão desta organização não derruba nada", async () => {
    const linhas = [sessao()];
    const { banco, updates } = bancoFalso(linhas);
    const desfecho = await aplicarSaidaDaCoexistencia(banco as never, alvo(), {
      evento: "PARTNER_REMOVED",
      phoneNumber: "5521988887777",
    });
    expect(desfecho).toBe("conta_sem_sessao");
    expect(updates).toHaveLength(0);
    expect(ESTADO.sincronizar).toHaveLength(0);
  });

  it("sem número no evento e com duas sessões na conta, não chuta", async () => {
    const linhas = [sessao(), sessao({ id: "sess-b", phone_number: "+5511999990002" })];
    const { banco, updates } = bancoFalso(linhas);
    const desfecho = await aplicarSaidaDaCoexistencia(banco as never, alvo(), {
      evento: "PARTNER_REMOVED",
      phoneNumber: null,
    });
    expect(desfecho).toBe("conta_sem_sessao");
    expect(updates).toHaveLength(0);
  });

  it("sem número no evento e uma sessão só na conta, ela é a sessão", async () => {
    const linhas = [sessao()];
    const { banco } = bancoFalso(linhas);
    const desfecho = await aplicarSaidaDaCoexistencia(banco as never, alvo(), {
      evento: "PARTNER_REMOVED",
      phoneNumber: null,
    });
    expect(desfecho).toBe("conta_fora_do_ar");
    expect(linhas[0]!.status).toBe("FAILED");
  });

  it("sessão de outra organização na mesma conta nunca é alcançada", async () => {
    const linhas = [sessao({ id: "sess-x", organization_id: "org-2" })];
    const { banco, updates } = bancoFalso(linhas);
    const desfecho = await aplicarSaidaDaCoexistencia(banco as never, alvo(), {
      evento: "PARTNER_REMOVED",
      phoneNumber: "5511999990001",
    });
    expect(desfecho).toBe("conta_sem_sessao");
    expect(updates).toHaveLength(0);
  });

  it("ACCOUNT_RECONNECTED religa o que o evento derrubou e fecha pelo empurrão", async () => {
    const linhas = [sessao({ status: "FAILED", status_reason: "meta_conta:ACCOUNT_OFFBOARDED" })];
    const { banco } = bancoFalso(linhas);
    const desfecho = await aplicarSaidaDaCoexistencia(banco as never, alvo(), {
      evento: "ACCOUNT_RECONNECTED",
      phoneNumber: "5511999990001",
    });
    expect(desfecho).toBe("conta_religada");
    expect(linhas[0]).toMatchObject({ status: "WORKING", status_reason: null });
    const [, sess, saude, , origem] = ESTADO.sincronizar[0]!;
    expect(sess).toMatchObject({ status: "WORKING", status_reason: null });
    expect(saude).toMatchObject({ reachable: true, status: "WORKING" });
    expect(origem).toBe("empurrao");
  });

  it("ACCOUNT_RECONNECTED não ressuscita sessão que caiu por outro motivo", async () => {
    const linhas = [sessao({ status: "FAILED", status_reason: null })];
    const { banco, updates } = bancoFalso(linhas);
    const desfecho = await aplicarSaidaDaCoexistencia(banco as never, alvo(), {
      evento: "ACCOUNT_RECONNECTED",
      phoneNumber: "5511999990001",
    });
    expect(desfecho).toBe("conta_sem_mudanca");
    expect(updates).toHaveLength(0);
    expect(linhas[0]!.status).toBe("FAILED");
  });

  it("ACCOUNT_RECONNECTED não religa o número cujo parceiro foi REMOVIDO", async () => {
    // PARTNER_REMOVED é o cliente desconectando a Scalium no app: voltar exige
    // conectar de novo pelo botão. O RECONNECTED é da troca de aparelho (OFFBOARDED).
    const linhas = [sessao({ status: "FAILED", status_reason: "meta_conta:PARTNER_REMOVED" })];
    const { banco, updates } = bancoFalso(linhas);
    const desfecho = await aplicarSaidaDaCoexistencia(banco as never, alvo(), {
      evento: "ACCOUNT_RECONNECTED",
      phoneNumber: "5511999990001",
    });
    expect(desfecho).toBe("conta_sem_mudanca");
    expect(updates).toHaveLength(0);
    expect(linhas[0]!.status).toBe("FAILED");
  });

  it("ACCOUNT_RECONNECTED repetido não escreve a sessão, mas confere o aviso de novo", async () => {
    // A reentrega é o único caminho que repara um aviso que não fechou: a
    // varredura não fecha episódio aberto pelo empurrão. Conferir de novo é
    // idempotente (sem episódio aberto, `sincronizarSaudeDaConexao` não faz nada).
    const linhas = [sessao()];
    const { banco, updates } = bancoFalso(linhas);
    expect(
      await aplicarSaidaDaCoexistencia(banco as never, alvo(), {
        evento: "ACCOUNT_RECONNECTED",
        phoneNumber: "5511999990001",
      }),
    ).toBe("conta_sem_mudanca");
    expect(updates).toHaveLength(0);
    expect(ESTADO.sincronizar).toHaveLength(1);
    const [, sess, saude, , origem] = ESTADO.sincronizar[0]!;
    expect(sess).toMatchObject({ status: "WORKING", status_reason: null });
    expect(saude).toMatchObject({ reachable: true, status: "WORKING" });
    expect(origem).toBe("empurrao");
  });

  it("aviso que falhou ao fechar fecha na reentrega do RECONNECTED", async () => {
    const linhas = [sessao({ status: "FAILED", status_reason: "meta_conta:ACCOUNT_OFFBOARDED" })];
    const { banco } = bancoFalso(linhas);
    const sincronizar = vi.mocked(sincronizarSaudeDaConexao);
    sincronizar.mockImplementationOnce(async () => {
      throw new Error("banco caiu no meio");
    });
    await expect(
      aplicarSaidaDaCoexistencia(banco as never, alvo(), {
        evento: "ACCOUNT_RECONNECTED",
        phoneNumber: "5511999990001",
      }),
    ).rejects.toThrow("banco caiu no meio");
    // A sessão já ficou de pé; a reentrega da Meta tem de chegar ao aviso.
    expect(linhas[0]).toMatchObject({ status: "WORKING", status_reason: null });
    await aplicarSaidaDaCoexistencia(banco as never, alvo(), {
      evento: "ACCOUNT_RECONNECTED",
      phoneNumber: "5511999990001",
    });
    expect(ESTADO.sincronizar.at(-1)![4]).toBe("empurrao");
  });

  it("ACCOUNT_RECONNECTED só religa se o motivo ainda é a troca de aparelho", async () => {
    // A atualização carrega o motivo lido: se outra causa derrubou a sessão
    // entre a leitura e a escrita, ela não é sobrescrita com WORKING.
    const linhas = [sessao({ status: "FAILED", status_reason: "meta_conta:ACCOUNT_OFFBOARDED" })];
    const { banco, updates } = bancoFalso(linhas);
    await aplicarSaidaDaCoexistencia(banco as never, alvo(), {
      evento: "ACCOUNT_RECONNECTED",
      phoneNumber: "5511999990001",
    });
    expect(updates[0]!.filtros).toContainEqual(["status_reason", "meta_conta:ACCOUNT_OFFBOARDED"]);
  });

  it("banco fora pede reentrega em vez de perder o evento", async () => {
    const { banco } = bancoFalso([sessao()], { falharLeitura: true });
    const desfecho = await aplicarSaidaDaCoexistencia(banco as never, alvo(), {
      evento: "PARTNER_REMOVED",
      phoneNumber: "5511999990001",
    });
    expect(desfecho).toBe(CONTA_REENTREGAR);
  });
});

describe("a varredura não mexe no que o evento derrubou", () => {
  it("o motivo da saída marca a sessão como fora do ar pela conta", () => {
    expect(foraDoArPelaConta("meta_conta:ACCOUNT_OFFBOARDED")).toBe(true);
    expect(foraDoArPelaConta("meta_conta:PARTNER_REMOVED")).toBe(true);
  });
  it("qualquer outro motivo segue como antes", () => {
    expect(foraDoArPelaConta(null)).toBe(false);
    expect(foraDoArPelaConta(undefined)).toBe(false);
    expect(foraDoArPelaConta("nao_recebe")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// A rota: o evento chega pelo token e vai para a organização do TOKEN.
// ---------------------------------------------------------------------------

describe("rota do webhook oficial", () => {
  const SEGREDO = "segredo_do_app";

  it("entrega o account_update à organização da sessão do token", async () => {
    vi.resetModules();
    vi.doMock("@/lib/channels/meta/session", async (original) => ({
      ...(await original<typeof Session>()),
      metaSessionByWebhookToken: vi.fn(async () => ({
        id: "sess-a",
        organizationId: ORG,
        wabaId: "WABA",
        phoneNumberId: "PNID",
      })),
    }));
    vi.doMock("@/lib/channels/meta/app", () => ({
      appDaMeta: vi.fn(async () => ({ appSecret: SEGREDO, verifyToken: "v" })),
    }));
    vi.doMock("@/lib/channels/meta/saida-da-coexistencia", async (original) => ({
      ...(await original<typeof Saida>()),
      aplicarSaidaDaCoexistencia: vi.fn(async (...args: unknown[]) => {
        ESTADO.aplicar.push(args);
        return ESTADO.desfechoDoAplicar;
      }),
    }));
    ESTADO.banco = bancoFalso([]).banco;
    const { POST } = await import("@/app/api/v1/webhooks/meta/[token]/route");

    const entregar = async (wabaDoCorpo: string) => {
      const corpo = JSON.stringify({
        object: "whatsapp_business_account",
        entry: [
          {
            id: wabaDoCorpo,
            changes: [{ field: "account_update", value: { event: "PARTNER_REMOVED", phone_number: "5511999990001" } }],
          },
        ],
      });
      const assinatura = createHmac("sha256", SEGREDO).update(corpo, "utf8").digest("hex");
      const r = await POST(
        new NextRequest("http://localhost/api/v1/webhooks/meta/token-do-teste", {
          method: "POST",
          body: corpo,
          headers: { "x-hub-signature-256": `sha256=${assinatura}` },
        }),
        { params: Promise.resolve({ token: "token-do-teste" }) } as never,
      );
      return r.status;
    };

    ESTADO.desfechoDoAplicar = "conta_fora_do_ar";
    expect(await entregar("WABA")).toBe(200);
    expect(ESTADO.aplicar).toHaveLength(1);
    expect(ESTADO.aplicar[0]![1]).toEqual({ organizationId: ORG, wabaId: "WABA", sessaoDoToken: "sess-a" });
    expect(ESTADO.aplicar[0]![2]).toEqual({ evento: "PARTNER_REMOVED", phoneNumber: "5511999990001" });

    // Evento de outra conta não chega a ser aplicado.
    ESTADO.aplicar = [];
    expect(await entregar("OUTRA_WABA")).toBe(200);
    expect(ESTADO.aplicar).toHaveLength(0);

    // Banco fora: a Meta precisa reentregar.
    ESTADO.desfechoDoAplicar = CONTA_REENTREGAR;
    expect(await entregar("WABA")).toBe(503);
  });
});
