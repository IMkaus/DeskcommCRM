import { describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ prestadores: vi.fn() }));
vi.mock("@/lib/agenda/prestadores", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  prestadoresDoTipo: deps.prestadores,
}));

import { horariosLivresDaOrg } from "./consulta";

const KEL = "00000000-0000-4000-8000-0000000000aa";
const NATA = "00000000-0000-4000-8000-0000000000bb";
const FORA = "00000000-0000-4000-8000-0000000000cc";
const elegiveis = [
  { id: KEL, nome: "Kel" },
  { id: NATA, nome: "Natã" },
];

/** Só a leitura do tipo importa: a recusa de prestador acontece antes de qualquer outra leitura. */
const sb = {
  from: () => {
    const q = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () => ({
        data: { id: "t", name: "Corte", is_active: true, default_owner_user_id: KEL },
        error: null,
      }),
    };
    return q;
  },
} as never;
const janela = {
  de: new Date("2030-01-01T10:00:00Z"),
  ate: new Date("2030-01-01T18:00:00Z"),
  agora: new Date("2029-12-31T10:00:00Z"),
};

describe("horariosLivresDaOrg com vários prestadores", () => {
  it("IA sem pedir ninguém: prestador_obrigatorio com a lista; o texto do cliente não leva uuid", async () => {
    deps.prestadores.mockResolvedValue(elegiveis);
    const r = await horariosLivresDaOrg(sb, "org", { eventTypeId: "t", semPedido: "exigir_escolha", ...janela });
    expect(r).toMatchObject({ ok: false, codigo: "prestador_obrigatorio", prestadores: elegiveis });
    if (r.ok) throw new Error("esperava recusa");
    expect(r.motivoParaCliente).toContain("Kel, Natã");
    expect(r.motivoParaCliente).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });

  it("pedir quem não faz o serviço: prestador_invalido", async () => {
    deps.prestadores.mockResolvedValue(elegiveis);
    const r = await horariosLivresDaOrg(sb, "org", { eventTypeId: "t", ownerUserId: FORA, ...janela });
    expect(r).toMatchObject({ ok: false, codigo: "prestador_invalido" });
  });

  it("conferirPrestador:false (remarcar) não consulta os prestadores", async () => {
    deps.prestadores.mockClear();
    await horariosLivresDaOrg(sb, "org", {
      eventTypeId: "t",
      ownerUserId: FORA,
      conferirPrestador: false,
      ...janela,
    }).catch(() => undefined);
    expect(deps.prestadores).not.toHaveBeenCalled();
  });

  it("falha ao ler os prestadores: erro_interno, nunca o responsável padrão em silêncio", async () => {
    deps.prestadores.mockRejectedValue(new Error("boom"));
    const r = await horariosLivresDaOrg(sb, "org", { eventTypeId: "t", semPedido: "exigir_escolha", ...janela });
    expect(r).toMatchObject({ ok: false, codigo: "erro_interno" });
  });
});
