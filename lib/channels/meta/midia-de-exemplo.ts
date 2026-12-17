/**
 * Traz para o NOSSO storage a mídia de exemplo dos modelos criados fora do CRM.
 *
 * A Meta devolve em `example.header_handle[0]` um link da CDN dela que vence em
 * dias. Sem guardar o arquivo, o modelo com imagem, vídeo ou PDF feito no
 * Gerenciador do WhatsApp obrigaria a pessoa a procurar e subir o arquivo a cada
 * envio. Roda depois do sincronizar e nunca o derruba: falha vira log, a coluna
 * fica nula e a próxima sincronização tenta de novo.
 *
 * O link vem da resposta da Graph, e mesmo assim é tratado como endereço alheio:
 * só `https`, só os domínios de mídia da Meta, conferidos de novo a cada
 * redirecionamento, com teto de bytes e de tempo.
 */
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import {
  ARQUIVOS_DO_CABECALHO,
  BUCKET_DOS_MODELOS,
  farejarArquivoDoCabecalho,
  type MimeDoCabecalho,
} from "../arquivo-do-modelo";
import { lerConteudo } from "../template-conteudo";

export interface ModeloParaMidia {
  name: string;
  language: string;
  components: unknown;
}

const POR_RODADA = 20;
const TEMPO_DA_RODADA_MS = 20_000;
const TETO = 16 * 1024 * 1024;
const SALTOS = 3;
const HOSTS = [".whatsapp.net", ".fbcdn.net", ".fbsbx.com"];

function enderecoDaMeta(link: string, base?: string): string | null {
  try {
    const u = new URL(link, base);
    const ok =
      u.protocol === "https:" && !u.port && !u.username && !u.password && HOSTS.some((h) => u.hostname.endsWith(h));
    return ok ? u.href : null;
  } catch {
    return null;
  }
}

async function baixar(link: string, sinal: AbortSignal): Promise<Uint8Array> {
  let url = link;
  for (let salto = 0; salto <= SALTOS; salto += 1) {
    const res = await fetch(url, { redirect: "manual", signal: sinal });
    if (res.status >= 300 && res.status < 400) {
      const proximo = enderecoDaMeta(res.headers.get("location") ?? "", url);
      await res.body?.cancel();
      if (!proximo) throw new Error("redirecionou para fora dos domínios da Meta");
      url = proximo;
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`a Meta respondeu ${res.status}`);

    const partes: Uint8Array[] = [];
    let total = 0;
    const leitor = res.body.getReader();
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) return new Uint8Array(Buffer.concat(partes));
      total += value.byteLength;
      if (total > TETO) {
        await leitor.cancel();
        throw new Error("arquivo maior que 16 MB");
      }
      partes.push(value);
    }
  }
  throw new Error("redirecionamentos demais");
}

async function guardar(
  db: SupabaseClient,
  escopo: { organizationId: string; wabaId: string },
  modelo: ModeloParaMidia,
  link: string,
  formato: string,
  sinal: AbortSignal,
): Promise<void> {
  const bytes = await baixar(link, sinal);
  const mime: MimeDoCabecalho | null = farejarArquivoDoCabecalho(bytes);
  if (!mime || ARQUIVOS_DO_CABECALHO[mime].formato !== formato) {
    throw new Error(`o arquivo não é do formato do cabeçalho (${formato})`);
  }
  const path = `${escopo.organizationId}/templates/${randomUUID()}.${ARQUIVOS_DO_CABECALHO[mime].ext}`;
  const { error: erroUp } = await db.storage
    .from(BUCKET_DOS_MODELOS)
    .upload(path, Buffer.from(bytes), { contentType: mime, upsert: false });
  if (erroUp) throw new Error(erroUp.message);

  const { error } = await db
    .from("meta_templates")
    .update({ header_media_path: path, header_media_mime: mime })
    .eq("organization_id", escopo.organizationId)
    .eq("waba_id", escopo.wabaId)
    .eq("name", modelo.name)
    .eq("language", modelo.language);
  if (error) throw new Error(error.message);
}

/** `modelos`: os que ainda não têm arquivo guardado. Nunca lança. */
export async function guardarMidiaDeExemplo(
  db: SupabaseClient,
  escopo: { organizationId: string; wabaId: string },
  modelos: ModeloParaMidia[],
): Promise<void> {
  const alvos = modelos
    .flatMap((modelo) => {
      const header = lerConteudo(modelo.components).header;
      const link = header && header.formato !== "TEXT" && header.midiaUrl ? enderecoDaMeta(header.midiaUrl) : null;
      return link ? [{ modelo, link, formato: header!.formato }] : [];
    })
    .slice(0, POR_RODADA);
  if (alvos.length === 0) return;

  const sinal = AbortSignal.timeout(TEMPO_DA_RODADA_MS);
  for (const { modelo, link, formato } of alvos) {
    if (sinal.aborted) break;
    try {
      await guardar(db, escopo, modelo, link, formato, sinal);
    } catch (err) {
      logger.warn("[meta/midia-de-exemplo] não guardei a mídia do modelo", {
        organizationId: escopo.organizationId,
        modelo: modelo.name,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
