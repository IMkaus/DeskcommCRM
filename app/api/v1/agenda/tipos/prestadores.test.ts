/**
 * QUEM FAZ CADA SERVIÇO pela rota de tipos (migration 0662).
 *
 * O que se mede é a LINHA que sobra em cada tabela, não o schema:
 *  - o conjunto chega a `calendar_event_type_owners` com `organization_id` da sessão (nunca do corpo);
 *  - o padrão pertence sempre ao conjunto (sai do conjunto → vira o primeiro, ou nulo);
 *  - quem não é membro ativo da organização é recusado SEM escrita;
 *  - um PATCH só com `prestadores_ids` é aceito (antes era "Nenhum campo para alterar").
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import { donosDaAgenda } from "@/lib/agenda/donos-da-agenda";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/agenda/consulta", () => ({ listaTiposDeAtendimento: vi.fn() }));
vi.mock("@/lib/agenda/donos-da-agenda", () => ({ donosDaAgenda: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const TIPO = "44444444-4444-4444-8444-444444444444";
const KEL = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NATA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const JULIA = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ESTRANHO = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

interface Estado {
  padrao: string | null;
  vinculos: string[];
  tipoAtualizadoCom: Record<string, unknown>[];
  tipoInserido: Record<string, unknown> | null;
}

function montaBanco(inicial: { padrao: string | null; vinculos: string[] }) {
  const e: Estado = { ...inicial, tipoAtualizadoCom: [], tipoInserido: null };
  const tipos = () => {
    let op: "select" | "update" | "insert" = "select";
    let campos: Record<string, unknown> = {};
    const api = {
      select: () => api,
      insert: (v: Record<string, unknown>) => {
        op = "insert";
        campos = v;
        e.tipoInserido = v;
        return api;
      },
      update: (v: Record<string, unknown>) => {
        op = "update";
        campos = v;
        return api;
      },
      eq: () => api,
      single: async () => ({ data: { id: TIPO, slug: "corte" }, error: null }),
      maybeSingle: async () => {
        if (op === "update") {
          e.tipoAtualizadoCom.push(campos);
          if ("default_owner_user_id" in campos) e.padrao = campos.default_owner_user_id as string | null;
        }
        return { data: { id: TIPO, default_owner_user_id: e.padrao }, error: null };
      },
    };
    return api;
  };
  const donos = () => {
    let apagando = false;
    let excetoOs: string[] | null = null;
    const api = {
      upsert: async (linhas: Array<{ organization_id: string; user_id: string }>) => {
        for (const l of linhas) {
          expect(l.organization_id, "o vínculo tem de levar a organização da SESSÃO").toBe(ORG);
          if (!e.vinculos.includes(l.user_id)) e.vinculos.push(l.user_id);
        }
        return { error: null };
      },
      delete: () => {
        apagando = true;
        return api;
      },
      eq: () => api,
      not: (_c: string, _o: string, lista: string) => {
        excetoOs = lista.replace(/[()]/g, "").split(",");
        return api;
      },
      then: (resolve: (v: unknown) => unknown) => {
        if (apagando) e.vinculos = excetoOs ? e.vinculos.filter((u) => excetoOs!.includes(u)) : [];
        return Promise.resolve({ error: null }).then(resolve);
      },
    };
    return api;
  };
  vi.mocked(createAdminClient).mockReturnValue({
    from: (t: string) => (t === "calendar_event_type_owners" ? donos() : tipos()),
  } as unknown as ReturnType<typeof createAdminClient>);
  return e;
}

function authOk(): void {
  const user: AuthUser = {
    id: USER,
    email: "m@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "pt-BR",
    organizations: [{ organization_id: ORG, organization_name: "Org", role: "manager" }],
  };
  vi.mocked(requireRole).mockResolvedValue({ ok: true, user, org: { orgId: ORG, name: "Org", role: "manager" } });
}

const req = (metodo: "POST" | "PATCH", body: unknown) =>
  new NextRequest("http://localhost/api/v1/agenda/tipos", {
    method: metodo,
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });

const novoTipo = { name: "Corte", category: "outro", duration_minutes: 30, location_kind: "in_person" };

beforeEach(() => {
  vi.clearAllMocks();
  authOk();
  vi.mocked(donosDaAgenda).mockResolvedValue({ donos: [KEL, NATA, JULIA], erro: null });
});

describe("POST /agenda/tipos — prestadores", () => {
  it("grava o conjunto e o primeiro vira o padrão quando nenhum foi pedido", async () => {
    const e = montaBanco({ padrao: null, vinculos: [] });
    const { POST } = await import("./route");
    const res = await POST(req("POST", { ...novoTipo, prestadores_ids: [NATA, KEL] }));
    expect(res.status).toBe(201);
    expect(e.vinculos).toEqual([NATA, KEL]);
    expect(e.tipoInserido).toMatchObject({ default_owner_user_id: NATA, organization_id: ORG });
    expect(e.tipoInserido).not.toHaveProperty("prestadores_ids");
  });

  it("padrão pedido vira prestador mesmo sem estar na lista (o fluxo antigo da tela segue valendo)", async () => {
    const e = montaBanco({ padrao: null, vinculos: [] });
    const { POST } = await import("./route");
    const res = await POST(req("POST", { ...novoTipo, default_owner_user_id: KEL }));
    expect(res.status).toBe(201);
    expect(e.vinculos).toEqual([KEL]);
  });

  it("pessoa que não é membro ativo: 422 e NADA escrito", async () => {
    const e = montaBanco({ padrao: null, vinculos: [] });
    const { POST } = await import("./route");
    const res = await POST(req("POST", { ...novoTipo, prestadores_ids: [KEL, ESTRANHO] }));
    expect(res.status).toBe(422);
    expect(e.tipoInserido).toBeNull();
    expect(e.vinculos).toEqual([]);
  });
});

describe("PATCH /agenda/tipos — prestadores", () => {
  it("só `prestadores_ids` é aceito; quem saiu do conjunto é apagado e o padrão que ficou de fora é trocado", async () => {
    const e = montaBanco({ padrao: KEL, vinculos: [KEL, NATA] });
    const { PATCH } = await import("./route");
    const res = await PATCH(req("PATCH", { id: TIPO, prestadores_ids: [NATA, JULIA] }));
    expect(res.status).toBe(200);
    expect(e.vinculos.sort()).toEqual([JULIA, NATA].sort());
    expect(e.padrao).toBe(NATA);
  });

  it("conjunto vazio: ninguém faz o serviço e o padrão some", async () => {
    const e = montaBanco({ padrao: KEL, vinculos: [KEL] });
    const { PATCH } = await import("./route");
    const res = await PATCH(req("PATCH", { id: TIPO, prestadores_ids: [] }));
    expect(res.status).toBe(200);
    expect(e.vinculos).toEqual([]);
    expect(e.padrao).toBeNull();
  });

  it("trocar só o padrão acrescenta o novo padrão ao conjunto e não tira ninguém", async () => {
    const e = montaBanco({ padrao: KEL, vinculos: [KEL, NATA] });
    const { PATCH } = await import("./route");
    const res = await PATCH(req("PATCH", { id: TIPO, default_owner_user_id: JULIA }));
    expect(res.status).toBe(200);
    expect(e.vinculos.sort()).toEqual([JULIA, KEL, NATA].sort());
    expect(e.padrao).toBe(JULIA);
  });

  it("não-membro: 422 e o conjunto fica como estava", async () => {
    const e = montaBanco({ padrao: KEL, vinculos: [KEL] });
    const { PATCH } = await import("./route");
    const res = await PATCH(req("PATCH", { id: TIPO, prestadores_ids: [ESTRANHO] }));
    expect(res.status).toBe(422);
    expect(e.vinculos).toEqual([KEL]);
  });

  it("PATCH sem nenhum campo continua recusado", async () => {
    montaBanco({ padrao: KEL, vinculos: [KEL] });
    const { PATCH } = await import("./route");
    expect((await PATCH(req("PATCH", { id: TIPO }))).status).toBe(422);
  });
});
