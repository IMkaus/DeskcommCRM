"use client";
/**
 * CRIAR, EDITAR E APAGAR modelo do canal oficial. Duas telas usam: Modelos de
 * mensagem e Conexões › Oficial › Modelos. A conta e a credencial são do servidor.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { CorpoDoModelo } from "@/components/connections/FormularioDaDefinicao";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import type { CamposDoModelo } from "@/lib/channels/meta/campos-do-modelo";

/** `campos` ausente na edição preserva o mapa que existe; `null` o descarta. */
export type CorpoDaGestao = CorpoDoModelo & { campos?: CamposDoModelo | null; nome?: string };

/** As três listas que leem o espelho: as telas, o seletor do inbox e o construtor de fluxo. */
function useInvalidarModelos() {
  const qc = useQueryClient();
  return () => {
    for (const chave of ["channel-templates", "templates-da-conversa", "followup-modelos-aprovados"]) {
      qc.invalidateQueries({ queryKey: [chave] });
    }
  };
}

type Resposta = { data: { incompleto?: boolean } };

export function useSalvarModelo() {
  const invalidar = useInvalidarModelos();
  return useMutation({
    // A Meta pode demorar, e o envio de mídia vai junto: com 30 s a tela diria
    // "não sei se foi" para modelo criado.
    mutationFn: (corpo: CorpoDaGestao) =>
      apiClient.post<Resposta>("/api/v1/channels/templates", corpo, { timeoutMs: 90_000 }),
    onSuccess: invalidar,
  });
}

export function useApagarModelo() {
  const invalidar = useInvalidarModelos();
  return useMutation({
    // Mesmo teto do salvar: o apagar consulta a Meta duas vezes antes de responder.
    mutationFn: (v: { name: string; language: string; confirmado: boolean }) =>
      apiClient.post<Resposta>("/api/v1/channels/templates", { acao: "apagar", ...v }, { timeoutMs: 90_000 }),
    // Também no erro: a falha pode ter vindo depois de a Meta apagar.
    onSettled: invalidar,
  });
}

/** O servidor não respondeu, ou respondeu sem saber: a Meta pode ter feito o que se pediu. */
export const semCerteza = (e: unknown) => !(e instanceof ApiError) || e.status >= 500;

/** O motivo que a Meta escreveu, quando a recusa é dela. Não se traduz. */
export function motivoDaPlataforma(e: unknown): string {
  return e instanceof ApiError && typeof e.details?.motivo === "string" ? e.details.motivo.trim() : "";
}

/** `409 template_in_use`: onde está em uso. `null` quando o erro é outro. */
export function usosDoModelo(e: unknown): string[] | null {
  if (!(e instanceof ApiError) || e.code !== "template_in_use") return null;
  return Array.isArray(e.details?.usos) ? (e.details.usos as string[]) : [];
}
