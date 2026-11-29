/**
 * Reinicia o contato: o agente esquece a conversa, a ficha fica.
 *
 * Roda com o client de serviço, porque o trigger `fn_followup_generation_write`
 * não deixa uma sessão de usuário apagar `job_queue kind='followup_turn'`.
 * ⚠️ O `admin` ignora RLS: toda query filtra `organization_id` E `contact_id`;
 * `orgId` vem da SESSÃO, nunca do corpo, e quem chama confere antes que o
 * contato é da organização.
 *
 * ## O que sai, e por quê nessa ordem
 *
 * `conversations` PRIMEIRO: o cascade leva mensagens, rascunhos
 * (`ai_reply_drafts.send_job_id` aponta para `job_queue` SEM `on delete`, então
 * apagar a tarefa antes quebraria num contato com resposta aprovada), casos,
 * notas da conversa e passagens. Depois as tarefas DO AGENTE, as matrículas de
 * follow-up, `cron_jobs`, `demandas`, a memória (`lead_state*`, `lead_checkpoints`,
 * `lead_notes`) e os negócios. Por fim `contacts.force_human=false`.
 *
 * ## O que fica, de propósito
 *
 * - `calendar_appointments`: é agenda real, com evento no Google. O agente
 *   continua enxergando o compromisso; apagá-lo é decisão separada.
 * - Tarefas `transactional_delivery` (link do Meet): o reinício é RECUSADO
 *   enquanto houver uma pendente, porque a entrega junta pela conversa que
 *   seria apagada e terminaria em `blocked:channel`.
 * - `is_blocked` e `ai_authorized_at`: quem escreveu "parar" continua bloqueado
 *   (a regra de opt-out é do contato, não da conversa), e sem a autorização a IA
 *   não responderia no gate de allowlist.
 *
 * ## Falha parcial
 *
 * Não há transação (PostgREST não faz multi-tabela). Cada delete é idempotente,
 * a ordem vai dos filhos para os pais, o primeiro erro aborta, e repetir a
 * operação continua de onde parou.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

const TAREFAS_DO_AGENTE = [
  "inbound_turn",
  "followup_turn",
  "case_reply_turn",
  "operator_turn",
  "approved_reply",
] as const;

/** As tabelas apagadas por `contact_id`, na ordem. `job_queue` tem filtro extra por tipo. */
export const TABELAS_DO_REINICIO = [
  "conversations",
  "job_queue",
  "followup_enrollments",
  "cron_jobs",
  "demandas",
  "lead_state_transitions",
  "lead_state",
  "lead_checkpoints",
  "lead_notes",
  "crm_leads",
  "contact_field_proposals",
  "before_send_traces",
] as const;

export class ReinicioBloqueado extends Error {
  constructor(readonly motivo: "turno_em_andamento" | "entrega_pendente") {
    super(motivo);
  }
}

export async function reiniciarContato(
  admin: SupabaseClient,
  alvo: { orgId: string; contactId: string },
): Promise<{ apagados: string[] }> {
  const { orgId, contactId } = alvo;

  // Um turno em execução grava memória DEPOIS do reinício e a ressuscita
  // (`lead_notes`/`lead_state` não têm FK para a tarefa). Melhor recusar.
  const { data: rodando, error: rodErr } = await admin
    .from("job_queue")
    .select("id")
    .eq("organization_id", orgId)
    .eq("contact_id", contactId)
    .eq("status", "running")
    .in("kind", [...TAREFAS_DO_AGENTE])
    .limit(1);
  if (rodErr) throw new Error(`reiniciar_contato_job_queue: ${rodErr.message}`);
  if ((rodando ?? []).length > 0) throw new ReinicioBloqueado("turno_em_andamento");

  // A entrega do link do Meet pendente aponta para a conversa que vai sair
  // (`meet-delivery.ts` junta por `conversation_id`) e morreria em silêncio.
  const { data: entrega, error: entErr } = await admin
    .from("job_queue")
    .select("id")
    .eq("organization_id", orgId)
    .eq("contact_id", contactId)
    .eq("kind", "transactional_delivery")
    .not("status", "in", "(done,dead)")
    .limit(1);
  if (entErr) throw new Error(`reiniciar_contato_job_queue: ${entErr.message}`);
  if ((entrega ?? []).length > 0) throw new ReinicioBloqueado("entrega_pendente");

  const apagados: string[] = [];
  for (const tabela of TABELAS_DO_REINICIO) {
    let q = admin
      .from(tabela)
      .delete()
      .eq("organization_id", orgId)
      .eq("contact_id", contactId);
    // Nunca a tarefa que começou a rodar depois da checagem acima.
    if (tabela === "job_queue") q = q.in("kind", [...TAREFAS_DO_AGENTE]).neq("status", "running");
    const { error } = await q;
    if (error) throw new Error(`reiniciar_contato_${tabela}: ${error.message}`);
    apagados.push(tabela);
  }

  const { error: humanoErr } = await admin
    .from("contacts")
    .update({ force_human: false })
    .eq("organization_id", orgId)
    .eq("id", contactId);
  if (humanoErr) throw new Error(`reiniciar_contato_contacts: ${humanoErr.message}`);
  apagados.push("contacts.force_human");

  return { apagados };
}
