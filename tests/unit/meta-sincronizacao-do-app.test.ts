import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * F2.7 — O PEDIDO DE CONTATOS E HISTÓRICO DO APP (coexistência).
 *
 * Depois de conectar um número que segue no app WhatsApp Business, a Meta só
 * aceita os dois pedidos (`smb_app_state_sync` e `history`) nas primeiras 24 h,
 * uma vez cada. O que se prova: o corpo exato do pedido, o estado gravado em
 * `metadata.meta_sync`, a nova tentativa só do que falhou, nada pedido de novo
 * depois de aceito, e o aviso na Central quando o prazo vence ou a empresa
 * recusa compartilhar o histórico.
 */

vi.mock("@/lib/channels/meta/credentials", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  resolveMetaCreds: vi.fn(async () => ({ token: "token-de-teste", source: "session" as const })),
}));
vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import { resolveMetaCreds } from "@/lib/channels/meta/credentials";
import {
  iniciarSincronizacaoDoApp,
  passosDaSincronizacao,
  PRAZO_DA_SINCRONIZACAO_MS,
  registrarRecusaDoHistorico,
  iniciarSincronizacaoDaConexao,
  sincronizarDadosDoApp,
  type MetaSync,
} from "@/lib/channels/meta/sincronizacao-do-app";

const ORG = "org-1";
const AGORA = new Date("2026-12-17T12:00:00.000Z");
const HA = (ms: number) => new Date(AGORA.getTime() - ms).toISOString();

interface Linha {
  id: string;
  organization_id: string;
  metadata: Record<string, unknown>;
}

function bancoFalso(linha: Linha, opcoes: { falharUpdate?: boolean } = {}) {
  const avisos: Record<string, unknown>[] = [];
  const updates: { patch: Record<string, unknown>; filtros: [string, unknown][] }[] = [];
  const from = (tabela: string) => {
    const filtros: [string, unknown][] = [];
    let patch: Record<string, unknown> | null = null;
    let inserindo: Record<string, unknown> | null = null;
    const q: Record<string, unknown> = {};
    Object.assign(q, {
      select: () => q,
      update: (p: Record<string, unknown>) => {
        patch = p;
        return q;
      },
      insert: (p: Record<string, unknown>) => {
        inserindo = p;
        return q;
      },
      eq: (c: string, v: unknown) => {
        filtros.push([c, v]);
        return q;
      },
      limit: () => q,
      maybeSingle: async () => {
        if (tabela === "channel_sessions") {
          const casa = filtros.every(([c, v]) => (linha as never)[c] === v);
          return { data: casa ? { display_name: "Comercial", ...linha } : null, error: null };
        }
        if (tabela === "agent_inbox_items") {
          const titulo = filtros.find(([c]) => c === "title")?.[1];
          return { data: avisos.find((a) => a.title === titulo) ? { id: "x" } : null, error: null };
        }
        return { data: null, error: null };
      },
      then: (ok: (r: unknown) => unknown) => {
        if (tabela === "channel_sessions" && patch && opcoes.falharUpdate) {
          return ok({ data: null, error: { message: "banco fora" } });
        }
        if (tabela === "channel_sessions" && patch) {
          updates.push({ patch, filtros: [...filtros] });
          if (filtros.every(([c, v]) => (linha as never)[c] === v)) Object.assign(linha, patch);
        }
        if (tabela === "agent_inbox_items" && inserindo) avisos.push(inserindo);
        return ok({ data: null, error: null });
      },
    });
    return q;
  };
  return { banco: { from }, avisos, updates };
}

function sessao(metaSync: MetaSync | null, extra: Record<string, unknown> = {}) {
  return {
    id: "sess-1",
    organization_id: ORG,
    meta_phone_number_id: "PNID",
    display_name: "Comercial",
    phone_number: "+5511999990001",
    metadata: { meta_coexistencia: true, ...(metaSync ? { meta_sync: metaSync } : {}), ...extra },
  };
}

const graphAceita = () =>
  vi.fn(async () => new Response(JSON.stringify({ messaging_product: "whatsapp", request_id: "REQ" }), { status: 200 }));

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("passosDaSincronizacao", () => {
  it("dentro das 24 h, pede o que falta e o que falhou; nunca o que foi aceito", () => {
    const sync: MetaSync = {
      onboarding_em: HA(60_000),
      smb_app_state_sync: { pedido_em: HA(30_000), estado: "pedido", erro: null },
      history: { pedido_em: HA(30_000), estado: "erro", erro: "timeout" },
    };
    expect(passosDaSincronizacao(sync, AGORA)).toEqual({ pedir: ["history"], vencer: [] });
    expect(passosDaSincronizacao({ onboarding_em: HA(1000) }, AGORA)).toEqual({
      pedir: ["smb_app_state_sync", "history"],
      vencer: [],
    });
  });

  it("depois das 24 h, o que não foi aceito vence; recusado e vencido ficam como estão", () => {
    const sync: MetaSync = {
      onboarding_em: HA(PRAZO_DA_SINCRONIZACAO_MS + 1000),
      smb_app_state_sync: { pedido_em: HA(1000), estado: "erro", erro: "x" },
      history: { pedido_em: HA(1000), estado: "recusado", erro: null },
    };
    expect(passosDaSincronizacao(sync, AGORA)).toEqual({ pedir: [], vencer: ["smb_app_state_sync"] });
    expect(
      passosDaSincronizacao(
        { onboarding_em: HA(PRAZO_DA_SINCRONIZACAO_MS * 2), smb_app_state_sync: { pedido_em: null, estado: "vencido", erro: null }, history: { pedido_em: null, estado: "vencido", erro: null } },
        AGORA,
      ),
    ).toEqual({ pedir: [], vencer: [] });
  });

  it("sem meta_sync ou com data ilegível, não faz nada", () => {
    expect(passosDaSincronizacao(null, AGORA)).toEqual({ pedir: [], vencer: [] });
    expect(passosDaSincronizacao({ onboarding_em: "ontem" }, AGORA)).toEqual({ pedir: [], vencer: [] });
  });
});

describe("iniciarSincronizacaoDoApp", () => {
  it("grava o começo e faz os dois pedidos, com o corpo que a Meta documenta", async () => {
    const s = sessao(null);
    const { banco } = bancoFalso({ id: s.id, organization_id: ORG, metadata: { ...s.metadata } });
    const fetchFalso = graphAceita();
    vi.stubGlobal("fetch", fetchFalso);

    const r = await iniciarSincronizacaoDoApp(banco as never, s, AGORA);

    expect(r).toMatchObject({ pedidos: 2, falhas: 0 });
    const corpos = fetchFalso.mock.calls.map((c) => {
      const [url, init] = c as unknown as [string, RequestInit];
      expect(url).toMatch(/\/PNID\/smb_app_data$/);
      expect((init.headers as Record<string, string>).Authorization).toBe("Bearer token-de-teste");
      return JSON.parse(String(init.body));
    });
    expect(corpos).toEqual([
      { messaging_product: "whatsapp", sync_type: "smb_app_state_sync" },
      { messaging_product: "whatsapp", sync_type: "history" },
    ]);
  });
});

describe("sincronizarDadosDoApp", () => {
  it("guarda pedido aceito e falha em metadata.meta_sync, sem perder o resto do metadata", async () => {
    const s = sessao({ onboarding_em: HA(1000) }, { ai_gate: "pre_go_live" });
    const linha = { id: s.id, organization_id: ORG, metadata: { ...s.metadata } };
    const { banco, updates } = bancoFalso(linha);
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ request_id: "REQ-1" }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "Invalid parameter" } }), { status: 400 })),
    );

    const r = await sincronizarDadosDoApp(banco as never, s, AGORA);

    expect(r).toMatchObject({ pedidos: 1, falhas: 1, vencidos: 0 });
    expect(updates[0]!.filtros).toEqual(expect.arrayContaining([["id", "sess-1"], ["organization_id", ORG]]));
    expect(linha.metadata).toMatchObject({
      ai_gate: "pre_go_live",
      meta_coexistencia: true,
      meta_sync: {
        onboarding_em: HA(1000),
        smb_app_state_sync: { estado: "pedido", request_id: "REQ-1", erro: null, pedido_em: AGORA.toISOString() },
        history: { estado: "erro", erro: "Invalid parameter", pedido_em: AGORA.toISOString() },
      },
    });
  });

  it("rede fora é falha guardada, não exceção", async () => {
    const s = sessao({ onboarding_em: HA(1000) });
    const linha = { id: s.id, organization_id: ORG, metadata: { ...s.metadata } };
    const { banco } = bancoFalso(linha);
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("ECONNRESET"))));
    const r = await sincronizarDadosDoApp(banco as never, s, AGORA);
    expect(r).toMatchObject({ pedidos: 0, falhas: 2 });
    expect((linha.metadata.meta_sync as MetaSync).history).toMatchObject({ estado: "erro", erro: "ECONNRESET" });
  });

  it("sem credencial, falha guardada e nenhuma chamada à Meta", async () => {
    vi.mocked(resolveMetaCreds).mockResolvedValueOnce(null);
    const fetchFalso = graphAceita();
    vi.stubGlobal("fetch", fetchFalso);
    const s = sessao({ onboarding_em: HA(1000) });
    const linha = { id: s.id, organization_id: ORG, metadata: { ...s.metadata } };
    const { banco } = bancoFalso(linha);
    await sincronizarDadosDoApp(banco as never, s, AGORA);
    expect(fetchFalso).not.toHaveBeenCalled();
    expect((linha.metadata.meta_sync as MetaSync).smb_app_state_sync).toMatchObject({ estado: "erro", erro: "sem_credencial" });
  });

  it("nada a fazer não escreve nem chama a Meta", async () => {
    const fetchFalso = graphAceita();
    vi.stubGlobal("fetch", fetchFalso);
    const s = sessao({
      onboarding_em: HA(1000),
      smb_app_state_sync: { pedido_em: HA(500), estado: "pedido", erro: null },
      history: { pedido_em: HA(500), estado: "pedido", erro: null },
    });
    const { banco, updates } = bancoFalso({ id: s.id, organization_id: ORG, metadata: { ...s.metadata } });
    expect(await sincronizarDadosDoApp(banco as never, s, AGORA)).toEqual({ pedidos: 0, falhas: 0, vencidos: 0 });
    expect(fetchFalso).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });

  it("prazo vencido: marca vencido e avisa na Central uma vez só", async () => {
    const fetchFalso = graphAceita();
    vi.stubGlobal("fetch", fetchFalso);
    const s = sessao({
      onboarding_em: HA(PRAZO_DA_SINCRONIZACAO_MS + 60_000),
      smb_app_state_sync: { pedido_em: HA(500), estado: "pedido", erro: null },
      history: { pedido_em: HA(600_000), estado: "erro", erro: "x" },
    });
    const linha = { id: s.id, organization_id: ORG, metadata: { ...s.metadata } };
    const { banco, avisos } = bancoFalso(linha);

    expect(await sincronizarDadosDoApp(banco as never, s, AGORA)).toMatchObject({ vencidos: 1 });
    expect(fetchFalso).not.toHaveBeenCalled();
    expect((linha.metadata.meta_sync as MetaSync).history).toMatchObject({ estado: "vencido" });
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ organization_id: ORG, kind: "channel_number_alert", severity: "warn" });
    expect(String(avisos[0]!.title)).toContain("Comercial");
    expect(String(avisos[0]!.body)).toMatch(/24 horas/);

    // A rodada seguinte não tem o que vencer de novo.
    expect(await sincronizarDadosDoApp(banco as never, { ...s, metadata: linha.metadata }, AGORA)).toMatchObject({
      vencidos: 0,
    });
    expect(avisos).toHaveLength(1);
  });
});

describe("iniciarSincronizacaoDoApp — o começo não some em silêncio", () => {
  it("o marco do prazo não foi gravado: nada é pedido à Meta e a Central avisa o que fazer", async () => {
    const fetchFalso = graphAceita();
    vi.stubGlobal("fetch", fetchFalso);
    const s = sessao(null);
    const linha = { id: s.id, organization_id: ORG, metadata: { ...s.metadata } };
    const { banco, avisos } = bancoFalso(linha, { falharUpdate: true });

    expect(await iniciarSincronizacaoDoApp(banco as never, s, AGORA)).toEqual({ pedidos: 0, falhas: 0, vencidos: 0 });
    expect(fetchFalso).not.toHaveBeenCalled();
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ organization_id: ORG, kind: "channel_number_alert", severity: "warn" });
    expect(String(avisos[0]!.title)).toContain("Comercial");
    expect(String(avisos[0]!.body)).toMatch(/Conectar com o Facebook/);
  });
});

describe("registrarRecusaDoHistorico (erro 2593109)", () => {
  it("marca recusado e abre aviso informativo", async () => {
    const s = sessao({ onboarding_em: HA(1000), history: { pedido_em: HA(500), estado: "pedido", erro: null } });
    const linha = { id: s.id, organization_id: ORG, metadata: { ...s.metadata } };
    const { banco, avisos } = bancoFalso(linha);

    await registrarRecusaDoHistorico(banco as never, { organizationId: ORG, channelSessionId: s.id }, AGORA);

    expect((linha.metadata.meta_sync as MetaSync).history).toMatchObject({ estado: "recusado" });
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ severity: "info", kind: "channel_number_alert" });
    expect(String(avisos[0]!.body)).toMatch(/não compartilh/);
  });

  it("sessão de outra organização não é tocada", async () => {
    const linha = { id: "sess-1", organization_id: "org-2", metadata: {} };
    const { banco, avisos, updates } = bancoFalso(linha);
    expect(
      await registrarRecusaDoHistorico(banco as never, { organizationId: ORG, channelSessionId: "sess-1" }, AGORA),
    ).toBe("sem_sessao");
    expect(updates).toHaveLength(0);
    expect(avisos).toHaveLength(0);
  });

  it("banco fora na leitura devolve falhou (a rota pede reentrega)", async () => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq"]) q[m] = () => q;
    q.maybeSingle = async () => ({ data: null, error: { message: "timeout" } });
    const banco = { from: () => q };
    expect(
      await registrarRecusaDoHistorico(banco as never, { organizationId: ORG, channelSessionId: "sess-1" }, AGORA),
    ).toBe("falhou");
  });
});

describe("iniciarSincronizacaoDaConexao", () => {
  it("nunca lança: a conexão já foi aceita", async () => {
    const lanca = {
      from: () => {
        throw new Error("banco fora");
      },
    };
    await expect(
      iniciarSincronizacaoDaConexao(lanca as never, { organizationId: ORG, phoneNumberId: "PNID" }, AGORA),
    ).resolves.toBeUndefined();
  });

  /** Sessão ilegível (erro ou ausente); a Central guarda os avisos inseridos. */
  function bancoSemSessao(leitura: { data: null; error: { message: string } | null }) {
    const avisos: Record<string, unknown>[] = [];
    const from = (tabela: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "is", "limit"]) q[m] = () => q;
      q.maybeSingle = async () => (tabela === "channel_sessions" ? leitura : { data: null, error: null });
      q.insert = async (linha: Record<string, unknown>) => {
        if (tabela === "agent_inbox_items") avisos.push(linha);
        return { data: null, error: null };
      };
      return q;
    };
    return { banco: { from }, avisos };
  }

  it("sessão que não se lê: o histórico não começa, e a Central diz o que fazer", async () => {
    // Sem `meta_sync`, a varredura não tem o que retomar: o log sozinho deixaria
    // os 180 dias se perderem sem ninguém saber.
    vi.stubGlobal("fetch", vi.fn());
    const { banco, avisos } = bancoSemSessao({ data: null, error: { message: "timeout" } });
    await iniciarSincronizacaoDaConexao(banco as never, { organizationId: ORG, phoneNumberId: "PNID" }, AGORA);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ organization_id: ORG, kind: "channel_number_alert", severity: "warn" });
    expect(String(avisos[0]!.body)).toMatch(/Conectar com o Facebook/);
    vi.unstubAllGlobals();
  });

  it("exceção antes do marco também avisa", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const avisos: Record<string, unknown>[] = [];
    const banco = {
      from: (tabela: string) => {
        if (tabela === "channel_sessions") throw new Error("banco fora");
        const q: Record<string, unknown> = {};
        for (const m of ["select", "eq", "limit"]) q[m] = () => q;
        q.maybeSingle = async () => ({ data: null, error: null });
        q.insert = async (linha: Record<string, unknown>) => {
          avisos.push(linha);
          return { data: null, error: null };
        };
        return q;
      },
    };
    await iniciarSincronizacaoDaConexao(banco as never, { organizationId: ORG, phoneNumberId: "PNID" }, AGORA);
    expect(avisos).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it("sessão não achada: não pede nada à Meta", async () => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is"]) q[m] = () => q;
    q.maybeSingle = async () => ({ data: null, error: null });
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    await iniciarSincronizacaoDaConexao({ from: () => q } as never, { organizationId: ORG, phoneNumberId: "PNID" }, AGORA);
    expect(f).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
