/**
 * EDITAR E APAGAR uma definição aprovada, pela tela — o que o adapter já sabia
 * fazer desde que o canal entrou (`templates.update` / `templates.remove`) e a
 * tela não oferecia. Quem opera tinha de ir à plataforma do provedor para trocar
 * uma vírgula ou tirar um modelo velho da lista.
 *
 * As duas rotas de modelos do canal intermediado (`partner` e `graph-partner`)
 * usam este módulo: a regra é uma só, e duas cópias envelheceriam separadas.
 *
 * ─── Apagar pergunta antes: onde o modelo está em uso ──────────────────────
 *
 * Um modelo aprovado é referenciado por id no grafo dos follow-ups
 * (`template_id` / `fallback_template_id`) e por NOME no prompt do agente
 * (`send_template`). Apagar sem avisar faria o passo do fluxo pular e o agente
 * errar o envio — em silêncio, dias depois. Por isso o apagar sem
 * `confirmado: true` devolve a lista de usos, e a tela pede a confirmação com
 * ela à vista.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { logger } from "@/lib/logger";

import type { ChannelTemplateOps } from "./types";

export const acaoEditarSchema = z.object({
  acao: z.literal("editar"),
  name: z.string().trim().min(1).max(512),
  language: z.string().trim().min(2).max(15),
  components: z.array(z.record(z.string(), z.unknown())).min(1).max(10),
});

export const acaoApagarSchema = z.object({
  acao: z.literal("apagar"),
  name: z.string().trim().min(1).max(512),
  language: z.string().trim().min(2).max(15),
  /** `true` = quem opera já viu os usos e decidiu apagar assim mesmo. */
  confirmado: z.boolean().default(false),
});

export type AcaoDeGestao = z.infer<typeof acaoEditarSchema> | z.infer<typeof acaoApagarSchema>;

export interface EscopoDaGestao {
  orgId: string;
  sessionId: string;
  sessionRef: string;
  /**
   * Só o canal OFICIAL: a WABA desta sessão. O sync oficial grava o espelho por
   * `waba_id` e deixa `channel_session_id` NULO (ver `linha-do-espelho.ts`), então
   * filtrar pela conexão não acharia nenhuma linha dele — o apagar não tirava o
   * modelo do espelho e o "em uso" não via os follow-ups que apontam para ele.
   */
  wabaOficial?: string;
}

/**
 * As linhas do espelho deste modelo NESTA conexão. É a mesma régua que decide se
 * a conexão pode editar/apagar o modelo: o espelho é da organização inteira, e o
 * homônimo de outra conexão é de outra conta.
 */
export async function linhasDoModeloNaConexao(
  admin: SupabaseClient,
  escopo: EscopoDaGestao,
  alvo: { name: string; language: string },
): Promise<string[]> {
  const base = admin
    .from("meta_templates")
    .select("id")
    .eq("organization_id", escopo.orgId)
    .eq("name", alvo.name)
    .eq("language", alvo.language);
  const { data, error } = await (escopo.wabaOficial
    ? base.is("channel_session_id", null).eq("waba_id", escopo.wabaOficial)
    : base.eq("channel_session_id", escopo.sessionId));
  if (error) throw new Error(`modelo_espelho: ${error.message}`);
  return ((data ?? []) as { id: string }[]).map((l) => l.id);
}

/**
 * Onde o modelo é usado, em frases para a tela (pt; a rota traduz os rótulos).
 * Lê só o que VALE hoje: a versão ativa e o rascunho de cada follow-up, e a
 * versão publicada de cada agente.
 */
export async function usosDoModelo(
  admin: SupabaseClient,
  orgId: string,
  alvo: { name: string; ids: string[] },
): Promise<{ tipo: "fluxo" | "agente"; nome: string }[]> {
  const usos: { tipo: "fluxo" | "agente"; nome: string }[] = [];

  if (alvo.ids.length > 0) {
    const { data: ponteiros, error } = await admin
      .from("followup_flow_pointers")
      .select("name, active_version_id, draft_graph")
      .eq("organization_id", orgId);
    if (error) throw new Error(`usos_fluxos: ${error.message}`);
    const lista = (ponteiros ?? []) as { name: string; active_version_id: string | null; draft_graph: unknown }[];
    const ativas = lista.map((p) => p.active_version_id).filter((v): v is string => !!v);
    const grafos = new Map<string, string>();
    if (ativas.length > 0) {
      const { data: versoes, error: ev } = await admin
        .from("followup_flow_versions")
        .select("id, graph")
        .eq("organization_id", orgId)
        .in("id", ativas);
      if (ev) throw new Error(`usos_versoes: ${ev.message}`);
      for (const v of (versoes ?? []) as { id: string; graph: unknown }[]) grafos.set(v.id, JSON.stringify(v.graph));
    }
    for (const p of lista) {
      const textos = [JSON.stringify(p.draft_graph ?? null), p.active_version_id ? (grafos.get(p.active_version_id) ?? "") : ""];
      if (alvo.ids.some((id) => textos.some((t) => t.includes(id)))) usos.push({ tipo: "fluxo", nome: p.name });
    }
  }

  const { data: agentes, error: ea } = await admin
    .from("ai_agents")
    .select("name, published_version_id")
    .eq("organization_id", orgId)
    .not("published_version_id", "is", null);
  if (ea) throw new Error(`usos_agentes: ${ea.message}`);
  const publicados = (agentes ?? []) as { name: string; published_version_id: string }[];
  if (publicados.length > 0) {
    const { data: versoes, error: ev } = await admin
      .from("ai_agent_versions")
      .select("id, system_prompt")
      .eq("organization_id", orgId)
      .in("id", publicados.map((a) => a.published_version_id));
    if (ev) throw new Error(`usos_prompts: ${ev.message}`);
    const prompt = new Map(((versoes ?? []) as { id: string; system_prompt: string | null }[]).map((v) => [v.id, v.system_prompt ?? ""]));
    for (const a of publicados) {
      if ((prompt.get(a.published_version_id) ?? "").includes(alvo.name)) usos.push({ tipo: "agente", nome: a.name });
    }
  }
  return usos;
}

/** Campanha que ainda vai enviar. Rascunho escolhe outro modelo; a concluída já enviou. */
const CAMPANHA_QUE_AINDA_ENVIA = ["preparing", "ready", "scheduled", "running", "paused"];

/**
 * Campanhas que ainda vão enviar com este modelo, nesta conexão (no oficial, em
 * qualquer número da MESMA conta: o modelo é da conta). Editar devolve o modelo
 * para análise e apagar o tira do ar; nos dois casos a campanha falharia inteira,
 * então isto não é confirmável, ao contrário de `usosDoModelo`.
 */
async function campanhasQueUsamOModelo(
  admin: SupabaseClient,
  escopo: EscopoDaGestao,
  alvo: { name: string; language: string },
): Promise<string[]> {
  const { data, error } = await admin
    .from("campaigns")
    .select("name, channel_session_id")
    .eq("organization_id", escopo.orgId)
    .eq("provider_template_name", alvo.name)
    .eq("provider_template_language", alvo.language)
    .in("status", CAMPANHA_QUE_AINDA_ENVIA);
  if (error) throw new Error(`usos_campanhas: ${error.message}`);
  const campanhas = (data ?? []) as { name: string; channel_session_id: string | null }[];
  if (campanhas.length === 0) return [];

  const conexoes = new Set([escopo.sessionId]);
  if (escopo.wabaOficial) {
    const { data: irmas, error: ei } = await admin
      .from("channel_sessions")
      .select("id")
      .eq("organization_id", escopo.orgId)
      .eq("meta_waba_id", escopo.wabaOficial);
    if (ei) throw new Error(`usos_campanhas_conexoes: ${ei.message}`);
    for (const s of (irmas ?? []) as { id: string }[]) conexoes.add(s.id);
  }
  return campanhas.filter((c) => conexoes.has(c.channel_session_id ?? "")).map((c) => c.name);
}

export type ResultadoDaGestao =
  | { ok: true; acao: "editar" | "apagar"; espelhoPendente?: true }
  | { ok: false; codigo: "em_uso"; usos: { tipo: "fluxo" | "agente"; nome: string }[] }
  | { ok: false; codigo: "em_campanha"; campanhas: string[] };

/** A recusa pronta para o `fail()` das três rotas de modelos. `t` traduz para quem chamou. */
export function recusaDaGestao(
  r: Extract<ResultadoDaGestao, { ok: false }>,
  t: (texto: string) => string,
): { code: string; message: string; details: Record<string, unknown> } {
  if (r.codigo === "em_campanha") {
    const nomes = r.campanhas.map((n) => `«${n}»`).join(", ");
    return {
      code: "template_in_use_by_campaign",
      message: `${t("Este modelo está em uma campanha que ainda vai enviar:")} ${nomes}. ${t("Cancele ou conclua a campanha antes.")}`,
      details: { campanhas: r.campanhas },
    };
  }
  // Apagar um modelo em uso faria o passo do follow-up pular e o agente errar o
  // envio, em silêncio. A tela mostra ONDE e pede a confirmação.
  return {
    code: "template_in_use",
    message: t("Este modelo está em uso. Confirme para apagar assim mesmo."),
    details: { usos: r.usos.map((u) => `${u.tipo === "fluxo" ? t("Follow-up") : t("Agente")} «${u.nome}»`) },
  };
}

/**
 * Executa a edição ou o apagamento. Erro da plataforma SOBE com o texto dela —
 * é ele que diz "editado demais nesta semana" ou "nome inválido", e a rota o
 * entrega inteiro à tela, como no criar.
 */
export async function executarGestao(
  ops: ChannelTemplateOps,
  admin: SupabaseClient,
  escopo: EscopoDaGestao,
  corpo: AcaoDeGestao,
): Promise<ResultadoDaGestao> {
  const campanhas = await campanhasQueUsamOModelo(admin, escopo, corpo);
  if (campanhas.length > 0) return { ok: false, codigo: "em_campanha", campanhas };

  if (corpo.acao === "editar") {
    await ops.update({
      organizationId: escopo.orgId,
      sessionRef: escopo.sessionRef,
      name: corpo.name,
      language: corpo.language,
      patch: { components: corpo.components },
    });
    return { ok: true, acao: "editar" };
  }

  const ids = await linhasDoModeloNaConexao(admin, escopo, corpo);

  if (!corpo.confirmado) {
    const usos = await usosDoModelo(admin, escopo.orgId, { name: corpo.name, ids });
    if (usos.length > 0) return { ok: false, codigo: "em_uso", usos };
  }

  try {
    await ops.remove({
      organizationId: escopo.orgId,
      sessionRef: escopo.sessionRef,
      name: corpo.name,
      language: corpo.language,
    });
  } catch (err) {
    // A variante já não existe na conta: apagada por fora, ou numa tentativa
    // anterior cujo espelho falhou. O pedido está cumprido; relançar deixava a
    // linha no espelho e o "Apagar" dando erro para sempre.
    if (!(err instanceof Error && /_variante_ausente:/.test(err.message))) throw err;
  }
  // O sincronizar só ACRESCENTA modelos desta conta (ausência na lista pode ser
  // erro transitório); o apagado sai do espelho aqui, porque aqui sabemos que
  // ele deixou de existir.
  if (ids.length > 0) {
    const { error: ed } = await admin
      .from("meta_templates")
      .delete()
      .eq("organization_id", escopo.orgId)
      .in("id", ids);
    if (ed) {
      // Na plataforma já foi: responder erro faria a pessoa tentar de novo um
      // apagamento feito. O espelho sai na próxima tentativa (variante ausente).
      logger.error("[gestao-de-modelos] apagado na plataforma, espelho não", {
        organization_id: escopo.orgId,
        modelo: corpo.name,
        idioma: corpo.language,
        erro: ed.message,
      });
      return { ok: true, acao: "apagar", espelhoPendente: true };
    }
  }
  return { ok: true, acao: "apagar" };
}
