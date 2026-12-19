/**
 * Um silêncio matricula UMA vez.
 *
 * O sweep de silêncio dizia "um contato que completou ou foi cancelado pode ser
 * re-matriculado na varredura seguinte se continuar silencioso — aceitável no
 * MVP, sem cooldown". Não era aceitável: o contato continua silencioso por
 * definição, então toda matrícula que termina (fluxo esgotado, bot silenciado
 * em handoff humano, cancelamento) é substituída no tick seguinte. Medido em
 * 29/11/2026 num contato de teste em handoff: 121 matrículas, 132 tarefas e 362
 * eventos em poucas horas. Com o bot ativo seria o fluxo inteiro (1h, 6h, 9h,
 * 24h) reenviado ao lead em laço.
 *
 * A regra: só há nova matrícula do mesmo fluxo para o mesmo contato depois de
 * um novo inbound. Se já existe matrícula criada a partir do último inbound, o
 * silêncio atual já teve a sua vez.
 *
 * Falha fechado: se a leitura falhar, conta como "já rodou". Perder uma rodada
 * de follow-up se recupera no tick seguinte; matricular em dobro, não.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export async function jaRodouNesteSilencio(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    pointerId: string;
    contactId: string;
    ultimoInboundEm: Date;
  },
): Promise<boolean> {
  const { data, error } = await admin
    .from("followup_enrollments")
    .select("id")
    .eq("organization_id", input.organizationId)
    .eq("pointer_id", input.pointerId)
    .eq("contact_id", input.contactId)
    .gte("started_at", input.ultimoInboundEm.toISOString())
    .limit(1);
  if (error) return true;
  return (data ?? []).length > 0;
}
