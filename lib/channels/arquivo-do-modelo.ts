/**
 * O ARQUIVO DO CABEÇALHO de um modelo: que tipos valem, até que tamanho e como
 * se reconhece cada um pelos BYTES. O rótulo que o navegador (ou a Meta) declara
 * nunca decide.
 *
 * Uma tabela só, usada por quem sobe (`templates-midia.ts`), por quem troca o
 * link pelo handle (`meta/midia-do-modelo.ts`) e por quem traz o exemplo da Meta
 * (`meta/midia-de-exemplo.ts`). Áudio não entra: a Meta não aceita em modelo.
 *
 * Puro e sem I/O.
 */
import { farejarTipo } from "@/lib/branding/logo-arquivo";
import { isMediaPathInOrganization } from "@/lib/messaging/media/upload-validation";

import { lerConteudo } from "./template-conteudo";
import type { FormatoDeMidia } from "./template-conteudo";

const MB = 1024 * 1024;

export const ARQUIVOS_DO_CABECALHO = {
  "image/jpeg": { ext: "jpg", formato: "IMAGE", teto: 5 * MB },
  "image/png": { ext: "png", formato: "IMAGE", teto: 5 * MB },
  "video/mp4": { ext: "mp4", formato: "VIDEO", teto: 16 * MB },
  "application/pdf": { ext: "pdf", formato: "DOCUMENT", teto: 16 * MB },
} as const satisfies Record<string, { ext: string; formato: FormatoDeMidia; teto: number }>;

export type MimeDoCabecalho = keyof typeof ARQUIVOS_DO_CABECALHO;

/** O bucket privado onde os arquivos moram. */
export const BUCKET_DOS_MODELOS = "whatsapp-media";
const MARCA_DO_LINK = `/storage/v1/object/sign/${BUCKET_DOS_MODELOS}/`;

export const ehMimeDoCabecalho = (m: string): m is MimeDoCabecalho => Object.hasOwn(ARQUIVOS_DO_CABECALHO, m);

/** Formato do cabeçalho pelo tipo do arquivo. Sem tipo (resposta antiga) é imagem. */
export const formatoDoMime = (mime: string | null | undefined): FormatoDeMidia =>
  mime && ehMimeDoCabecalho(mime) ? ARQUIVOS_DO_CABECALHO[mime].formato : "IMAGE";

const texto = (b: Uint8Array, de: number, ate: number) => String.fromCharCode(...b.subarray(de, ate));

export function farejarArquivoDoCabecalho(bytes: Uint8Array): MimeDoCabecalho | null {
  const imagem = farejarTipo(bytes);
  if (imagem) return imagem;
  if (texto(bytes, 0, 5) === "%PDF-") return "application/pdf";
  // `ftyp` é a caixa de toda a família ISO: QuickTime, áudio M4A, foto HEIC/AVIF
  // e 3GP também a têm, e a Meta recusa todos. A marca, nos 4 bytes seguintes,
  // separa — por lista do que se ACEITA, para a marca nova não passar calada.
  if (texto(bytes, 4, 8) === "ftyp" && MARCAS_DE_MP4.has(texto(bytes, 8, 12))) return "video/mp4";
  return null;
}

const MARCAS_DE_MP4 = new Set(["isom", "iso2", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "M4V ", "dash"]);

/** O caminho no bucket, quando o link é um link assinado do NOSSO storage. */
export function caminhoNoStorage(link: string): string | null {
  try {
    const { pathname } = new URL(link);
    const i = pathname.indexOf(MARCA_DO_LINK);
    return i < 0 ? null : decodeURIComponent(pathname.slice(i + MARCA_DO_LINK.length));
  } catch {
    return null;
  }
}

/** `null` quando o caminho não é um cabeçalho de modelo DESTA organização. */
export function arquivoDoCabecalho(
  caminho: string,
  organizationId: string,
): { nome: string; mime: MimeDoCabecalho } | null {
  const prefixo = `${organizationId}/templates/`;
  const nome = caminho.startsWith(prefixo) ? caminho.slice(prefixo.length) : "";
  const ext = /^[0-9a-f-]{36}\.([a-z0-9]{3})$/i.exec(nome)?.[1]?.toLowerCase();
  const mime = (Object.keys(ARQUIVOS_DO_CABECALHO) as MimeDoCabecalho[]).find(
    (m) => ARQUIVOS_DO_CABECALHO[m].ext === ext,
  );
  return mime ? { nome, mime } : null;
}

/**
 * O arquivo guardado, se ainda serve ao cabeçalho de hoje. Quem troca a imagem
 * por vídeo no painel da Meta deixa o caminho antigo na linha.
 */
export function midiaGuardada(linha: {
  components: unknown;
  header_media_path: string | null;
  header_media_mime: string | null;
}): { path: string; mime: MimeDoCabecalho } | null {
  const { header_media_path: path, header_media_mime: mime } = linha;
  if (!path || !mime || !ehMimeDoCabecalho(mime)) return null;
  return lerConteudo(linha.components).header?.formato === ARQUIVOS_DO_CABECALHO[mime].formato
    ? { path, mime }
    : null;
}

/**
 * A chave do slot de mídia do cabeçalho em `template_values`: a mesma que
 * `slotKey({ kind: "header" }, "1")` monta. Card de carrossel tem chave própria
 * (`card0:header:1`) e não entra: o modelo guarda UM arquivo só.
 */
export const CHAVE_DA_MIDIA_DO_CABECALHO = "header:1";

/** Onde a mensagem guarda o arquivo do modelo que levou: `{ path, mime }`. */
export const CHAVE_DA_MIDIA_NA_MENSAGEM = "template_media";

/**
 * O slot que o arquivo guardado preenche: a mídia do cabeçalho de TOPO. Card de
 * carrossel tem endereço próprio (`card`) e continua pedindo o seu arquivo.
 */
export const slotDoArquivoGuardado = (slot: { address: { kind: string }; expects: string }): boolean =>
  slot.address.kind === "header" && slot.expects !== "text";

/**
 * Caminho de cabeçalho de modelo DESTA organização, e só ele: o formato
 * `{org}/templates/{uuid}.{ext}` e a guarda de escape do storage. O prefixo
 * sozinho deixaria passar `..`. É a régua de quem completa o envio e da rota
 * que assina a mídia da mensagem.
 */
export function ehArquivoDeModeloDaOrganizacao(caminho: string, organizationId: string): boolean {
  return arquivoDoCabecalho(caminho, organizationId) !== null && isMediaPathInOrganization(caminho, organizationId);
}

type LinhaComMidia = Parameters<typeof midiaGuardada>[0];

/**
 * O arquivo do modelo que uma mensagem levou, lido de `metadata.template_media`.
 * `null` quando falta ou quando o caminho não passa na régua desta organização:
 * a rota que assina não pode virar porta para outro objeto do bucket.
 */
export function arquivoDoModeloNaMensagem(
  metadata: unknown,
  organizationId: string,
): { path: string; mime: string | null } | null {
  const bruto = (metadata as Record<string, unknown> | null | undefined)?.[CHAVE_DA_MIDIA_NA_MENSAGEM];
  const { path, mime } = (bruto ?? {}) as { path?: unknown; mime?: unknown };
  if (typeof path !== "string" || !ehArquivoDeModeloDaOrganizacao(path, organizationId)) return null;
  return { path, mime: typeof mime === "string" ? mime : null };
}

/**
 * O arquivo guardado que ESTE envio usa (F2.2): o cabeçalho é de mídia, quem
 * enviou não mandou link e o arquivo é do modelo desta organização. Quem mandou
 * link continua mandando: o valor vence o arquivo.
 */
export function midiaDoCabecalhoParaOEnvio(
  linha: LinhaComMidia | null,
  values: Record<string, string>,
  organizationId: string,
): { path: string; mime: MimeDoCabecalho } | null {
  if (!linha || (values[CHAVE_DA_MIDIA_DO_CABECALHO] ?? "").trim()) return null;
  const midia = midiaGuardada(linha);
  return midia && ehArquivoDeModeloDaOrganizacao(midia.path, organizationId) ? midia : null;
}

/**
 * Completa os valores com o link do arquivo guardado, ASSINADO NA HORA. O link
 * expira: ele vai só para o envio, nunca para a linha da mensagem — quem grava
 * guarda o `midia` devolvido (caminho e tipo).
 */
export async function completarMidiaDoCabecalho(
  linha: LinhaComMidia | null,
  values: Record<string, string>,
  organizationId: string,
  assinar: (caminho: string) => Promise<string>,
): Promise<{ values: Record<string, string>; midia: { path: string; mime: MimeDoCabecalho } | null }> {
  const midia = midiaDoCabecalhoParaOEnvio(linha, values, organizationId);
  if (!midia) return { values, midia: null };
  return { values: { ...values, [CHAVE_DA_MIDIA_DO_CABECALHO]: await assinar(midia.path) }, midia };
}
