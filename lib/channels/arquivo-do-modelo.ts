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
