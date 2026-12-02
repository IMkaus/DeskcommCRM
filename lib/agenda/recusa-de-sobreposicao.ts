/**
 * A recusa do BANCO quando dois compromissos do mesmo atendente se sobrepõem.
 *
 * Duas portas, uma resposta:
 *  - `23P01` (`exclusion_violation`): a restrição `calendar_appointments_sem_sobreposicao`
 *    (migration 9594), que pega QUALQUER sobreposição de intervalo no atendimento individual;
 *  - `23505` (`unique_violation`) do índice `calendar_appointments_sem_duplicata_idx`, que
 *    pega o mesmo início exato e continua valendo.
 *
 * Qual das duas chega primeiro depende da ordem em que o Postgres confere os índices, e essa ordem
 * mudou entre versões (medido em `tests/invariants/agenda-sem-sobreposicao.test.ts`). Por isso as
 * duas têm a mesma tradução.
 *
 * ⚠️ O `23505` SÓ conta quando a mensagem nomeia o índice de mesmo início. `calendar_appointments`
 * tem outro índice único (`calendar_appointments_google_evento_key`, identidade do evento no
 * Google), e confundir os dois diria "horário ocupado" para um problema de identidade.
 */
const INDICE_DE_MESMO_INICIO = "calendar_appointments_sem_duplicata_idx";

export const MENSAGEM_DE_HORARIO_OCUPADO =
  "Este horário acabou de ser ocupado. Consulte os horários livres e escolha outro.";

export function ehRecusaDeSobreposicao(erro: unknown): boolean {
  if (typeof erro !== "object" || erro === null) return false;
  const { code, message } = erro as { code?: unknown; message?: unknown };
  if (code === "23P01") return true;
  return code === "23505" && typeof message === "string" && message.includes(INDICE_DE_MESMO_INICIO);
}

/**
 * Roda a gravação e transforma a recusa por sobreposição em `{ ok: false }`.
 * Qualquer outro erro sobe: só ESTA recusa tem significado de negócio.
 */
export async function gravaOuRecusaPorSobreposicao<T>(
  gravar: () => Promise<T>,
): Promise<{ ok: true; valor: T } | { ok: false }> {
  try {
    return { ok: true, valor: await gravar() };
  } catch (erro) {
    if (ehRecusaDeSobreposicao(erro)) return { ok: false };
    throw erro;
  }
}
