/**
 * F2.7 — os dois pedidos de dados do app WhatsApp Business (coexistência).
 *
 * Depois de conectar um número que segue no app, a Meta aceita
 * `POST /{phone_number_id}/smb_app_data` com `sync_type` `smb_app_state_sync`
 * (contatos) e `history` (até 180 dias de conversas). Só nas 24 h depois da
 * conexão, e uma vez cada: depois disso, só desconectando no app e conectando
 * de novo. A resposta 200 só diz que o pedido foi aceito; os dados chegam pelo
 * webhook (`smb_app_state_sync`, `history`).
 *
 * O estado mora em `channel_sessions.metadata.meta_sync`:
 *   `{ onboarding_em, smb_app_state_sync?: {pedido_em, estado, erro, request_id?}, history?: … }`
 * `estado`: `pedido` (aceito, nunca se pede de novo), `erro` (tenta de novo na
 * varredura de 5 em 5 minutos), `vencido` (24 h passaram sem aceite; aviso na
 * Central) e `recusado` (a empresa recusou o histórico, erro 2593109).
 *
 * A Meta não documenta os códigos de erro deste pedido: a falha é guardada como
 * texto, e o prazo é quem decide quando parar de tentar.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { nomeDoCanal } from "@/lib/channels/estado";
import { registrarAviso } from "@/lib/channels/zernio/avisos";
import { logger } from "@/lib/logger";

import { ARCHIVED_AT, queryTolerantToMissingArchived } from "../archived";
import { CHANNEL_PROVIDER_META } from "../capabilities";
import { resolveMetaCreds } from "./credentials";
import { graphBaseUrl } from "./graph-base";

export const TIPOS_DE_SINCRONIZACAO = ["smb_app_state_sync", "history"] as const;
export type TipoDeSincronizacao = (typeof TIPOS_DE_SINCRONIZACAO)[number];

export const PRAZO_DA_SINCRONIZACAO_MS = 24 * 3_600_000;

export interface PedidoDeSincronizacao {
  pedido_em: string | null;
  estado: "pedido" | "erro" | "vencido" | "recusado";
  erro: string | null;
  request_id?: string | null;
}

export interface MetaSync {
  onboarding_em: string;
  smb_app_state_sync?: PedidoDeSincronizacao;
  history?: PedidoDeSincronizacao;
}

export interface SessaoDaSincronizacao {
  id: string;
  organization_id: string;
  meta_phone_number_id: string | null;
  display_name?: string | null;
  phone_number?: string | null;
  metadata?: Record<string, unknown> | null;
}

export function lerMetaSync(metadata: Record<string, unknown> | null | undefined): MetaSync | null {
  const bruto = metadata?.meta_sync;
  if (!bruto || typeof bruto !== "object") return null;
  const sync = bruto as MetaSync;
  return typeof sync.onboarding_em === "string" ? sync : null;
}

/** O que esta rodada tem a fazer: pedir (dentro do prazo) ou vencer (fora dele). */
export function passosDaSincronizacao(
  sync: MetaSync | null,
  agora: Date,
): { pedir: TipoDeSincronizacao[]; vencer: TipoDeSincronizacao[] } {
  const passos = { pedir: [] as TipoDeSincronizacao[], vencer: [] as TipoDeSincronizacao[] };
  if (!sync) return passos;
  const inicio = Date.parse(sync.onboarding_em);
  if (!Number.isFinite(inicio)) return passos;
  const dentroDoPrazo = agora.getTime() - inicio < PRAZO_DA_SINCRONIZACAO_MS;
  for (const tipo of TIPOS_DE_SINCRONIZACAO) {
    const pedido = sync[tipo];
    if (pedido && pedido.estado !== "erro") continue;
    (dentroDoPrazo ? passos.pedir : passos.vencer).push(tipo);
  }
  return passos;
}

async function pedirAoApp(
  phoneNumberId: string,
  token: string,
  tipo: TipoDeSincronizacao,
): Promise<{ ok: true; requestId: string | null } | { ok: false; erro: string }> {
  try {
    const res = await fetch(`${graphBaseUrl()}/${phoneNumberId}/smb_app_data`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", sync_type: tipo }),
      signal: AbortSignal.timeout(15_000),
    });
    const corpo = (await res.json().catch(() => null)) as {
      request_id?: unknown;
      error?: { message?: string };
    } | null;
    if (!res.ok || corpo?.error) {
      return { ok: false, erro: (corpo?.error?.message ?? `HTTP ${res.status}`).slice(0, 200) };
    }
    return { ok: true, requestId: typeof corpo?.request_id === "string" ? corpo.request_id : null };
  } catch (err) {
    return { ok: false, erro: (err instanceof Error ? err.message : "erro_desconhecido").slice(0, 200) };
  }
}

/**
 * Mescla em `metadata.meta_sync` relendo a linha: outra escrita no `metadata`
 * entre a leitura de quem chamou e esta não é apagada. Escopo por organização.
 */
async function gravarMetaSync(
  admin: SupabaseClient,
  alvo: { organizationId: string; channelSessionId: string },
  patch: Partial<MetaSync>,
): Promise<{ apelido: string } | "sem_sessao" | "falhou"> {
  const { data, error } = await admin
    .from("channel_sessions")
    .select("id, metadata, display_name, phone_number")
    .eq("id", alvo.channelSessionId)
    .eq("organization_id", alvo.organizationId)
    .maybeSingle();
  if (error) {
    logger.warn("meta.sincronizacao_do_app.leitura_falhou", { organizationId: alvo.organizationId, error: error.message });
    return "falhou";
  }
  if (!data) return "sem_sessao";
  const linha = data as {
    metadata?: Record<string, unknown> | null;
    display_name?: string | null;
    phone_number?: string | null;
  };
  const metadata = linha.metadata ?? {};
  const atual = (metadata.meta_sync ?? {}) as Record<string, unknown>;
  const { error: erro } = await admin
    .from("channel_sessions")
    .update({ metadata: { ...metadata, meta_sync: { ...atual, ...patch } } })
    .eq("id", alvo.channelSessionId)
    .eq("organization_id", alvo.organizationId);
  if (erro) {
    logger.warn("meta.sincronizacao_do_app.gravar_falhou", { organizationId: alvo.organizationId, error: erro.message });
    return "falhou";
  }
  return { apelido: nomeDoCanal(linha) };
}

export async function sincronizarDadosDoApp(
  admin: SupabaseClient,
  sessao: SessaoDaSincronizacao,
  agora: Date,
): Promise<{ pedidos: number; falhas: number; vencidos: number }> {
  const sync = lerMetaSync(sessao.metadata);
  const { pedir, vencer } = passosDaSincronizacao(sync, agora);
  const conta = { pedidos: 0, falhas: 0, vencidos: 0 };
  if (!sync || (pedir.length === 0 && vencer.length === 0)) return conta;

  const quando = agora.toISOString();
  const patch: Partial<MetaSync> = {};
  if (pedir.length > 0) {
    const creds = sessao.meta_phone_number_id
      ? await resolveMetaCreds(admin, {
          organizationId: sessao.organization_id,
          phoneNumberId: sessao.meta_phone_number_id,
        })
      : null;
    for (const tipo of pedir) {
      const r = creds
        ? await pedirAoApp(sessao.meta_phone_number_id as string, creds.token, tipo)
        : ({ ok: false, erro: "sem_credencial" } as const);
      if (r.ok) {
        patch[tipo] = { pedido_em: quando, estado: "pedido", erro: null, request_id: r.requestId };
        conta.pedidos++;
      } else {
        patch[tipo] = { pedido_em: quando, estado: "erro", erro: r.erro };
        conta.falhas++;
      }
    }
  }
  for (const tipo of vencer) {
    patch[tipo] = { pedido_em: sync[tipo]?.pedido_em ?? null, estado: "vencido", erro: sync[tipo]?.erro ?? null };
    conta.vencidos++;
  }

  const gravado = await gravarMetaSync(
    admin,
    { organizationId: sessao.organization_id, channelSessionId: sessao.id },
    patch,
  );
  if (typeof gravado === "object" && vencer.length > 0) {
    await registrarAviso(admin, sessao.organization_id, {
      kind: "channel_number_alert",
      severity: "warn",
      title: `Conexão "${gravado.apelido}": o histórico do app WhatsApp Business não foi trazido`,
      body: "A Meta só aceita o pedido de contatos e conversas do app nas 24 horas depois da conexão, e o pedido não foi aceito nesse prazo. As mensagens novas chegam normalmente. Para trazer o histórico, desconecte o número no app e conecte de novo pelo botão Conectar com o Facebook.",
    });
  }
  return conta;
}

/**
 * Sem o marco `meta_sync` ninguém retoma: a varredura só olha sessão que o tem, e
 * o histórico de 180 dias se perderia calado. O aviso é o único rastro na tela.
 * Nunca lança: quem chama já está tratando uma falha.
 */
async function avisarQueOHistoricoNaoComecou(
  admin: SupabaseClient,
  organizationId: string,
  apelido: string | null,
): Promise<void> {
  const quem = apelido ? `Conexão "${apelido}"` : "Número oficial";
  try {
    await registrarAviso(admin, organizationId, {
      kind: "channel_number_alert",
      severity: "warn",
      title: `${quem}: o histórico do app WhatsApp Business não começou a ser trazido`,
      body: "O número conectou e as mensagens novas chegam normalmente, mas o pedido de contatos e conversas do app não pôde começar. Para trazer o histórico, desconecte o número no app e conecte de novo pelo botão Conectar com o Facebook.",
    });
  } catch (e) {
    logger.error("meta.sincronizacao_do_app.aviso_do_inicio_falhou", {
      organizationId,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

/** Na conexão em coexistência: começa o prazo de 24 h e faz os dois pedidos. */
export async function iniciarSincronizacaoDoApp(
  admin: SupabaseClient,
  sessao: SessaoDaSincronizacao,
  agora: Date,
): Promise<{ pedidos: number; falhas: number; vencidos: number }> {
  const inicio: MetaSync = { onboarding_em: agora.toISOString() };
  // Reconectar em coexistência é um onboarding novo: o estado anterior não vale.
  let erro: string | null;
  try {
    const { error } = await admin
      .from("channel_sessions")
      .update({ metadata: { ...(sessao.metadata ?? {}), meta_sync: inicio } })
      .eq("id", sessao.id)
      .eq("organization_id", sessao.organization_id);
    erro = error?.message ?? null;
  } catch (e) {
    erro = e instanceof Error ? e.message : String(e);
  }
  if (erro !== null) {
    // Sem o marco, o prazo de 24 h nem começa e a varredura não tem o que retomar.
    logger.error("meta.sincronizacao_do_app.inicio_falhou", { organizationId: sessao.organization_id, error: erro });
    await avisarQueOHistoricoNaoComecou(admin, sessao.organization_id, sessao.display_name ?? sessao.phone_number ?? null);
    return { pedidos: 0, falhas: 0, vencidos: 0 };
  }
  return sincronizarDadosDoApp(admin, { ...sessao, metadata: { ...(sessao.metadata ?? {}), meta_sync: inicio } }, agora);
}

/**
 * Depois da conexão em coexistência aceita: acha a sessão gravada pelo número e
 * começa a sincronização. Nunca lança — a conexão já foi aceita, e o pedido que
 * falhar a varredura de 5 em 5 minutos refaz dentro das 24 h.
 */
export async function iniciarSincronizacaoDaConexao(
  admin: SupabaseClient,
  alvo: { organizationId: string; phoneNumberId: string },
  agora: Date,
): Promise<void> {
  // Depois de chegar a `iniciarSincronizacaoDoApp`, o marco é dele: ele avisa se
  // não gravar, e uma exceção posterior a varredura refaz (o marco já existe).
  let chegouAoInicio = false;
  try {
    const base = () =>
      admin
        .from("channel_sessions")
        .select("id, organization_id, meta_phone_number_id, display_name, phone_number, metadata")
        .eq("organization_id", alvo.organizationId)
        .eq("provider", CHANNEL_PROVIDER_META)
        .eq("meta_phone_number_id", alvo.phoneNumberId);
    const { data, error } = await queryTolerantToMissingArchived(
      () => base().is(ARCHIVED_AT, null).maybeSingle(),
      () => base().maybeSingle(),
    );
    if (error || !data) {
      logger.error("meta.sincronizacao_do_app.sessao_nao_lida", {
        organizationId: alvo.organizationId,
        error: error?.message ?? "sem_sessao",
      });
      await avisarQueOHistoricoNaoComecou(admin, alvo.organizationId, null);
      return;
    }
    chegouAoInicio = true;
    await iniciarSincronizacaoDoApp(admin, data as unknown as SessaoDaSincronizacao, agora);
  } catch (e) {
    logger.error("meta.sincronizacao_do_app.inicio_lancou", {
      organizationId: alvo.organizationId,
      error: e instanceof Error ? e.message : String(e),
    });
    if (!chegouAoInicio) await avisarQueOHistoricoNaoComecou(admin, alvo.organizationId, null);
  }
}

/** Webhook `history` com erro 2593109: a empresa não compartilhou o histórico. */
export async function registrarRecusaDoHistorico(
  admin: SupabaseClient,
  alvo: { organizationId: string; channelSessionId: string },
  agora: Date,
): Promise<"registrada" | "sem_sessao" | "falhou"> {
  const gravado = await gravarMetaSync(admin, alvo, {
    history: { pedido_em: agora.toISOString(), estado: "recusado", erro: "2593109" },
  });
  if (typeof gravado !== "object") return gravado;
  await registrarAviso(admin, alvo.organizationId, {
    kind: "channel_number_alert",
    severity: "info",
    title: `Conexão "${gravado.apelido}": o histórico de conversas não foi compartilhado`,
    body: "No app WhatsApp Business, a empresa escolheu não compartilhar o histórico de conversas com o CRM. As mensagens novas chegam normalmente; só as antigas ficam de fora.",
  });
  return "registrada";
}
