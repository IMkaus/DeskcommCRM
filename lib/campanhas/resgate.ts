/**
 * Resgate do destinatário ÓRFÃO: reservado (`sending`) e abandonado.
 *
 * A reserva (`pending` → `sending`) acontece antes do envio. Se a execução da
 * rodada morre entre os dois — função serverless encerrada, deploy no meio —,
 * nenhum `catch` roda e a linha fica em `sending` para sempre. A campanha não
 * conclui enquanto houver `sending` (`rodada.ts`, ramo `aguardando`) e, sem
 * concluir, ocupa o número: as outras campanhas dele param. Medido em produção
 * em 03/12/2026 (17 min de número parado).
 *
 * ─── Por que "sem mensagem" pode voltar à fila sem risco de envio em dobro ───
 *
 * O `sendMessageHandler` grava a linha em `messages` ANTES de chamar o canal, e a
 * rodada grava `conversation_id` no destinatário antes de chamar o handler. Sem
 * conversa, ou sem mensagem com este `campaign_recipient_id`, o canal nunca foi
 * chamado. Com mensagem `queued`/`sending` o desfecho é desconhecido — ela
 * poderia sair depois —, então o destinatário FALHA em vez de voltar à fila.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

/** Bem acima do tempo máximo de uma rodada (`maxDuration` da rota do cron). */
export const ORFAO_APOS_MS = 10 * 60_000;
/** Reservas abandonadas seguidas antes de desistir do destinatário. */
const MAX_TENTATIVAS = 3;
const POR_VARREDURA = 50;

interface MensagemDoOrfao {
  id: string;
  status: string;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
}

export function destinoDoOrfao(
  orfao: { attempt_count: number | null },
  mensagem: MensagemDoOrfao | null,
): Record<string, unknown> {
  if (!mensagem) {
    return (orfao.attempt_count ?? 0) >= MAX_TENTATIVAS
      ? { status: "failed", sending_at: null, last_error_code: "envio_interrompido" }
      : { status: "pending", sending_at: null, next_attempt_at: null };
  }
  if (["sent", "delivered", "read"].includes(mensagem.status)) {
    return {
      status: mensagem.status,
      sent_at: mensagem.sent_at,
      delivered_at: mensagem.delivered_at,
      read_at: mensagem.read_at,
      message_id: mensagem.id,
      sending_at: null,
    };
  }
  return {
    status: "failed",
    message_id: mensagem.id,
    sending_at: null,
    last_error_code: mensagem.status === "failed" ? "send_failed" : "envio_nao_confirmado",
  };
}

/** Varre TODAS as campanhas (inclusive pausadas): devolve quantos resgatou. */
export async function resgatarEnviosOrfaos(admin: SupabaseClient, agora: Date): Promise<number> {
  const corte = new Date(agora.getTime() - ORFAO_APOS_MS).toISOString();
  // A TRANSMISSÃO fica de fora: lá `sending` é a espera legítima pelo relatório
  // do provedor, que pode levar horas (janela, canal fora do ar), e quem cuida
  // dela é `transmissao.ts` (`revalidar(..., "sending")`). O corte vai na
  // consulta, e não no laço: filtrado depois, 50 linhas de transmissão em espera
  // ocupariam a varredura inteira e o órfão de verdade nunca seria lido.
  const { data: orfaos, error } = await admin
    .from("campaign_recipients")
    .select("id, organization_id, conversation_id, attempt_count, campaigns!inner(velocidade)")
    .eq("status", "sending")
    .neq("campaigns.velocidade", "transmissao")
    .lt("sending_at", corte)
    .order("sending_at", { ascending: true })
    .limit(POR_VARREDURA);
  if (error) {
    logger.warn("[campanha] varredura de órfãos falhou", { motivo: error.message });
    return 0;
  }

  let resgatados = 0;
  for (const o of (orfaos ?? []) as {
    id: string;
    organization_id: string;
    conversation_id: string | null;
    attempt_count: number | null;
  }[]) {
    let mensagem: MensagemDoOrfao | null = null;
    if (o.conversation_id) {
      const { data, error: e } = await admin
        .from("messages")
        .select("id, status, sent_at, delivered_at, read_at")
        .eq("organization_id", o.organization_id)
        .eq("conversation_id", o.conversation_id)
        .eq("metadata->>campaign_recipient_id", o.id)
        .order("created_at", { ascending: false })
        .limit(1);
      // Sem saber se a mensagem existe, não há decisão segura: fica para a próxima.
      if (e) continue;
      mensagem = ((data ?? [])[0] as MensagemDoOrfao | undefined) ?? null;
    }
    const patch = destinoDoOrfao(o, mensagem);
    // `sending_at < corte` além do status: se outra varredura já devolveu esta
    // linha à fila e uma rodada a reservou de novo, a reserva NOVA não é órfã e
    // não pode ser sobrescrita (seria envio em dobro).
    const { data: mudou, error: eUpd } = await admin
      .from("campaign_recipients")
      .update(patch)
      .eq("organization_id", o.organization_id)
      .eq("id", o.id)
      .eq("status", "sending")
      .lt("sending_at", corte)
      .select("id");
    if (eUpd) {
      logger.warn("[campanha] resgate de órfão falhou", { destinatario: o.id, motivo: eUpd.message });
      continue;
    }
    if ((mudou ?? []).length === 0) continue;
    logger.warn("[campanha] destinatário órfão resgatado", { destinatario: o.id, para: patch.status });
    resgatados++;
  }
  return resgatados;
}
