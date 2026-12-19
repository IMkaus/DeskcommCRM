import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as Sessao from "@/lib/channels/meta/session";

/**
 * O que o CRM grava depois do `ok` da Meta: categoria pedida, mapa de campos e
 * arquivo do cabeçalho (§2.1 e §2.4 da spec). E o que NÃO pode acontecer: a Meta
 * aceitar e a tela dizer que falhou.
 */
const h = vi.hoisted(() => ({
  sync: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  linhas: [] as Record<string, unknown>[],
  ordem: [] as string[],
  erroDeEscrita: null as { message: string } | null,
}));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({ ok: true, org: { orgId: "org-a" }, user: { id: "u", idioma: "pt-BR" } }),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/channels/meta/template-sync", () => ({ syncTemplates: h.sync }));
vi.mock("@/lib/channels/meta/templates", () => ({ metaCloudTemplateOps: { create: h.create, update: h.update } }));
vi.mock("@/lib/channels/meta/credentials", () => ({
  resolveMetaCreds: async () => ({ phoneNumberId: "PN", token: "t", graphVersion: "v22.0", source: "session" }),
}));
vi.mock("@/lib/channels/meta/session", async (o) => ({
  ...(await o<typeof Sessao>()),
  metaSessionForOrg: async () => ({ id: "s", organizationId: "org-a", wabaId: "W", phoneNumberId: "PN" }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: {
      from: () => ({
        createSignedUrls: async (ps: string[]) => ({
          data: ps.map((path) => ({ path, signedUrl: `https://nosso/${path}` })),
          error: null,
        }),
      }),
    },
    from: (tabela: string) => {
      const filtros: ((r: Record<string, unknown>) => boolean)[] = [];
      let patch: Record<string, unknown> | null = null;
      const achadas = () =>
        tabela === "meta_templates" ? h.linhas.filter((r) => filtros.every((f) => f(r))) : [];
      const q: Record<string, unknown> = {
        select: () => q,
        order: () => q,
        in: () => q,
        eq: (c: string, v: unknown) => (filtros.push((r) => r[c] === v), q),
        is: (c: string, v: unknown) => (filtros.push((r) => (r[c] ?? null) === v), q),
        update: (p: Record<string, unknown>) => ((patch = p), q),
        upsert: async (linha: Record<string, unknown>) => {
          h.ordem.push("gravou");
          if (h.erroDeEscrita) return { error: h.erroDeEscrita };
          h.linhas = [...h.linhas.filter((r) => r.name !== linha.name), { id: "nova", ...linha }];
          return { error: null };
        },
        maybeSingle: async () => ({ data: achadas()[0] ?? null, error: null }),
        then: (okFn: (r: unknown) => unknown) => {
          if (patch) {
            h.ordem.push("gravou");
            if (h.erroDeEscrita) return okFn({ data: null, error: h.erroDeEscrita });
            for (const r of achadas()) Object.assign(r, patch);
          }
          return okFn({ data: achadas(), error: null });
        },
      };
      return q;
    },
  }),
}));

import { GET, POST } from "@/app/api/v1/channels/templates/route";

const ID = "0b4c1f9e-3c1a-4b8e-9d7a-2f1e5c6b7a80";
const nossoLink = (ext: string, org = "org-a") =>
  `https://sb.test/storage/v1/object/sign/whatsapp-media/${org}/templates/${ID}.${ext}?token=x`;
const header = (link: string, format = "IMAGE") => ({ type: "HEADER", format, example: { header_handle: [link] } });
const body = (text: string, ...ex: string[]) => ({
  type: "BODY",
  text,
  ...(ex.length ? { example: { body_text: [ex] } } : {}),
});
const post = (c: unknown) =>
  POST(new NextRequest("https://crm.test/x", { method: "POST", body: JSON.stringify(c) }));
const base = { name: "lembrete", language: "pt_BR" };
const linhaPronta = (extra: Record<string, unknown> = {}) => ({
  id: "t1",
  organization_id: "org-a",
  waba_id: "W",
  channel_session_id: null,
  ...base,
  status: "APPROVED",
  category: "UTILITY",
  parameter_format: "POSITIONAL",
  contract_hash: "x",
  synced_at: "2026-12-17T00:00:00Z",
  components: [body("Oi {{1}}", "Maria")],
  field_map: { corpo: "Oi {{1}}", campos: { "1": "primeiro_nome" } },
  header_media_path: null,
  header_media_mime: null,
  ...extra,
});
const linha = () => h.linhas.find((l) => l.name === "lembrete")!;

beforeEach(() => {
  vi.clearAllMocks();
  h.linhas = [];
  h.ordem = [];
  h.erroDeEscrita = null;
  h.create.mockResolvedValue({});
  h.update.mockResolvedValue({});
  h.sync.mockImplementation(async () => {
    h.ordem.push("sync");
    return { inserted: 0, updated: 1, unchanged: 0, disabled: 0 };
  });
});

describe("criar", () => {
  const criar = (extra: Record<string, unknown> = {}) =>
    post({
      acao: "criar",
      ...base,
      category: "UTILITY",
      components: [header(nossoLink("mp4"), "VIDEO"), body("Oi {{1}}", "Maria")],
      campos: { "1": "primeiro_nome" },
      ...extra,
    });

  it("grava categoria pedida, campos e arquivo ANTES de sincronizar", async () => {
    expect((await criar()).status).toBe(200);
    expect(h.ordem).toEqual(["gravou", "sync"]);
    expect(h.sync.mock.calls[0]![0]).toMatchObject({ recemGravado: base });
    expect(linha()).toMatchObject({
      organization_id: "org-a",
      waba_id: "W",
      status: "PENDING",
      category: "UTILITY",
      category_requested: "UTILITY",
      field_map: { corpo: "Oi {{1}}", campos: { "1": "primeiro_nome" } },
      header_media_path: `org-a/templates/${ID}.mp4`,
      header_media_mime: "video/mp4",
    });
  });

  it("⭐ guarda o nome como foi digitado, e a Meta recebe só o identificador", async () => {
    expect((await criar({ nome: "  Lembrête " })).status).toBe(200);
    expect(linha().display_name).toBe("Lembrête");
    expect(h.create.mock.calls[0]![0].draft).not.toHaveProperty("nome");
    const { data } = (await (await GET()).json()) as { data: { templates: Record<string, unknown>[] } };
    expect(data.templates[0]).toMatchObject({ name: "lembrete", nome: "Lembrête" });
  });

  it("nome que não é o do identificador, vazio ou ausente vira nulo; comprido demais é 422", async () => {
    for (const extra of [{ nome: "Outra coisa" }, { nome: " " }, {}]) {
      h.linhas = [linhaPronta({ display_name: "Lembrête antigo" })];
      expect((await criar(extra)).status).toBe(200);
      expect(linha().display_name).toBeNull();
    }
    h.create.mockClear();
    expect((await criar({ nome: "a".repeat(201) })).status).toBe(422);
    expect(h.create).not.toHaveBeenCalled();
  });

  it("campos que não cobrem as variáveis do texto são 422 e a Meta não é chamada", async () => {
    expect((await criar({ campos: { "1": "primeiro_nome", "2": "data" } })).status).toBe(422);
    expect((await criar({ campos: { "1": "inventado" } })).status).toBe(422);
    expect(h.create).not.toHaveBeenCalled();
  });

  it("a Meta aceitou: falha em gravar ou sincronizar responde ok com `incompleto`", async () => {
    h.sync.mockRejectedValue(new Error("graph caiu"));
    const r1 = await criar();
    expect(r1.status).toBe(200);
    expect(((await r1.json()) as { data: unknown }).data).toMatchObject({ incompleto: true });
    expect(linha().status).toBe("PENDING");

    h.erroDeEscrita = { message: "banco" };
    const r2 = await criar();
    expect(r2.status).toBe(200);
  });

  it("CONTROLE: a Meta recusou, nada é gravado; e o sincronizar manual continua falhando alto", async () => {
    h.create.mockRejectedValue(new Error("rede"));
    expect((await criar()).status).toBe(502);
    expect(h.linhas).toEqual([]);
    h.sync.mockRejectedValue(new Error("graph caiu"));
    expect((await post({ acao: "sincronizar" })).status).toBe(502);
  });
});

describe("editar", () => {
  const editar = (extra: Record<string, unknown>) => post({ acao: "editar", ...base, ...extra });

  it("sem falar de campos, o mapa segue se as variáveis são as mesmas", async () => {
    h.linhas = [linhaPronta({ display_name: "Lembrête" })];
    expect((await editar({ components: [body("Olá, {{1}}!", "Maria")] })).status).toBe(200);
    expect(linha()).toMatchObject({
      display_name: "Lembrête",
      status: "PENDING",
      field_map: { corpo: "Olá, {{1}}!", campos: { "1": "primeiro_nome" } },
    });
  });

  it("variável nova, ou `campos: null`, descarta o mapa", async () => {
    h.linhas = [linhaPronta()];
    await editar({ components: [body("Oi {{1}} e {{2}}", "a", "b")] });
    expect(linha().field_map).toBeNull();
    h.linhas = [linhaPronta()];
    await editar({ components: [body("Oi {{1}}", "a")], campos: null });
    expect(linha().field_map).toBeNull();
  });

  it("link da Meta mantém o arquivo guardado; tirar o cabeçalho o esquece", async () => {
    const guardado = { header_media_path: `org-a/templates/${ID}.png`, header_media_mime: "image/png" };
    h.linhas = [linhaPronta(guardado)];
    await editar({ components: [header("https://scontent.whatsapp.net/x"), body("Oi {{1}}", "a")] });
    expect(linha()).toMatchObject(guardado);
    await editar({ components: [body("Oi {{1}}", "a")] });
    expect(linha()).toMatchObject({ header_media_path: null, header_media_mime: null });
  });

  it("caminho de outra organização nunca entra na linha", async () => {
    h.linhas = [linhaPronta()];
    await editar({ components: [header(nossoLink("png", "org-b")), body("Oi {{1}}", "a")] });
    expect(linha().header_media_path).toBeNull();
  });
});

describe("listar", () => {
  it("entrega campos, categoria anterior e o cabeçalho com o NOSSO link", async () => {
    h.linhas = [
      linhaPronta({
        components: [header("https://scontent.whatsapp.net/vence"), body("Oi {{1}}", "Maria")],
        header_media_path: `org-a/templates/${ID}.png`,
        header_media_mime: "image/png",
        previous_category: "UTILITY",
        category: "MARKETING",
      }),
    ];
    const { data } = (await (await GET()).json()) as { data: { templates: Record<string, unknown>[] } };
    const url = `https://nosso/org-a/templates/${ID}.png`;
    expect(data.templates[0]).toMatchObject({
      campos: { "1": "primeiro_nome" },
      categoriaAnterior: "UTILITY",
      midia: { url, mime: "image/png" },
      components: [{ type: "HEADER", example: { header_handle: [url] } }, { type: "BODY" }],
    });
  });

  it("arquivo guardado que já não é do formato do cabeçalho não é oferecido", async () => {
    h.linhas = [
      linhaPronta({
        components: [header("https://scontent.whatsapp.net/v", "VIDEO"), body("Oi")],
        header_media_path: `org-a/templates/${ID}.png`,
        header_media_mime: "image/png",
      }),
    ];
    const { data } = (await (await GET()).json()) as { data: { templates: Record<string, unknown>[] } };
    expect(data.templates[0]!.midia).toBeNull();
  });
});
