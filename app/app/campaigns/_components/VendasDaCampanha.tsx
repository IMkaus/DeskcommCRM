"use client";
/**
 * As vendas da campanha (F3.5), no detalhe.
 *
 * Duas contagens separadas, porque respondem perguntas diferentes: quem
 * respondeu antes de fechar conversou por causa da mensagem; quem não respondeu
 * pode ter comprado por outro caminho, e a campanha só esteve por perto. Somar as
 * duas daria um número maior e menos honesto.
 *
 * A janela (1–30 dias) é editável aqui e em qualquer estado: as vendas fecham
 * depois que a campanha termina.
 */
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useEditarCampanha, useVendasDaCampanha, type VendasDaCampanha as Vendas } from "@/hooks/campanhas/useCampanhas";
import { useT } from "@/hooks/i18n/useT";
import { formatCents, MOEDA_PADRAO } from "@/lib/money";

export function VendasDaCampanha({ id }: { id: string }) {
  const t = useT();
  const vendas = useVendasDaCampanha(id);

  return (
    <Card className="space-y-3 p-4">
      <h2 className="font-medium">{t("Vendas")}</h2>
      {vendas.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : vendas.isError ? (
        <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-error-fg">
          <p>{t("Não foi possível carregar as vendas da campanha.")}</p>
          <Button variant="outline" size="sm" disabled={vendas.isFetching} onClick={() => vendas.refetch()}>
            {t("Tentar novamente")}
          </Button>
        </div>
      ) : (
        <ConteudoDasVendas id={id} vendas={vendas.data} />
      )}
    </Card>
  );
}

function ConteudoDasVendas({ id, vendas }: { id: string; vendas: Vendas }) {
  const t = useT();
  const linhas = vendas.moedas;
  const moeda = (m: string | null) => m ?? MOEDA_PADRAO;
  const quantas = (n: number) => `${n} ${n === 1 ? t("venda") : t("vendas")}`;

  return (
    <>
      <p className="text-sm text-muted-foreground">
        {t(
          "Conta o negócio ganho do mesmo contato em até {n} dias depois do envio, se nenhuma outra campanha falou com ele nesse meio-tempo.",
        ).replace("{n}", String(vendas.atribuicao_dias))}
      </p>

      {linhas.length === 0 ? (
        <p className="text-sm">{t("Nenhuma venda atribuída a esta campanha até agora.")}</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <p className="text-sm text-muted-foreground">{t("Responderam antes de fechar")}</p>
            {linhas.map((l) => (
              <p key={`com-${l.currency ?? "-"}`} className="text-sm" data-testid="vendas-com-resposta">
                <strong className="tabular-nums">{formatCents(l.valor_com_resposta_cents, moeda(l.currency))}</strong>{" "}
                · {quantas(l.vendas_com_resposta)}
              </p>
            ))}
          </div>
          <div className="space-y-1">
            <p className="text-sm text-muted-foreground">{t("Não responderam")}</p>
            {linhas.map((l) => (
              <p key={`sem-${l.currency ?? "-"}`} className="text-sm" data-testid="vendas-sem-resposta">
                <strong className="tabular-nums">{formatCents(l.valor_sem_resposta_cents, moeda(l.currency))}</strong>{" "}
                · {quantas(l.vendas_sem_resposta)}
              </p>
            ))}
          </div>
        </div>
      )}

      <JanelaDeVendas id={id} atual={vendas.atribuicao_dias} />
    </>
  );
}

function JanelaDeVendas({ id, atual }: { id: string; atual: number }) {
  const t = useT();
  const editar = useEditarCampanha(id);
  const [valor, setValor] = useState(String(atual));
  const dias = Number(valor);
  const valido = Number.isInteger(dias) && dias >= 1 && dias <= 30;

  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(ev) => {
        ev.preventDefault();
        if (valido && dias !== atual) editar.mutate({ atribuicao_dias: dias });
      }}
    >
      <div className="space-y-1">
        <Label htmlFor={`janela-de-vendas-${id}`}>{t("Janela de vendas (dias)")}</Label>
        <Input
          id={`janela-de-vendas-${id}`}
          type="number"
          inputMode="numeric"
          min={1}
          max={30}
          className="w-24"
          value={valor}
          onChange={(ev) => setValor(ev.target.value)}
          aria-invalid={!valido}
        />
      </div>
      <Button type="submit" size="sm" variant="outline" disabled={!valido || dias === atual || editar.isPending}>
        {t("Salvar")}
      </Button>
      {!valido && <p className="text-xs text-error-fg">{t("Use de 1 a 30 dias.")}</p>}
    </form>
  );
}
