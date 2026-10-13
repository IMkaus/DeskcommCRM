/**
 * A CONFERÊNCIA AO VIVO NO GOOGLE — um instante antes de gravar uma marcação.
 *
 * A cópia local dos eventos do Google é atualizada a cada 15 minutos. Nesse intervalo o barbeiro
 * pode ter posto "dentista 15h" direto no Google e a IA ainda oferece (e marca) as 15h. Esta
 * função pergunta ao Google, na hora, se o intervalo está livre (`freeBusy`).
 *
 * ⚠️ FALHA ABERTA, decisão do dono do produto (13/10/2026): se o Google não responde em
 * `PRAZO_DA_CONFERENCIA_MS`, o token está morto, a resposta veio malformada ou um calendário
 * acusou erro, o resultado é `nao_conferido` e quem chama SEGUE com a marcação. Perder o
 * cliente por um soluço do Google é pior que o risco que a cópia local já cobre. Nenhum caminho
 * daqui lança.
 *
 * Só entram os calendários marcados `counts_for_conflicts` e `available`: é a mesma régua da
 * grade de horários. Evento marcado como "livre" não ocupa (o `freeBusy` já o ignora).
 *
 * O filtro `organization_id` e `user_id` é explícito: o cliente é service-role e a RLS não vale.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { tokenForConnection } from "./sync-executor";
import { GoogleHttpError, googleTransport, type GoogleFetch } from "./transport";

export const PRAZO_DA_CONFERENCIA_MS = 2_500;

export type ConferenciaNoGoogle =
  | { resultado: "livre" }
  | { resultado: "ocupado" }
  | { resultado: "nao_conferido"; motivo: string };

const comPrazo = (transport: GoogleFetch, prazoMs: number): GoogleFetch =>
  ((url, init) => transport(url, { ...init, signal: AbortSignal.timeout(prazoMs) })) as GoogleFetch;

/**
 * O MOTIVO de um `nao_conferido`, em uma palavra de vocabulário fechado.
 *
 * ⚠️ NUNCA o `message`: ele pode carregar token, e-mail, trecho do corpo do Google. O que sai daqui
 * é o status HTTP (campo do `GoogleHttpError`), o nome da classe do erro, ou `erro` quando o que foi
 * lançado nem é um objeto. O estouro do prazo (`TimeoutError`, do `AbortSignal.timeout`) e o
 * cancelamento (`AbortError`) são o mesmo fato para quem lê o log: o Google não respondeu a tempo.
 */
function motivoDe(erro: unknown): string {
  if (erro instanceof GoogleHttpError) return `google_http_${erro.status}`;
  const nome =
    typeof erro === "object" && erro !== null && typeof (erro as { name?: unknown }).name === "string"
      ? (erro as { name: string }).name
      : "";
  if (nome === "TimeoutError" || nome === "AbortError") return "prazo_estourado";
  return nome || "erro";
}

/**
 * Um bloco ocupado do Google só conta se de fato CRUZA a janela, em intervalo semiaberto `[)`:
 * quem termina exatamente quando a janela começa, ou começa exatamente quando ela termina, só
 * ENCOSTA. O Google já recorta pela janela pedida, mas a conta final é nossa — e data ilegível
 * não pode virar nem "ocupado" nem exceção, então o bloco é ignorado.
 */
function cruzaAJanela(bloco: { start: string; end: string }, deMs: number, ateMs: number): boolean {
  const inicio = Date.parse(bloco.start);
  const fim = Date.parse(bloco.end);
  if (Number.isNaN(inicio) || Number.isNaN(fim)) return false;
  return inicio < ateMs && fim > deMs;
}

export async function conferirIntervaloNoGoogle(args: {
  admin: SupabaseClient;
  organizationId: string;
  ownerUserId: string;
  de: Date;
  ate: Date;
  transport?: GoogleFetch;
  prazoMs?: number;
}): Promise<ConferenciaNoGoogle> {
  const { admin, organizationId, ownerUserId } = args;
  const transport = comPrazo(args.transport ?? fetch, args.prazoMs ?? PRAZO_DA_CONFERENCIA_MS);

  try {
    const { data: conexoes, error: erroDasConexoes } = await admin
      .from("calendar_connections")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("user_id", ownerUserId)
      .eq("status", "healthy");
    // Falha de leitura NÃO é "sem conexão": sem esta checagem um banco fora do ar virava `livre`, sem rastro.
    if (erroDasConexoes) return { resultado: "nao_conferido", motivo: "leitura_do_banco" };

    let falha: string | null = null;
    const deMs = args.de.getTime();
    const ateMs = args.ate.getTime();

    for (const conexao of conexoes ?? []) {
      const { data: calendarios, error: erroDosCalendarios } = await admin
        .from("calendar_connection_calendars")
        .select("external_calendar_id")
        .eq("organization_id", organizationId)
        .eq("connection_id", conexao.id as string)
        .eq("counts_for_conflicts", true)
        .eq("available", true);
      if (erroDosCalendarios) {
        falha = "leitura_do_banco";
        continue;
      }

      const ids = (calendarios ?? []).map((c) => c.external_calendar_id as string);
      if (ids.length === 0) continue;

      try {
        const token = await tokenForConnection(admin, organizationId, conexao.id as string);
        const resposta = await googleTransport(token, transport).freeBusy(
          ids,
          args.de.toISOString(),
          args.ate.toISOString(),
        );
        for (const id of ids) {
          const calendario = resposta.calendars[id];
          if (calendario?.busy.some((bloco) => cruzaAJanela(bloco, deMs, ateMs))) return { resultado: "ocupado" };
          if (!calendario || (calendario.errors?.length ?? 0) > 0) falha = "calendario_sem_resposta";
        }
      } catch (erro) {
        falha = motivoDe(erro);
      }
    }

    return falha ? { resultado: "nao_conferido", motivo: falha } : { resultado: "livre" };
  } catch (erro) {
    return { resultado: "nao_conferido", motivo: motivoDe(erro) };
  }
}
