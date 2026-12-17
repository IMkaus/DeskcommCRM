"use client";
/**
 * F3.4b — quanto falta e quanto leva, antes e durante o envio; e, nas campanhas
 * com modelo, o aviso de que a Meta cobra cada mensagem.
 *
 * O aviso NÃO mostra valor (D4: o cliente não vê dinheiro da Meta). Diz quantas
 * mensagens saem, de que categoria, quem cobra e onde está a tabela de preços.
 *
 * A estimativa vem pronta de `/api/v1/campaigns/:id/estimativa`; aqui só se
 * escreve a frase. "Sem previsão" não vira prazo inventado.
 */
import { useT } from "@/hooks/i18n/useT";
import type { EstimativaNaApi } from "@/hooks/campanhas/useCampanhas";

import { ROTULO_DA_CATEGORIA } from "./ModeloDaCampanha";

export const TABELA_DE_PRECOS_DA_META = "https://developers.facebook.com/docs/whatsapp/pricing";

type T = (s: string) => string;

/** 25 → "25 min"; 90 → "1 h 30 min"; 4.320 → "3 dias". */
export function duracaoLegivel(minutos: number, t: T): string {
  if (minutos < 60) return t("{n} min").replace("{n}", String(Math.max(1, minutos)));
  if (minutos < 48 * 60) {
    const h = Math.floor(minutos / 60);
    const m = minutos % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  return t("{n} dias").replace("{n}", String(Math.round(minutos / (24 * 60))));
}

export function AvisoDeCobrancaDaMeta({ quantas, categoria }: { quantas: number; categoria: string | null }) {
  const t = useT();
  const rotulo = categoria ? ROTULO_DA_CATEGORIA[categoria] : undefined;
  const frase = rotulo
    ? t(quantas === 1 ? "Vai sair 1 mensagem de {categoria}." : "Vão sair {n} mensagens de {categoria}.")
        .replace("{n}", String(quantas))
        .replace("{categoria}", t(rotulo))
    : t(quantas === 1 ? "Vai sair 1 mensagem pelo número oficial." : "Vão sair {n} mensagens pelo número oficial.").replace(
        "{n}",
        String(quantas),
      );
  return (
    <p className="text-sm" data-testid="aviso-de-cobranca">
      {frase} {t("A Meta cobra cada mensagem direto no cartão cadastrado na conta do WhatsApp.")}{" "}
      <a
        href={TABELA_DE_PRECOS_DA_META}
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-2 hover:text-text"
      >
        {t("Ver a tabela de preços da Meta")}
      </a>
    </p>
  );
}

export function TempoDaCampanha({
  estimativa,
  faltam,
  total,
}: {
  estimativa: EstimativaNaApi | undefined;
  faltam: number;
  total: number;
}) {
  const t = useT();
  if (faltam <= 0) return null;
  const frases: string[] = [t("Faltam {x} de {y}.").replace("{x}", String(faltam)).replace("{y}", String(total))];
  if (estimativa?.tipo === "aguardando_limite") {
    frases.push(t("Aguardando o limite diário da Meta. O envio volta sozinho quando o limite liberar."));
  }
  if (estimativa?.tipo === "estimado") {
    frases.push(t("Leva cerca de {tempo}.").replace("{tempo}", duracaoLegivel(estimativa.minutos, t)));
    if (estimativa.fora_da_janela_agora) {
      frases.push(t("Fora do horário de envio. A campanha volta sozinha quando o horário abrir."));
    }
    if (estimativa.esbarra_no_limite_meta) {
      frases.push(t("No caminho, vai esbarrar no limite diário da Meta; o restante sai quando o limite liberar."));
    }
  }
  return (
    <p className="text-sm text-muted-foreground" data-testid="tempo-da-campanha">
      {frases.join(" ")}
    </p>
  );
}
