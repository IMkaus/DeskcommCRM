"use client";
import { useT } from "@/hooks/i18n/useT";
import { CAMPOS_DO_MODELO } from "@/lib/channels/meta/campos-do-modelo";

const ROTULOS = new Set<string>(CAMPOS_DO_MODELO.map((c) => c.rotulo));

/** O texto do modelo com cada campo como etiqueta: ninguém precisa saber o que é `{{1}}`. */
export function TextoComCampos({ texto }: { texto: string }) {
  const t = useT();
  return texto.split(/(\[[^[\]\n]*\]|\{\{\s*\d+\s*\}\})/g).map((parte, i) => {
    const numero = /^\{\{\s*(\d+)\s*\}\}$/.exec(parte)?.[1];
    const rotulo = numero ? `${t("valor")} ${numero}` : parte.slice(1, -1);
    if (!numero && !(parte.startsWith("[") && ROTULOS.has(rotulo))) return parte;
    return (
      <span key={i} data-campo className="rounded-md bg-muted px-1 py-0.5 font-medium ring-1 ring-border">
        {rotulo}
      </span>
    );
  });
}
