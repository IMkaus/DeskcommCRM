/**
 * O intervalo da campanha é digitado em MINUTOS (é como o operador pensa:
 * "de 2 a 5 minutos") e guardado em SEGUNDOS (`campaigns.intervalo_*`).
 * Vazio, zero ou texto inválido = `null`, que herda o ritmo do número.
 */
export function minutosParaSegundos(texto: string): number | null {
  const limpo = texto.trim().replace(",", ".");
  if (limpo === "") return null;
  const minutos = Number(limpo);
  if (!Number.isFinite(minutos) || minutos <= 0) return null;
  return Math.max(1, Math.round(minutos * 60));
}

/** Segundos salvos de volta para o campo; até 2 casas para não esconder um 100 s. */
export function segundosParaMinutos(segundos: number | null | undefined): string {
  if (segundos === null || segundos === undefined) return "";
  return String(Math.round((segundos / 60) * 100) / 100);
}
