/**
 * A estimativa de UMA campanha (F3.4b): monta a entrada de `estimarTermino` com
 * as mesmas peças que a rodada usa para decidir se manda — a janela e os tetos
 * da campanha, o fuso do número principal (`ritmoDaCampanhaAgora` em
 * `rodada.ts`) e, nas campanhas com modelo, o limite de 24 h da Meta.
 *
 * A tela mostra o que sai daqui; a rodada nunca lê. Errar aqui é prazo errado
 * na tela, nunca mensagem a mais ou a menos.
 *
 * O limite da Meta é o GRAVADO na conexão (sem ir à Graph): a tela atualiza a
 * cada 10 s, e uma ida à Meta por atualização gastaria cota por nada.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { dayStartInTz } from "@/lib/agent-engine/pacing/engine";
import { loadChannelKnobs } from "@/lib/agent-engine/pacing/store";
import { CHANNEL_PROVIDER_META } from "@/lib/channels/capabilities";
import { lerLimite, limiteDaOrganizacao } from "@/lib/channels/meta/qualidade-do-numero";

import { estimarTermino, ritmoPorMinutoEfetivo, type EntradaDaEstimativa, type Estimativa } from "./estimativa";
import { intervaloDoRitmo } from "./rajada";

export interface CampanhaParaEstimar {
  velocidade: string | null;
  ritmo_por_minuto: number | null;
  intervalo_segundos: number | null;
  intervalo_max_segundos: number | null;
  janela_inicio_hora: number | null;
  janela_fim_hora: number | null;
  teto_diario: number | null;
  teto_horario: number | null;
}

const DEZ_MIN = 10 * 60_000;

export function entradaDaCampanha(e: {
  campanha: CampanhaParaEstimar;
  restantes: number;
  enviadasHoje: number;
  enviadosUltimos10Min: number;
  agora: Date;
  fuso: string;
  limiteMeta: { limite: number; usados: number } | null;
}): EntradaDaEstimativa {
  const c = e.campanha;
  const rapida = c.velocidade === "rapida";
  const porMinuto =
    c.velocidade === "transmissao"
      ? 0
      : ritmoPorMinutoEfetivo({
          configuradoPorMinuto: rapida ? 60_000 / intervaloDoRitmo(c.ritmo_por_minuto) : null,
          intervaloSegundos: rapida ? null : c.intervalo_segundos,
          intervaloMaxSegundos: rapida ? null : c.intervalo_max_segundos,
          enviadosUltimos10Min: e.enviadosUltimos10Min,
        });
  return {
    restantes: e.restantes,
    porMinuto,
    agora: e.agora,
    fuso: e.fuso,
    janela:
      c.janela_inicio_hora !== null && c.janela_fim_hora !== null
        ? { inicioHora: c.janela_inicio_hora, fimHora: c.janela_fim_hora }
        : null,
    tetoDiario: c.teto_diario,
    enviadasHoje: e.enviadasHoje,
    tetoHorario: c.teto_horario,
    limiteMeta24h: e.limiteMeta?.limite ?? null,
    usadosMeta24h: e.limiteMeta?.usados ?? 0,
  };
}

/** O limite de 24 h que a rodada aplicaria, pelo valor gravado. `null` = não se aplica. */
async function limiteMetaGravado(
  admin: SupabaseClient,
  organizationId: string,
  agora: Date,
): Promise<{ limite: number; usados: number } | null> {
  const { data, error } = await admin
    .from("channel_sessions")
    .select("meta_messaging_limit")
    .eq("organization_id", organizationId)
    .eq("provider", CHANNEL_PROVIDER_META)
    .is("archived_at", null);
  if (error) throw new Error(`limite da Meta: ${error.message}`);
  const linhas = (data ?? []) as Array<{ meta_messaging_limit: string | null }>;
  if (linhas.length === 0) return null;
  const { limite } = limiteDaOrganizacao(linhas.map((l) => lerLimite(l.meta_messaging_limit)));
  if (limite === Number.POSITIVE_INFINITY) return null;
  const usados = await admin.rpc("fn_meta_contatos_abordados_24h", {
    p_organization_id: organizationId,
    p_desde: new Date(agora.getTime() - 24 * 3_600_000).toISOString(),
  });
  if (usados.error) throw new Error(`contatos em 24 h: ${usados.error.message}`);
  return { limite, usados: Number(usados.data ?? 0) };
}

/**
 * `db` é o client de quem pediu (a RLS corta a campanha e os destinatários);
 * `admin` lê só o limite da Meta da organização, que vem da autenticação.
 */
export async function estimativaDaCampanha(
  db: SupabaseClient,
  admin: SupabaseClient,
  campanha: CampanhaParaEstimar & {
    id: string;
    organization_id: string;
    channel_session_id: string | null;
    message_mode: string | null;
  },
  agora: Date,
): Promise<Estimativa> {
  // Campanha de e-mail não tem número nem ritmo de número para estimar.
  if (!campanha.channel_session_id) return { tipo: "sem_previsao" };
  const knobs = await loadChannelKnobs(getRequestPool(), campanha.organization_id, campanha.channel_session_id);
  const fuso = knobs.knobs.timezone;
  const contar = async (filtro: (q: ReturnType<typeof base>) => ReturnType<typeof base>) => {
    const { count, error } = await filtro(base());
    if (error) throw new Error(`destinatários da campanha: ${error.message}`);
    return count ?? 0;
  };
  const base = () =>
    db
      .from("campaign_recipients")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", campanha.organization_id)
      .eq("campaign_id", campanha.id);
  const [restantes, enviadasHoje, enviadosUltimos10Min] = await Promise.all([
    contar((q) => q.eq("eligibility_status", "eligible").in("status", ["pending", "queued", "sending"])),
    contar((q) => q.gte("sent_at", dayStartInTz(agora, fuso).toISOString())),
    contar((q) => q.gte("sent_at", new Date(agora.getTime() - DEZ_MIN).toISOString())),
  ]);
  if (restantes <= 0) return { tipo: "nada" };
  const limiteMeta =
    campanha.message_mode === "template" ? await limiteMetaGravado(admin, campanha.organization_id, agora) : null;
  return estimarTermino(
    entradaDaCampanha({ campanha, restantes, enviadasHoje, enviadosUltimos10Min, agora, fuso, limiteMeta }),
  );
}
