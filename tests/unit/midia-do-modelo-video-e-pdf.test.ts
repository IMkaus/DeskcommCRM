import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * F1.4: o cabeçalho do modelo OFICIAL aceita vídeo MP4 e PDF, e o tipo é o dos
 * BYTES. O parceiro segue só com imagem. `docs/specs/whatsapp-oficial-templates-campanhas.md` §2.4.
 */
const h = vi.hoisted(() => ({ upload: vi.fn(), assinar: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({ ok: true, org: { orgId: "org-a" }, user: { id: "u", idioma: "pt-BR" } }),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ storage: { from: () => ({ upload: h.upload, createSignedUrl: h.assinar }) } }),
}));

import { POST as oficial } from "@/app/api/v1/channels/templates/media/route";
import { POST as parceiro } from "@/app/api/v1/channels/partner/templates/media/route";
import { arquivoDoCabecalho, farejarArquivoDoCabecalho } from "@/lib/channels/arquivo-do-modelo";
import { lerConteudo, montarComponents, paraFormulario } from "@/lib/channels/template-conteudo";

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const MP4 = new Uint8Array([0, 0, 0, 24, ...ascii("ftypisom"), 0, 0, 2, 0]);
const PDF = new Uint8Array(ascii("%PDF-1.7\n"));
const MOV = new Uint8Array([0, 0, 0, 20, ...ascii("ftypqt  "), 0, 0]);
const M4A = new Uint8Array([0, 0, 0, 20, ...ascii("ftypM4A "), 0, 0]);
const HEIC = new Uint8Array([0, 0, 0, 20, ...ascii("ftypheic"), 0, 0]);
const AVIF = new Uint8Array([0, 0, 0, 20, ...ascii("ftypavif"), 0, 0]);
const TRES_GP = new Uint8Array([0, 0, 0, 20, ...ascii("ftyp3gp4"), 0, 0]);
const MP42 = new Uint8Array([0, 0, 0, 24, ...ascii("ftypmp42"), 0, 0, 0, 0]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1]);

function pedido(bytes: Uint8Array, type: string, size?: number) {
  const file = new File([bytes as BlobPart], "arquivo", { type });
  if (size) Object.defineProperty(file, "size", { value: size });
  const fd = new FormData();
  fd.append("file", file);
  const req = new NextRequest("http://localhost/x", { method: "POST" });
  // `get` devolve outro File quando o FormData clona; o dublê mantém o tamanho forjado.
  req.formData = async () => ({ get: () => file }) as unknown as FormData;
  return req;
}

beforeEach(() => {
  vi.clearAllMocks();
  h.upload.mockResolvedValue({ error: null });
  h.assinar.mockResolvedValue({ data: { signedUrl: "https://s/assinado" }, error: null });
});

describe("rota de mídia do canal oficial", () => {
  it.each([
    ["video/mp4", MP4, "mp4"],
    ["video/mp4", MP42, "mp4"],
    ["application/pdf", PDF, "pdf"],
    ["image/png", PNG, "png"],
  ])("aceita %s e guarda com a extensão dos bytes", async (mime, bytes, ext) => {
    const res = await oficial(pedido(bytes, mime));
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: { path: string; mime: string } };
    expect(data.mime).toBe(mime);
    expect(data.path).toMatch(new RegExp(`^org-a/templates/[0-9a-f-]{36}\\.${ext}$`));
    expect(h.upload.mock.calls[0]![2]).toMatchObject({ contentType: mime });
  });

  it.each([
    ["PNG dizendo ser MP4", PNG, "video/mp4"],
    ["MOV dizendo ser MP4", MOV, "video/mp4"],
    ["áudio M4A dizendo ser MP4", M4A, "video/mp4"],
    ["foto HEIC dizendo ser MP4", HEIC, "video/mp4"],
    ["imagem AVIF dizendo ser MP4", AVIF, "video/mp4"],
    ["vídeo 3GP dizendo ser MP4", TRES_GP, "video/mp4"],
    ["texto dizendo ser PDF", new Uint8Array(ascii("<html>")), "application/pdf"],
    ["áudio declarado", M4A, "audio/mp4"],
  ])("recusa %s sem tocar o storage", async (_n, bytes, mime) => {
    const res = await oficial(pedido(bytes, mime));
    expect(res.status).toBe(415);
    expect(h.upload).not.toHaveBeenCalled();
  });

  it("o teto é 16 MB para vídeo e PDF, e continua 5 MB para imagem", async () => {
    expect((await oficial(pedido(MP4, "video/mp4", 16 * 1024 * 1024))).status).toBe(200);
    expect((await oficial(pedido(MP4, "video/mp4", 16 * 1024 * 1024 + 1))).status).toBe(413);
    expect((await oficial(pedido(PNG, "image/png", 5 * 1024 * 1024 + 1))).status).toBe(413);
  });

  it("CONTROLE: a rota do parceiro continua só com imagem", async () => {
    expect((await parceiro(pedido(MP4, "video/mp4"))).status).toBe(415);
    expect((await parceiro(pedido(PNG, "image/png"))).status).toBe(200);
  });
});

describe("a definição carrega o formato da mídia", () => {
  it.each(["IMAGE", "VIDEO", "DOCUMENT"] as const)("%s vai e volta do formulário", (formato) => {
    const components = montarComponents({
      body: "Oi",
      exemplos: [],
      cabecalho: { midiaUrl: "https://s/a", midiaFormato: formato },
    });
    expect(components[0]).toEqual({ type: "HEADER", format: formato, example: { header_handle: ["https://s/a"] } });
    const f = paraFormulario(lerConteudo(components));
    expect(f).toMatchObject({ midiaUrl: "https://s/a", midiaFormato: formato });
  });
});

describe("o caminho só vale no formato que a rota grava, na própria organização", () => {
  const id = "0b4c1f9e-3c1a-4b8e-9d7a-2f1e5c6b7a80";
  it("aceita os quatro tipos", () => {
    expect(arquivoDoCabecalho(`org-a/templates/${id}.mp4`, "org-a")?.mime).toBe("video/mp4");
    expect(arquivoDoCabecalho(`org-a/templates/${id}.pdf`, "org-a")?.mime).toBe("application/pdf");
    expect(arquivoDoCabecalho(`org-a/templates/${id}.jpg`, "org-a")?.mime).toBe("image/jpeg");
  });
  it("recusa outra organização, outra pasta e outra extensão", () => {
    expect(arquivoDoCabecalho(`org-b/templates/${id}.mp4`, "org-a")).toBeNull();
    expect(arquivoDoCabecalho(`org-a/conversa/${id}.mp4`, "org-a")).toBeNull();
    expect(arquivoDoCabecalho(`org-a/templates/../x/${id}.mp4`, "org-a")).toBeNull();
    expect(arquivoDoCabecalho(`org-a/templates/${id}.exe`, "org-a")).toBeNull();
  });
  it("bytes que não são de nenhum tipo aceito", () => {
    expect(farejarArquivoDoCabecalho(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});
