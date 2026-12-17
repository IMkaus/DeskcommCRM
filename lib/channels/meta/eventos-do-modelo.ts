/**
 * Os eventos de MODELO do webhook oficial direto, aplicados ao espelho.
 *
 * Toda escrita casa por organização da sessão + conta + nome + idioma: o corpo do
 * webhook diz QUAL modelo, nunca DE QUEM. E nada aqui lança: 5xx faria a Meta
 * reentregar o mesmo evento por horas; a falha vira log e `modelo_nao_atualizado`,
 * e a próxima sincronização conserta o espelho.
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

/** O que o evento faz com a coluna `status`. `null` = o modelo segue como estava. */
function statusGravado(event: string): string | null {
  // Sinalizado ainda pode ser enviado; quem tira do ar é o DISABLED que pode vir depois.
  if (event === "FLAGGED") return null;
  if (event === "UNARCHIVED") return "APPROVED";
  return event;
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
      .eq("language", e.templateLanguage);

  if (e.kind === "template_quality") {
    const { data, error } = await atualizar({ quality_score: e.quality }).select("id");
    if (error) registrarFalha(alvo, e, error.message);
    return (data?.length ?? 0) > 0 ? "modelo:qualidade" : NAO_ATUALIZADO;
  }

  if (e.kind === "template_category") {
    if (!e.previous) {
      const aviso = avisoDaCategoria({ ...e, de: null, para: e.category, feita: false });
      return desfechoDoAviso(await gravarAvisoDoModelo(admin, alvo, aviso));
    }
    return trocarCategoria(e.category, e.previous);
  }

  const status = statusGravado(e.event);
  const update = atualizar({
    ...(status ? { status, rejected_reason: e.reason } : {}),
    ...(e.eventAt ? { status_event_at: e.eventAt } : {}),
  });
  // A ordem é decidida no WHERE: dois eventos simultâneos não conseguem, os dois, ler o
  // carimbo velho e escrever por cima um do outro.
  const { data, error } = await (
    e.eventAt ? update.or(`status_event_at.is.null,status_event_at.lte.${e.eventAt}`) : update
  ).select("id");
  if (error) registrarFalha(alvo, e, error.message);
  if (error || !data?.length) return NAO_ATUALIZADO;

  if (e.category) await trocarCategoria(e.category, null);
  await fecharAvisosSuperados(admin, alvo, e, agora);
  return desfechoDoAviso(await avisarStatusDoModelo(admin, alvo, e));

  /** Troca só quando é outra; a reentrega não pode trocar a "anterior" pela própria atual. */
  async function trocarCategoria(para: string, anterior: string | null): Promise<string> {
    const { data: linha, error: erroDaLeitura } = await admin
      .from("meta_templates")
      .select("id, category")
      .eq("organization_id", alvo.organizationId)
      .eq("waba_id", alvo.wabaId)
      .eq("name", e.templateName)
      .eq("language", e.templateLanguage)
      .limit(1)
      .maybeSingle();
    if (erroDaLeitura) registrarFalha(alvo, e, erroDaLeitura.message);
    if (erroDaLeitura || !linha) return NAO_ATUALIZADO;
    const atual = (linha as { category: string | null }).category;
    if (atual === para) return "modelo";

    const de = atual ?? anterior;
    const { error: erroDaTroca } = await atualizar({
      category: para,
      ...(de ? { previous_category: de, category_changed_at: agora } : {}),
    });
    if (erroDaTroca) {
      registrarFalha(alvo, e, erroDaTroca.message);
      return NAO_ATUALIZADO;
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
  const titulos = titulosSuperados(e);
  if (titulos.length === 0) return;
  const { error } = await admin
    .from("agent_inbox_items")
    .update({ status: "resolved", resolved_at: agora })
    .eq("organization_id", alvo.organizationId)
    .eq("kind", KIND_DO_AVISO_DO_MODELO)
    .eq("ref_kind", "channel_session")
    .eq("ref_id", alvo.channelSessionId)
    .eq("status", "open")
    .in("title", titulos);
  if (error) registrarFalha(alvo, e, error.message);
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
