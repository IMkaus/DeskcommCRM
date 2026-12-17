/**
 * Os eventos de MODELO do webhook oficial direto, aplicados ao espelho.
 *
 * Toda escrita casa por organização da sessão + conta + nome + idioma, só nas linhas do
 * canal oficial direto: o corpo do webhook diz QUAL modelo, nunca DE QUEM.
 *
 * Nada aqui lança. Mas banco que falha devolve `MODELO_REENTREGAR`, e a rota responde
 * 503: nenhuma rotina sincroniza modelos sozinha, então um APPROVED perdido deixava o
 * modelo "em análise" até alguém clicar em "Conferir agora". A reentrega é segura — a
 * ordem mora no WHERE e o aviso tem dedup. Falha do AVISO não pede reentrega: o
 * espelho, que é o que a tela usa, já está certo (ver `aviso-do-modelo.ts`).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import {
  avisarStatusDoModelo,
  avisoDaCategoria,
  desfechoDoAviso,
  gravarAvisoDoModelo,
  KIND_DO_AVISO_DO_MODELO,
  titulosSuperados,
  type AlvoDoAviso,
} from "./aviso-do-modelo";
import type { TemplateEvent, TemplateStatusEvent } from "./webhook";

export type AlvoDoModelo = AlvoDoAviso & { wabaId: string };

const NAO_ATUALIZADO = "modelo_nao_atualizado";
const FORA_DO_ESPELHO = "modelo_fora_do_espelho";
/** O banco falhou: a rota pede à Meta que mande o lote de novo. */
export const MODELO_REENTREGAR = "modelo_reentregar";

const SITUACOES_DA_COLUNA = new Set([
  "APPROVED", "REJECTED", "PENDING", "PAUSED", "DISABLED", "IN_APPEAL",
  "PENDING_DELETION", "ARCHIVED", "DELETED", "LIMIT_EXCEEDED",
]);

/**
 * O que o evento faz com a coluna `status`: `null` = o modelo segue como estava;
 * `undefined` = situação que o produto não conhece, e que não vai crua para a coluna
 * (a tela e o envio decidem pelo valor dela).
 */
function statusGravado(event: string): string | null | undefined {
  // Sinalizado ainda pode ser enviado; quem tira do ar é o DISABLED que pode vir depois.
  if (event === "FLAGGED") return null;
  if (event === "UNARCHIVED" || event === "REINSTATED") return "APPROVED";
  return SITUACOES_DA_COLUNA.has(event) ? event : undefined;
}

export async function aplicarEventoDoModelo(
  admin: SupabaseClient,
  alvo: AlvoDoModelo,
  e: TemplateEvent,
): Promise<string> {
  const agora = new Date().toISOString();
  const atualizar = (patch: Record<string, unknown>) =>
    admin
      .from("meta_templates")
      .update({ ...patch, updated_at: agora })
      .eq("organization_id", alvo.organizationId)
      .eq("waba_id", alvo.wabaId)
      .eq("name", e.templateName)
      .eq("language", e.templateLanguage)
      .is("channel_session_id", null);
  const lerLinha = () =>
    admin
      .from("meta_templates")
      .select("id, category")
      .eq("organization_id", alvo.organizationId)
      .eq("waba_id", alvo.wabaId)
      .eq("name", e.templateName)
      .eq("language", e.templateLanguage)
      .is("channel_session_id", null)
      .limit(1)
      .maybeSingle();
  /** Zero linhas: o modelo não está no espelho, ou o evento chegou atrasado. Só o primeiro deixa rastro. */
  const semLinha = async (): Promise<string> => {
    const { data: linha, error } = await lerLinha();
    if (error) {
      registrarFalha(alvo, e, error.message);
      return MODELO_REENTREGAR;
    }
    if (linha) return NAO_ATUALIZADO;
    registrarForaDoEspelho(alvo, e);
    return FORA_DO_ESPELHO;
  };

  if (e.kind === "template_quality") {
    const { data, error } = await atualizar({ quality_score: e.quality }).select("id");
    if (error) {
      registrarFalha(alvo, e, error.message);
      return MODELO_REENTREGAR;
    }
    return (data?.length ?? 0) > 0 ? "modelo:qualidade" : semLinha();
  }

  if (e.kind === "template_category") {
    if (!e.previous) {
      // Aviso que manda abrir uma lista onde o modelo não aparece só confunde.
      const { data: linha, error } = await lerLinha();
      if (error) {
        registrarFalha(alvo, e, error.message);
        return MODELO_REENTREGAR;
      }
      if (!linha) {
        registrarForaDoEspelho(alvo, e);
        return FORA_DO_ESPELHO;
      }
      const aviso = avisoDaCategoria({ ...e, de: null, para: e.category, feita: false });
      return desfechoDoAviso(await gravarAvisoDoModelo(admin, alvo, aviso));
    }
    return trocarCategoria(e.category, e.previous);
  }

  const status = statusGravado(e.event);
  if (status === undefined) {
    logger.warn("[meta.modelo] situação desconhecida, espelho mantido", {
      organization_id: alvo.organizationId,
      channel_session_id: alvo.channelSessionId,
      modelo: e.templateName,
      situacao: e.event,
    });
    return "modelo:situacao_desconhecida";
  }
  const update = atualizar({
    ...(status ? { status, rejected_reason: e.reason } : {}),
    ...(e.eventAt ? { status_event_at: e.eventAt } : {}),
  });
  // A ordem é decidida no WHERE: dois eventos simultâneos não conseguem, os dois, ler o
  // carimbo velho e escrever por cima um do outro.
  const { data, error } = await (
    e.eventAt ? update.or(`status_event_at.is.null,status_event_at.lte.${e.eventAt}`) : update
  ).select("id");
  if (error) {
    registrarFalha(alvo, e, error.message);
    return MODELO_REENTREGAR;
  }
  if (!data?.length) return semLinha();

  if (e.category) await trocarCategoria(e.category, null);
  await fecharAvisosSuperados(admin, alvo, e, agora);
  return desfechoDoAviso(await avisarStatusDoModelo(admin, alvo, e));

  /** Troca só quando é outra; a reentrega não pode trocar a "anterior" pela própria atual. */
  async function trocarCategoria(para: string, anterior: string | null): Promise<string> {
    const { data: linha, error: erroDaLeitura } = await lerLinha();
    if (erroDaLeitura) {
      registrarFalha(alvo, e, erroDaLeitura.message);
      return MODELO_REENTREGAR;
    }
    if (!linha) {
      registrarForaDoEspelho(alvo, e);
      return FORA_DO_ESPELHO;
    }
    const atual = (linha as { category: string | null }).category;
    if (atual === para) return "modelo";

    const de = atual ?? anterior;
    const { error: erroDaTroca } = await atualizar({
      category: para,
      ...(de ? { previous_category: de, category_changed_at: agora } : {}),
    });
    if (erroDaTroca) {
      registrarFalha(alvo, e, erroDaTroca.message);
      return MODELO_REENTREGAR;
    }
    if (!de) return "modelo";
    const aviso = avisoDaCategoria({ ...e, de, para, feita: true });
    return desfechoDoAviso(await gravarAvisoDoModelo(admin, alvo, aviso));
  }
}

/** O aviso "rejeitado" aberto depois de o modelo ser aprovado manda corrigir o que já está certo. */
async function fecharAvisosSuperados(
  admin: SupabaseClient,
  alvo: AlvoDoModelo,
  e: TemplateStatusEvent,
  agora: string,
): Promise<void> {
  // Um `eq` por título, nunca `in`: todo título tem aspas e parênteses, e o PostgREST
  // não interpreta `in.("Modelo "x" (pt_BR): …")` — o filtro falhava e nada fechava.
  for (const titulo of titulosSuperados(e)) {
    const { error } = await admin
      .from("agent_inbox_items")
      .update({ status: "resolved", resolved_at: agora })
      .eq("organization_id", alvo.organizationId)
      .eq("kind", KIND_DO_AVISO_DO_MODELO)
      .eq("ref_kind", "channel_session")
      .eq("ref_id", alvo.channelSessionId)
      .eq("status", "open")
      .eq("title", titulo);
    if (error) registrarFalha(alvo, e, error.message);
  }
}

function registrarForaDoEspelho(alvo: AlvoDoModelo, e: TemplateEvent): void {
  logger.warn("[meta.modelo] evento de modelo fora do espelho; \"Conferir agora\" traz o modelo", {
    organization_id: alvo.organizationId,
    channel_session_id: alvo.channelSessionId,
    evento: e.kind,
    modelo: e.templateName,
    idioma: e.templateLanguage,
  });
}

function registrarFalha(alvo: AlvoDoModelo, e: TemplateEvent, erro: string): void {
  logger.error("[meta.modelo] evento de modelo não aplicado", {
    organization_id: alvo.organizationId,
    channel_session_id: alvo.channelSessionId,
    evento: e.kind,
    modelo: e.templateName,
    erro,
  });
}
