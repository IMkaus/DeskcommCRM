/**
 * O que UMA rodada de campanha compartilha entre as campanhas dela (F3.2).
 *
 * ── Qualidade, lida uma vez por número ───────────────────────────────────────
 *
 * A rajada envia vários por segundo, e cada envio passa pelo rodízio. Conferir a
 * qualidade a cada envio seria uma consulta por número por mensagem; aqui ela é
 * lida uma vez por rodada (e a própria conferência tem cache de 1 h).
 *
 * ── O freio do limite de 24 h, COMPARTILHADO ────────────────────────────────
 *
 * O limite da Meta é da organização (o menor entre os números oficiais), e não
 * de uma campanha: duas campanhas da mesma organização correndo na mesma rodada
 * gastam o mesmo saldo. `usados24h` é lido UMA vez por organização e rodada, e
 * vive num objeto que todas as campanhas da organização recebem — o mesmo
 * objeto, não uma cópia. `reservarNoFreio` confere e soma sem `await` no meio,
 * então as faixas concorrentes da rajada não passam juntas pelo último lugar.
 *
 * Limite alcançado é ESPERA (`ritmo:limite_meta`), nunca pausa: o saldo volta
 * sozinho conforme a janela de 24 h anda.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  conferirQualidade,
  limiteDaOrganizacao,
  numerosOficiaisDaOrganizacao,
  type QualidadeConferida,
} from "@/lib/channels/meta/qualidade-do-numero";
import { logger } from "@/lib/logger";

export interface FreioDoLimite {
  usados: number;
  limite: number;
  /** O limite não foi lido da Meta: vale o presumido, e a tela avisa. */
  presumido: boolean;
}

/** Cabe mais um contato? Se cabe, já conta. Síncrona de propósito. */
export function reservarNoFreio(freio: FreioDoLimite): boolean {
  if (freio.usados >= freio.limite) return false;
  freio.usados += 1;
  return true;
}

export interface ContextoDaRodada {
  qualidade(organizationId: string, sessionId: string): Promise<QualidadeConferida>;
  freio(organizationId: string): Promise<FreioDoLimite>;
}

export interface DependenciasDoContexto {
  conferir: typeof conferirQualidade;
  numerosOficiais: typeof numerosOficiaisDaOrganizacao;
}

const DIA_MS = 24 * 60 * 60 * 1000;

export function criarContextoDaRodada(
  admin: SupabaseClient,
  agora: Date,
  dep: DependenciasDoContexto = { conferir: conferirQualidade, numerosOficiais: numerosOficiaisDaOrganizacao },
): ContextoDaRodada {
  const qualidades = new Map<string, Promise<QualidadeConferida>>();
  const freios = new Map<string, Promise<FreioDoLimite>>();

  const qualidade = (organizationId: string, sessionId: string) => {
    const chave = `${organizationId}:${sessionId}`;
    let p = qualidades.get(chave);
    if (!p) {
      p = dep.conferir(admin, { organizationId, sessionId }, { agora });
      qualidades.set(chave, p);
    }
    return p;
  };

  const lerFreio = async (organizationId: string): Promise<FreioDoLimite> => {
    const numeros = await dep.numerosOficiais(admin, organizationId);
    const qs = await Promise.all(numeros.map((s) => qualidade(organizationId, s)));
    const { limite, presumido } = limiteDaOrganizacao(qs.map((q) => (q.oficial ? q.limite : null)));
    const { data, error } = await admin.rpc("fn_meta_contatos_abordados_24h", {
      p_organization_id: organizationId,
      p_desde: new Date(agora.getTime() - DIA_MS).toISOString(),
    });
    if (error) {
      // Falha aberta, como a qualidade: sem a contagem, o freio começa do zero
      // desta rodada. Quem segura o excesso, se houver, é a própria Meta.
      logger.warn("[campanha] contagem do limite de 24 h falhou; freio começa do zero", {
        organization_id: organizationId,
        codigo: error.code,
      });
    }
    const usados = error ? 0 : Number(data ?? 0);
    if (presumido && usados >= limite) {
      logger.warn("[campanha] parada no limite de 24 h PRESUMIDO: a Meta não informou o limite de um dos números", {
        organization_id: organizationId,
        usados,
        limite,
      });
    }
    return { usados, limite, presumido };
  };

  return {
    qualidade,
    freio(organizationId) {
      let p = freios.get(organizationId);
      if (!p) {
        p = lerFreio(organizationId);
        freios.set(organizationId, p);
      }
      return p;
    },
  };
}
