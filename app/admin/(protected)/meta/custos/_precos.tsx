"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { apagarPrecoDaMeta, salvarPrecoDaMeta, type PrecoDaMetaResult } from "@/app/actions/settings/precosDaMeta";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { MENSAGEM_DA_RECUSA_DE_ESCRITA, ehRecusaDeEscrita } from "@/lib/auth/recusa-de-escrita-de-admin";
import { decimalParaMicros } from "@/lib/channels/meta/custo-da-meta";

export interface PrecoDaTabela {
  id: string;
  categoria: string;
  pais: string;
  moeda: string;
  preco_micros: number;
  vigente_desde: string;
}

/** As categorias que a Meta informa em `pricing.category`. Texto livre continua valendo. */
const CATEGORIAS = ["marketing", "utility", "authentication", "authentication_international", "service"];

function precoLegivel(micros: number): string {
  return (Number(micros) / 1_000_000).toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
}

export function TabelaDePrecos({
  precos,
  leituraFalhou,
  hoje,
}: {
  precos: PrecoDaTabela[];
  leituraFalhou: boolean;
  hoje: string;
}) {
  const t = useT();
  const router = useRouter();
  const [ocupado, iniciar] = useTransition();
  const vazio = { categoria: "marketing", pais: "BR", moeda: "USD", preco: "", vigente_desde: hoje };
  const [form, setForm] = useState(vazio);
  const precoOk = decimalParaMicros(form.preco) !== null;

  function avisarFalha(r: Exclude<PrecoDaMetaResult, { ok: true }>) {
    if (ehRecusaDeEscrita(r.error)) toast.error(t(MENSAGEM_DA_RECUSA_DE_ESCRITA[r.error]));
    else if (r.error === "preco_invalido") toast.error(t("Use um preço como 0,0625 (até 6 casas)."));
    else toast.error(t("Não deu para salvar. Confira os campos e tente de novo."));
  }

  function salvar() {
    iniciar(async () => {
      const r = await salvarPrecoDaMeta(form);
      if (!r.ok) return avisarFalha(r);
      toast.success(t("Preço salvo."));
      setForm({ ...vazio, categoria: form.categoria, pais: form.pais, moeda: form.moeda });
      router.refresh();
    });
  }

  function apagar(id: string) {
    iniciar(async () => {
      const r = await apagarPrecoDaMeta(id);
      if (!r.ok) return avisarFalha(r);
      toast.success(t("Preço apagado."));
      router.refresh();
    });
  }

  return (
    <Card className="space-y-4 p-4">
      <div>
        <h2 className="text-sm font-medium">{t("Tabela de preços")}</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {t(
            "Preço por mensagem cobrada, por categoria e país (* vale para os demais países). Cada preço vale a partir da data: para um preço novo da Meta, cadastre uma linha com a data nova, e os meses que já passaram continuam com o preço antigo.",
          )}
        </p>
      </div>

      {leituraFalhou ? (
        <p role="alert" className="text-sm text-destructive">
          {t("Não deu para ler a tabela de preços. Tente recarregar.")}
        </p>
      ) : precos.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("Nenhum preço cadastrado. Enquanto isso, as mensagens cobradas aparecem como sem preço.")}
        </p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="py-2 text-left font-normal">{t("Categoria")}</th>
              <th className="py-2 text-left font-normal">{t("País")}</th>
              <th className="py-2 text-right font-normal">{t("Preço")}</th>
              <th className="py-2 text-left font-normal pl-4">{t("Vale desde")}</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {precos.map((p) => (
              <tr key={p.id} className="border-b last:border-0">
                <td className="py-2">{p.categoria}</td>
                <td className="py-2">{p.pais}</td>
                <td className="py-2 text-right tabular-nums">
                  {p.moeda} {precoLegivel(p.preco_micros)}
                </td>
                <td className="py-2 pl-4 tabular-nums">{p.vigente_desde}</td>
                <td className="py-2 text-right">
                  <Button variant="ghost" size="sm" disabled={ocupado} onClick={() => apagar(p.id)}>
                    {t("Apagar")}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <form
        className="grid gap-3 sm:grid-cols-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (precoOk) salvar();
        }}
      >
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="preco-categoria">{t("Categoria")}</Label>
          <Input
            id="preco-categoria"
            list="preco-categorias"
            value={form.categoria}
            onChange={(e) => setForm({ ...form, categoria: e.target.value })}
          />
          <datalist id="preco-categorias">
            {CATEGORIAS.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </div>
        <div className="space-y-1">
          <Label htmlFor="preco-pais">{t("País")}</Label>
          <Input
            id="preco-pais"
            value={form.pais}
            maxLength={2}
            onChange={(e) => setForm({ ...form, pais: e.target.value })}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="preco-moeda">{t("Moeda")}</Label>
          <Input
            id="preco-moeda"
            value={form.moeda}
            maxLength={3}
            onChange={(e) => setForm({ ...form, moeda: e.target.value })}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="preco-valor">{t("Preço por mensagem")}</Label>
          <Input
            id="preco-valor"
            inputMode="decimal"
            placeholder="0,0625"
            value={form.preco}
            aria-invalid={form.preco !== "" && !precoOk}
            onChange={(e) => setForm({ ...form, preco: e.target.value })}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="preco-data">{t("Vale desde")}</Label>
          <Input
            id="preco-data"
            type="date"
            value={form.vigente_desde}
            onChange={(e) => setForm({ ...form, vigente_desde: e.target.value })}
          />
        </div>
        <div className="sm:col-span-6">
          <Button type="submit" disabled={ocupado || !precoOk || form.categoria.trim() === ""}>
            {t("Salvar preço")}
          </Button>
        </div>
      </form>
    </Card>
  );
}
