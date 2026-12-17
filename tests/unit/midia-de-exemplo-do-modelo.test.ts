import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** F1.4 (D10): o sincronizar traz para o nosso storage a mídia de exemplo que a Meta hospeda. */
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { guardarMidiaDeExemplo, type ModeloParaMidia } from "@/lib/channels/meta/midia-de-exemplo";

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const PDF = new Uint8Array(ascii("%PDF-1.7\n"));
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1]);

const upload = vi.fn();
const updates: Array<{ patch: Record<string, unknown>; filtros: Record<string, unknown> }> = [];
const db = {
  storage: { from: () => ({ upload }) },
  from: () => ({
    update: (patch: Record<string, unknown>) => {
      const filtros: Record<string, unknown> = {};
      updates.push({ patch, filtros });
      const q = {
        eq: (c: string, v: unknown) => ((filtros[c] = v), q),
        then: (ok: (r: unknown) => unknown) => ok({ error: null }),
      };
      return q;
    },
  }),
} as never;

const modelo = (nome: string, link: string, format = "DOCUMENT"): ModeloParaMidia => ({
  name: nome,
  language: "pt_BR",
  components: [{ type: "HEADER", format, example: { header_handle: [link] } }, { type: "BODY", text: "Oi" }],
});
const escopo = { organizationId: "org-a", wabaId: "W" };
const resposta = (b: Uint8Array, init?: ResponseInit) => new Response(b as BodyInit, init);

beforeEach(() => {
  upload.mockReset().mockResolvedValue({ error: null });
  updates.length = 0;
});
afterEach(() => vi.restoreAllMocks());

describe("guardarMidiaDeExemplo", () => {
  it("baixa, guarda sob a organização e grava caminho e tipo na linha certa", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(resposta(PDF));
    await guardarMidiaDeExemplo(db, escopo, [modelo("boleto", "https://scontent.whatsapp.net/v/x.pdf")]);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(updates).toHaveLength(1);
    expect(updates[0]!.patch).toMatchObject({ header_media_mime: "application/pdf" });
    expect(String(updates[0]!.patch.header_media_path)).toMatch(/^org-a\/templates\/[0-9a-f-]{36}\.pdf$/);
    expect(updates[0]!.filtros).toEqual({ organization_id: "org-a", waba_id: "W", name: "boleto", language: "pt_BR" });
  });

  it.each([
    "http://scontent.whatsapp.net/x",
    "https://evil.com/x",
    "https://whatsapp.net.evil.com/x",
    "https://evilwhatsapp.net/x",
    "https://scontent.whatsapp.net:8443/x",
    "https://u:p@scontent.whatsapp.net/x",
    "4::handle-opaco",
  ])("não busca %s", async (link) => {
    const spy = vi.spyOn(globalThis, "fetch");
    await guardarMidiaDeExemplo(db, escopo, [modelo("m", link)]);
    expect(spy).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it("não segue redirecionamento para host fora da lista; dentro da lista, segue", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } }));
    await guardarMidiaDeExemplo(db, escopo, [modelo("m", "https://a.fbcdn.net/x")]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(upload).not.toHaveBeenCalled();

    spy
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://b.fbsbx.com/y" } }))
      .mockResolvedValueOnce(resposta(PDF));
    await guardarMidiaDeExemplo(db, escopo, [modelo("m", "https://a.fbcdn.net/x")]);
    expect(upload).toHaveBeenCalledTimes(1);
    for (const c of spy.mock.calls) expect((c[1] as RequestInit).redirect).toBe("manual");
  });

  it("corta em 16 MB lendo em fluxo, mesmo sem Content-Length", async () => {
    let pedidos = 0;
    const fluxo = new ReadableStream<Uint8Array>({
      pull(c) {
        pedidos += 1;
        c.enqueue(new Uint8Array(1024 * 1024));
      },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(fluxo));
    await guardarMidiaDeExemplo(db, escopo, [modelo("m", "https://a.fbcdn.net/x")]);
    expect(upload).not.toHaveBeenCalled();
    expect(pedidos).toBeLessThan(20);
  });

  it("bytes que não batem com o formato do cabeçalho são recusados", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(resposta(PNG));
    await guardarMidiaDeExemplo(db, escopo, [modelo("m", "https://a.fbcdn.net/x", "DOCUMENT")]);
    expect(upload).not.toHaveBeenCalled();
  });

  it("falha de um não impede o próximo, e nunca lança", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("rede")).mockResolvedValueOnce(resposta(PDF));
    await guardarMidiaDeExemplo(db, escopo, [
      modelo("a", "https://a.fbcdn.net/x"),
      modelo("b", "https://a.fbcdn.net/y"),
    ]);
    expect(updates.map((u) => u.filtros.name)).toEqual(["b"]);
  });

  it("no máximo 20 por rodada", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => resposta(PDF));
    await guardarMidiaDeExemplo(
      db,
      escopo,
      Array.from({ length: 25 }, (_, i) => modelo(`m${i}`, "https://a.fbcdn.net/x")),
    );
    expect(spy).toHaveBeenCalledTimes(20);
  });
});
