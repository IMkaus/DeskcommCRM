"use client";

import { useT } from "@/hooks/i18n/useT";

/**
 * A lista bateu no "Máximo de contatos" e pode ter deixado gente de fora.
 *
 * O campo nasce em 100: sem este aviso, uma etiqueta com 1.200 pessoas vira uma
 * campanha para 100, e nada na tela diz. "Se houver mais gente" porque a
 * contagem para no máximo: total igual a ele não prova que sobrou alguém.
 */
export function AvisoDoMaximo({ total, limite, pronta = false }: { total: number; limite: number; pronta?: boolean }) {
  const t = useT();
  if (!(limite > 0) || total < limite) return null;
  return (
    <p className="text-sm text-warning-fg" data-testid="aviso-do-maximo">
      {(pronta
        ? t(
            "A lista parou no máximo de {n} contatos. Se houver mais gente neste público, ela não recebe: para incluir, duplique a campanha e aumente o máximo.",
          )
        : t(
            "A lista parou no máximo de {n} contatos. Se houver mais gente neste público, ela não recebe: para incluir, aumente o máximo.",
          )
      ).replace("{n}", String(limite))}
    </p>
  );
}
