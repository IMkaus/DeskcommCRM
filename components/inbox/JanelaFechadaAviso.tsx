"use client";
import { useState } from "react";
import { useT } from "@/hooks/i18n/useT";

import { Button } from "@/components/ui/button";
import { EnviarModeloDialog } from "@/components/inbox/SeletorDeModelo";
import { fonteDeTemplates } from "@/lib/channels/templates-fonte";

/**
 * A janela fechou — e aqui está o caminho de volta.
 *
 * Barrar o texto livre sem oferecer o modelo deixa o operador SEM caminho: ele
 * lê "só modelo aprovado sai daqui" e não tem como mandar um. Por isso o aviso
 * traz o botão que abre o seletor (F2.6, `SeletorDeModelo.tsx`) — diálogo no
 * computador, folha inferior no celular.
 *
 * O que este arquivo já pagou e o seletor preserva (os testes vigiam):
 * - só modelo APROVADO é oferecido; em análise ou recusado falharia no clique;
 * - um campo por slot, e o botão espera o formulário inteiro — os valores
 *   vazios viravam `template_missing_values` gravado como `failed` com 200;
 * - `failed` com 200 NÃO é "Modelo enviado" (o caso de 21/09/2026);
 * - a prévia sai da MESMA função que monta o texto do envio (#2446);
 * - o link salvo no modelo vem preenchido e só é gravado depois que o envio sai.
 *
 * Canal sem fonte de modelos (não oficial) mostra só o motivo.
 */
export function JanelaFechadaAviso({
  conversationId,
  provider,
  motivo,
  nomeDoContato = null,
}: {
  conversationId: string;
  /** Decide de ONDE vêm as definições. A tela não interpreta este valor. */
  provider: string | null;
  motivo: string;
  /** Pré-preenche o campo "Nome do cliente" dos modelos feitos no passo a passo. */
  nomeDoContato?: string | null;
}) {
  const t = useT();
  const [aberto, setAberto] = useState(false);

  if (!fonteDeTemplates(provider)) {
    return <p role="status" className="border-t px-4 py-3 text-sm text-muted-foreground">{motivo}</p>;
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-amber-300 bg-amber-50/60 px-4 py-3 dark:border-amber-800/60 dark:bg-amber-950/30">
      <p className="min-w-0 flex-1 text-xs text-amber-900 dark:text-amber-200">{motivo}</p>
      <Button type="button" size="sm" onClick={() => setAberto(true)}>
        {t("Escolher modelo")}
      </Button>
      <EnviarModeloDialog
        aberto={aberto}
        aoMudarAberto={setAberto}
        conversationId={conversationId}
        provider={provider}
        nomeDoContato={nomeDoContato}
      />
    </div>
  );
}
