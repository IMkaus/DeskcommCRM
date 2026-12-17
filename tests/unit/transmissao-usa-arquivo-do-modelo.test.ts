/**
 * F2.2 — a campanha por TRANSMISSÃO também usa o arquivo guardado no modelo.
 *
 * O provedor recebe o modelo UMA vez e pode guardá-lo em rascunho por dias, por
 * isso o link vai com validade longa — e só quando ninguém escolheu link.
 */
import { describe, expect, it, vi } from "vitest";

import { modeloDaTransmissao } from "@/lib/campanhas/transmissao";

const ORG = "11111111-1111-4111-8111-111111111111";
const SESSAO = "44444444-4444-4444-8444-444444444444";
const ARQ = "3f2b8c1e-0d4a-4c6b-9e1f-7a8b9c0d1e2f";
const CAMINHO = `${ORG}/templates/${ARQ}.jpg`;

function admin(linha: Record<string, unknown> | null) {
  const assinar = vi.fn(async (caminho: string, segundos: number) => ({
    data: { signedUrl: `https://s.example/sign/${caminho}?ttl=${segundos}` },
    error: null,
  }));
  const cadeia: Record<string, unknown> = {};
  cadeia.select = () => cadeia;
  cadeia.eq = () => cadeia;
  cadeia.is = () => cadeia;
  cadeia.maybeSingle = async () => ({ data: linha, error: null });
  return {
    assinar,
    db: { from: () => cadeia, storage: { from: () => ({ createSignedUrl: assinar }) } } as never,
  };
}

const LINHA = {
  name: "oferta",
  language: "pt_BR",
  status: "APPROVED",
  category: "MARKETING",
  parameter_format: "POSITIONAL",
  components: [{ type: "HEADER", format: "IMAGE" }, { type: "BODY", text: "Oferta de Natal" }],
  saved_values: {},
  header_media_path: CAMINHO,
  header_media_mime: "image/jpeg",
};

const campanha = {
  organization_id: ORG,
  channel_session_id: SESSAO,
  provider_template_name: "oferta",
  provider_template_language: "pt_BR",
  provider_template_variables: {},
} as never;

describe("modeloDaTransmissao — F2.2", () => {
  it("sem link no cabeçalho: vai o arquivo do modelo, com validade de dias", async () => {
    const { db, assinar } = admin(LINHA);
    const r = await modeloDaTransmissao(db, campanha, [{ valores: {} }]);
    expect(r.ok).toBe(true);
    expect(assinar).toHaveBeenCalledOnce();
    const [caminho, segundos] = assinar.mock.calls[0]!;
    expect(caminho).toBe(CAMINHO);
    expect(segundos).toBeGreaterThanOrEqual(24 * 60 * 60);
    const cabecalho = r.ok && r.modelo.components.find((c) => c.type === "header");
    expect(cabecalho && "parameters" in cabecalho && cabecalho.parameters[0]).toEqual({
      type: "image",
      image: { link: `https://s.example/sign/${CAMINHO}?ttl=${segundos}` },
    });
  });

  it("com link escolhido, o link vale e nada é assinado", async () => {
    const { db, assinar } = admin(LINHA);
    const r = await modeloDaTransmissao(db, campanha, [{ valores: { "header:1": "https://cdn.test/a.jpg" } }]);
    expect(assinar).not.toHaveBeenCalled();
    const cabecalho = r.ok && r.modelo.components.find((c) => c.type === "header");
    expect(cabecalho && "parameters" in cabecalho && cabecalho.parameters[0]).toEqual({
      type: "image",
      image: { link: "https://cdn.test/a.jpg" },
    });
  });

  it("sem link e sem arquivo guardado: pausa dizendo o que falta", async () => {
    const { db } = admin({ ...LINHA, header_media_path: null, header_media_mime: null });
    const r = await modeloDaTransmissao(db, campanha, [{ valores: {} }]);
    expect(r).toMatchObject({ ok: false, codigo: "modelo_sem_valores" });
  });
});
