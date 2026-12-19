/**
 * Qualidade e limite de 24 h do número oficial (F3.2).
 *
 * A Meta classifica cada número (GREEN, YELLOW, RED) e limita quantos contatos
 * NOVOS ele pode abordar por modelo em 24 h (`TIER_250`, `TIER_1K`…). Número
 * vermelho que segue disparando campanha é o caminho mais curto para ter o
 * limite rebaixado ou o número bloqueado.
 *
 * ── Falha ABERTA ─────────────────────────────────────────────────────────────
 *
 * A leitura tem cache de 1 h e tempo limite de 3 s. Rede fora, erro da Graph ou
 * credencial ausente NÃO param a campanha: ela segue com o último valor gravado
 * (ou "desconhecida") e a tela diz que a qualidade ainda não foi classificada.
 * Parar campanha porque a Graph demorou trocaria um risco hipotético por uma
 * falha certa.
 *
 * ── Leitor tolerante ─────────────────────────────────────────────────────────
 *
 * Os nomes e valores só foram vistos em documentação (falta número real, F0.2).
 * Campo ausente ou valor novo vira "desconhecida"/`null`, nunca exceção.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import { CHANNEL_PROVIDER_META } from "../capabilities";
import { resolveMetaCreds, type MetaCredentials } from "./credentials";
import { graphBaseUrl } from "./graph-base";
import { LIMITE_PRESUMIDO, type Qualidade } from "./qualidade";

export { LIMITE_PRESUMIDO, type Qualidade };

export const CACHE_DA_QUALIDADE_MS = 60 * 60 * 1000;
export const TEMPO_LIMITE_DA_QUALIDADE_MS = 3000;

export function lerQualidade(v: unknown): Qualidade {
  const s = typeof v === "string" ? v.trim().toUpperCase() : "";
  return s === "GREEN" || s === "YELLOW" || s === "RED" ? s : "desconhecida";
}

const NIVEIS: Record<string, number> = {
  TIER_50: 50,
  TIER_250: 250,
  TIER_1K: 1000,
  TIER_2K: 2000,
  TIER_10K: 10000,
  TIER_100K: 100000,
  TIER_UNLIMITED: Number.POSITIVE_INFINITY,
};

/** `TIER_1K` → 1000. Aceita o objeto `{ current_limit }`. Desconhecido → `null`. */
export function lerLimite(v: unknown): number | null {
  const bruto =
    v && typeof v === "object" && "current_limit" in v ? (v as { current_limit: unknown }).current_limit : v;
  if (typeof bruto !== "string") return null;
  return NIVEIS[bruto.trim().toUpperCase()] ?? null;
}

/**
 * O limite que freia a organização: o MENOR entre os números. Número sem limite
 * lido conta como o presumido — limite desconhecido não freia em silêncio, e
 * também não vira "sem limite".
 */
export function limiteDaOrganizacao(limites: readonly (number | null)[]): { limite: number; presumido: boolean } {
  const conhecidos = limites.filter((l): l is number => l !== null);
  const menorConhecido = conhecidos.length ? Math.min(...conhecidos) : Number.POSITIVE_INFINITY;
  const temDesconhecido = conhecidos.length < limites.length || limites.length === 0;
  if (temDesconhecido && LIMITE_PRESUMIDO < menorConhecido) return { limite: LIMITE_PRESUMIDO, presumido: true };
  return { limite: menorConhecido, presumido: false };
}

export function cacheDaQualidadeValido(checadoEm: string | null | undefined, agora: Date): boolean {
  if (!checadoEm) return false;
  const t = Date.parse(checadoEm);
  return Number.isFinite(t) && agora.getTime() - t < CACHE_DA_QUALIDADE_MS;
}

export type QualidadeConferida =
  | { oficial: false }
  | {
      oficial: true;
      qualidade: Qualidade;
      limite: number | null;
      /** `falhou` = a Graph não respondeu; o valor é o último gravado. */
      fonte: "cache" | "graph" | "falhou";
    };

interface Opcoes {
  agora: Date;
  fetchImpl?: typeof fetch;
  creds?: (admin: SupabaseClient, lookup: { organizationId: string; phoneNumberId: string }) => Promise<MetaCredentials | null>;
}

export async function conferirQualidade(
  admin: SupabaseClient,
  alvo: { organizationId: string; sessionId: string },
  opcoes: Opcoes,
): Promise<QualidadeConferida> {
  const { data, error } = await admin
    .from("channel_sessions")
    .select("id, provider, meta_phone_number_id, meta_quality_rating, meta_messaging_limit, meta_quality_checked_at")
    .eq("organization_id", alvo.organizationId)
    .eq("id", alvo.sessionId)
    .maybeSingle();
  const linha = data as {
    provider: string | null;
    meta_phone_number_id: string | null;
    meta_quality_rating: string | null;
    meta_messaging_limit: string | null;
    meta_quality_checked_at: string | null;
  } | null;
  if (error || !linha) {
    logger.warn("[meta.qualidade] não deu para ler o número; segue como desconhecida", {
      session_id: alvo.sessionId,
      codigo: error?.code,
    });
    return { oficial: true, qualidade: "desconhecida", limite: null, fonte: "falhou" };
  }
  if (linha.provider !== CHANNEL_PROVIDER_META) return { oficial: false };

  const gravado = {
    oficial: true as const,
    qualidade: lerQualidade(linha.meta_quality_rating),
    limite: lerLimite(linha.meta_messaging_limit),
  };
  if (cacheDaQualidadeValido(linha.meta_quality_checked_at, opcoes.agora)) return { ...gravado, fonte: "cache" };

  try {
    const credenciais = await (opcoes.creds ?? resolveMetaCreds)(admin, {
      organizationId: alvo.organizationId,
      phoneNumberId: linha.meta_phone_number_id ?? "",
    });
    if (!credenciais) return { ...gravado, fonte: "falhou" };
    const res = await (opcoes.fetchImpl ?? fetch)(
      `${graphBaseUrl(credenciais.graphVersion)}/${encodeURIComponent(credenciais.phoneNumberId)}` +
        "?fields=quality_rating,whatsapp_business_manager_messaging_limit",
      {
        headers: { Authorization: `Bearer ${credenciais.token}` },
        signal: AbortSignal.timeout(TEMPO_LIMITE_DA_QUALIDADE_MS),
      },
    );
    const corpo = (await res.json().catch(() => ({}))) as {
      quality_rating?: unknown;
      whatsapp_business_manager_messaging_limit?: unknown;
      error?: unknown;
    };
    if (!res.ok || corpo.error) throw new Error(`graph_http_${res.status}`);

    const limiteBruto = corpo.whatsapp_business_manager_messaging_limit;
    const limiteTexto =
      limiteBruto && typeof limiteBruto === "object" && "current_limit" in limiteBruto
        ? (limiteBruto as { current_limit: unknown }).current_limit
        : limiteBruto;
    const qualidadeTexto = typeof corpo.quality_rating === "string" ? corpo.quality_rating : null;
    const { error: erroDaGravacao } = await admin
      .from("channel_sessions")
      .update({
        meta_quality_rating: qualidadeTexto,
        meta_messaging_limit: typeof limiteTexto === "string" ? limiteTexto : null,
        meta_quality_checked_at: opcoes.agora.toISOString(),
      })
      .eq("organization_id", alvo.organizationId)
      .eq("id", alvo.sessionId);
    if (erroDaGravacao) {
      // Gravar é cache; a decisão desta chamada usa o que acabou de ler.
      logger.warn("[meta.qualidade] leitura não foi gravada no cache", { session_id: alvo.sessionId });
    }
    return { oficial: true, qualidade: lerQualidade(qualidadeTexto), limite: lerLimite(limiteBruto), fonte: "graph" };
  } catch (e) {
    logger.warn("[meta.qualidade] Graph não respondeu; segue com o último valor", {
      session_id: alvo.sessionId,
      motivo: e instanceof Error ? e.name === "TimeoutError" ? "tempo_esgotado" : e.message.slice(0, 80) : "desconhecido",
    });
    return { ...gravado, fonte: "falhou" };
  }
}

/**
 * Os números oficiais CONECTADOS da organização — os que o limite de 24 h da Meta
 * alcança. O desconectado fica de fora: sem credencial, o limite dele é
 * desconhecido, vale o presumido (250) e frearia os números que funcionam.
 */
export async function numerosOficiaisDaOrganizacao(admin: SupabaseClient, organizationId: string): Promise<string[]> {
  const { data, error } = await admin
    .from("channel_sessions")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("provider", CHANNEL_PROVIDER_META)
    .eq("status", "WORKING")
    .is("archived_at", null);
  if (error) {
    logger.warn("[meta.qualidade] não deu para listar os números oficiais", { codigo: error.code });
    return [];
  }
  return (data ?? []).map((l) => (l as { id: string }).id);
}

/**
 * Nenhum número da lista pode enviar por qualidade: todos são oficiais e
 * VERMELHOS. Número por QR, oficial amarelo ou de qualidade desconhecida
 * (inclusive a Graph fora do ar) conta como "pode" — a falha é aberta.
 */
export async function todosOsNumerosVermelhos(
  admin: SupabaseClient,
  organizationId: string,
  numeros: readonly string[],
  agora: Date,
  conferir: typeof conferirQualidade = conferirQualidade,
): Promise<boolean> {
  if (numeros.length === 0) return false;
  const qs = await Promise.all(numeros.map((sessionId) => conferir(admin, { organizationId, sessionId }, { agora })));
  return qs.every((q) => q.oficial && q.qualidade === "RED");
}

export const TITULO_DA_QUALIDADE_AMARELA = "A qualidade do seu número oficial caiu para amarelo na Meta";

/**
 * YELLOW envia, e avisa na Central pelo `channel_number_alert` de sempre. Um
 * aviso aberto por número: se já há um igual aberto, não repete.
 */
export async function avisarQualidadeAmarela(
  admin: SupabaseClient,
  organizationId: string,
  sessionId: string,
): Promise<void> {
  const { data, error } = await admin
    .from("agent_inbox_items")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("kind", "channel_number_alert")
    .eq("ref_kind", "channel_session")
    .eq("ref_id", sessionId)
    .eq("status", "open")
    .eq("title", TITULO_DA_QUALIDADE_AMARELA)
    .limit(1);
  if (error || (data ?? []).length > 0) return;
  const { error: erroDoAviso } = await admin.from("agent_inbox_items").insert({
    organization_id: organizationId,
    kind: "channel_number_alert",
    severity: "warn",
    title: TITULO_DA_QUALIDADE_AMARELA,
    body:
      "A campanha continua enviando, mas a Meta está recebendo bloqueios ou denúncias deste número. Reveja a mensagem e o público da campanha; se cair para vermelho, o número sai das campanhas até se recuperar.",
    ref_kind: "channel_session",
    ref_id: sessionId,
  });
  if (erroDoAviso) logger.warn("[meta.qualidade] aviso de qualidade amarela não foi aberto", { session_id: sessionId });
}

/**
 * A qualidade e o limite GRAVADOS, para a tela da conexão — sem ir à Graph.
 * Leitura que falha (banco sem a 9804) devolve `null`, e a tela não mostra nada.
 */
export async function qualidadeParaATela(
  admin: SupabaseClient,
  organizationId: string,
  sessionId: string,
): Promise<{ nota: Qualidade; limite: number | null; ilimitado: boolean } | null> {
  const { data, error } = await admin
    .from("channel_sessions")
    .select("meta_quality_rating, meta_messaging_limit")
    .eq("organization_id", organizationId)
    .eq("id", sessionId)
    .maybeSingle();
  if (error || !data) return null;
  const linha = data as { meta_quality_rating: string | null; meta_messaging_limit: string | null };
  const limite = lerLimite(linha.meta_messaging_limit);
  return {
    nota: lerQualidade(linha.meta_quality_rating),
    limite: limite === Number.POSITIVE_INFINITY ? null : limite,
    ilimitado: limite === Number.POSITIVE_INFINITY,
  };
}
