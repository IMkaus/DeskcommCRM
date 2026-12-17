/**
 * F3.2 — iniciar (ou retomar) uma campanha cujos números oficiais estão TODOS
 * vermelhos na Meta é recusado com 409, antes de mexer no status. A leitura da
 * qualidade falhando não trava ninguém: a falha é aberta e a rodada decide.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/logger", () => ({ logger: { info: () => undefined, warn: () => undefined, error: () => undefined } }));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: async () => ({}) }));

import { iniciarAcao, type CampanhaCarregada } from "@/lib/campanhas/acoes";

const AGORA = new Date("2026-12-17T14:00:00.000Z");

function fakeAdmin(pool: string[]) {
  const updates: unknown[] = [];
  const admin = {
    from(tabela: string) {
      const b: Record<string, unknown> = new Proxy(
        {},
        {
          get(_a, metodo) {
            if (metodo === "update") return (p: unknown) => (updates.push(p), b);
            if (metodo === "then") {
              const r =
                tabela === "campaign_recipients"
                  ? { count: 3, data: null, error: null }
                  : tabela === "campaign_channel_sessions"
                    ? { data: pool.map((channel_session_id) => ({ channel_session_id })), error: null }
                    : { data: [{ id: "camp-1" }], error: null };
              return (ok: (v: unknown) => unknown) => Promise.resolve(r).then(ok);
            }
            return () => b;
          },
        },
      );
      return b;
    },
  };
  return { admin: admin as never, updates };
}

const campanha = {
  id: "camp-1",
  organization_id: "org-1",
  name: "c",
  status: "paused",
  channel_session_id: "V",
  message_body: "oi",
  message_mode: "text",
  base_legal: "consent",
  lia_ref: null,
  provider_template_name: null,
  provider_template_language: null,
} as unknown as CampanhaCarregada;

describe("F3.2: iniciar com os números oficiais vermelhos", () => {
  it("⭐ todos vermelhos: 409 qualidade_do_numero_baixa e o status não muda", async () => {
    const { admin, updates } = fakeAdmin(["X"]);
    const vistos: string[][] = [];
    const r = await iniciarAcao(admin, campanha, AGORA, {
      vermelhos: async (_a, _org, numeros) => (vistos.push([...numeros]), true),
    });
    expect(r).toMatchObject({ ok: false, codigo: "qualidade_do_numero_baixa", status: 409 });
    expect(vistos).toEqual([["V", "X"]]);
    expect(updates).toEqual([]);
  });

  it("controle: com algum que pode, inicia", async () => {
    const { admin, updates } = fakeAdmin([]);
    const r = await iniciarAcao(admin, campanha, AGORA, { vermelhos: async () => false });
    expect(r).toMatchObject({ ok: true, retomada: true });
    expect(updates).toHaveLength(1);
  });

  it("a leitura da qualidade estoura: a falha é aberta e inicia", async () => {
    const { admin } = fakeAdmin([]);
    const r = await iniciarAcao(admin, campanha, AGORA, {
      vermelhos: async () => {
        throw new Error("graph fora do ar");
      },
    });
    expect(r).toMatchObject({ ok: true });
  });
});
