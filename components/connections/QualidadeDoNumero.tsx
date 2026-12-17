"use client";
import { Badge } from "@/components/ui/badge";
import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { LIMITE_PRESUMIDO, type Qualidade } from "@/lib/channels/meta/qualidade";

export interface QualidadeDoNumeroProps {
  nota: Qualidade;
  /** Contatos novos por 24 h; `null` = não informado (ou ilimitado, ver `ilimitado`). */
  limite: number | null;
  ilimitado: boolean;
}

const NOTA: Record<Qualidade, string> = {
  GREEN: "verde",
  YELLOW: "amarela",
  RED: "vermelha",
  desconhecida: "ainda não classificada",
};

/** F3.2: a qualidade e o limite de 24 h que a Meta dá ao número oficial. */
export function QualidadeDoNumero({ nota, limite, ilimitado }: QualidadeDoNumeroProps) {
  const t = useT();
  const locale = useTagDeIdioma();
  const presumido = !ilimitado && limite === null;
  return (
    <div className="mt-2 flex flex-col gap-1 text-xs" data-testid="qualidade-do-numero">
      <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
        <span>{t("Qualidade na Meta:")}</span>
        <Badge variant={nota === "RED" ? "destructive" : "outline"}>{t(NOTA[nota])}</Badge>
        <span>
          {ilimitado
            ? t("sem limite de contatos por 24 h")
            : limite !== null
              ? t("{n} contatos novos por 24 h").replace("{n}", limite.toLocaleString(locale))
              : null}
        </span>
      </div>
      {presumido ? (
        <p className="text-warning-fg" data-testid="limite-presumido">
          {t(
            "A Meta ainda não informou o limite deste número. As campanhas contam {n} contatos por 24 h até o valor real chegar.",
          ).replace("{n}", LIMITE_PRESUMIDO.toLocaleString(locale))}
        </p>
      ) : null}
      {nota === "RED" ? (
        <p className="text-destructive" role="alert" data-testid="qualidade-vermelha">
          {t("Este número sai das campanhas até a qualidade se recuperar.")}
        </p>
      ) : null}
    </div>
  );
}
