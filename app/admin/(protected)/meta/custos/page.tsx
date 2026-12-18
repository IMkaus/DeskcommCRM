import Link from "next/link";
import { notFound } from "next/navigation";

import { Card } from "@/components/ui/card";
import { loadAuthUser } from "@/lib/auth/server";
import { lerLinhasDoCusto, totalizarCusto, type TotalDoCusto } from "@/lib/channels/meta/custo-da-meta";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

import { TabelaDePrecos, type PrecoDaTabela } from "./_precos";

export const metadata = { title: "Custo da Meta" };
export const dynamic = "force-dynamic";

/**
 * Custo da Meta (F3.6): quanto a Meta deve estar cobrando pelas mensagens do
 * WhatsApp oficial, por empresa e por categoria.
 *
 * ── Só o super-admin ─────────────────────────────────────────────────────────
 *
 * Decisão do dono (D4): o cliente nunca vê dinheiro da Meta. O layout de
 * `(protected)` já roda `requirePlatformAdmin()`; o gate local fica porque um
 * layout pode ser movido (mesma frase de `/admin/meta`). Função e tabela são
 * só `service_role` (migration 9803), então o admin client é o único caminho.
 *
 * ── Estimativa, nunca fatura ─────────────────────────────────────────────────
 *
 * O valor é `cobradas × preço vigente no dia`, com o preço que o super-admin
 * digitou. A fatura de verdade é a da Meta. Categoria cobrada sem preço aparece
 * como "sem preço cadastrado" — somá-la como zero afirmaria um custo menor que
 * o real, sem sintoma.
 */

const FUSO = "America/Sao_Paulo";
const DATA = /^\d{4}-\d{2}-\d{2}$/;

function hojeEmSaoPaulo(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: FUSO }).format(new Date());
}

function dataOu(valor: string | undefined, padrao: string): string {
  return valor && DATA.test(valor) && !Number.isNaN(Date.parse(valor)) ? valor : padrao;
}

function valor(micros: number, moeda: string, idioma: Idioma): string {
  return new Intl.NumberFormat(tagDeIdioma(idioma), {
    style: "currency",
    currency: moeda,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(micros / 1_000_000);
}

function Valor({ total, idioma }: { total: TotalDoCusto; idioma: Idioma }) {
  const moedas = Object.entries(total.micros);
  return (
    <div className="flex flex-col items-end gap-0.5">
      {moedas.length === 0 && total.cobradasSemPreco === 0 && <span className="text-muted-foreground">—</span>}
      {moedas.map(([moeda, micros]) => (
        <span key={moeda} className="tabular-nums">
          {valor(micros, moeda, idioma)}
        </span>
      ))}
      {total.cobradasSemPreco > 0 && (
        <span className="text-xs text-warning-fg" data-testid="sem-preco">
          {traduzir("{n} cobradas sem preço cadastrado", idioma).replace(
            "{n}",
            total.cobradasSemPreco.toLocaleString(tagDeIdioma(idioma)),
          )}
        </span>
      )}
    </div>
  );
}

function Tabela({
  titulo,
  primeiraColuna,
  linhas,
  idioma,
}: {
  titulo: string;
  primeiraColuna: string;
  linhas: { chave: string; nome: string; total: TotalDoCusto }[];
  idioma: Idioma;
}) {
  const n = (x: number) => x.toLocaleString(tagDeIdioma(idioma));
  return (
    <Card className="p-0">
      <h2 className="border-b px-4 py-3 text-sm font-medium">{titulo}</h2>
      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b">
            <th className="px-4 py-2 text-left font-normal">{primeiraColuna}</th>
            <th className="px-4 py-2 text-right font-normal">{traduzir("Mensagens", idioma)}</th>
            <th className="px-4 py-2 text-right font-normal">{traduzir("Cobradas", idioma)}</th>
            <th className="px-4 py-2 text-right font-normal">{traduzir("Estimativa", idioma)}</th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l.chave} className="border-b last:border-0">
              <td className="px-4 py-2">{l.nome}</td>
              <td className="px-4 py-2 text-right tabular-nums">{n(l.total.mensagens)}</td>
              <td className="px-4 py-2 text-right tabular-nums">{n(l.total.cobradas)}</td>
              <td className="px-4 py-2 text-right">
                <Valor total={l.total} idioma={idioma} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<{ de?: string; ate?: string }> }) {
  const usuario = await loadAuthUser();
  if (!usuario?.is_platform_admin) notFound();
  const idioma = usuario.idioma;
  const t = (texto: string) => traduzir(texto, idioma);

  const sp = await searchParams;
  const hoje = hojeEmSaoPaulo();
  let de = dataOu(sp.de, `${hoje.slice(0, 8)}01`);
  const ate = dataOu(sp.ate, hoje);
  if (de > ate) de = ate;

  const admin = createAdminClient();
  const [custo, precos] = await Promise.all([
    admin.rpc("fn_custo_meta_por_dia", { p_de: de, p_ate: ate }),
    admin
      .from("platform_meta_precos")
      .select("id, categoria, pais, moeda, preco_micros, vigente_desde")
      .order("categoria")
      .order("pais")
      .order("vigente_desde", { ascending: false }),
  ]);

  const linhas = lerLinhasDoCusto(custo.data);
  const orgIds = [...new Set(linhas.map((l) => l.organization_id))];
  const orgs = orgIds.length
    ? await admin.from("organizations").select("id, display_name").in("id", orgIds)
    : { data: [] as { id: string; display_name: string }[], error: null };
  const erroDaLeitura = custo.error ?? orgs.error ?? precos.error;
  if (erroDaLeitura) {
    logger.error("[admin/meta/custos] leitura falhou", { code: erroDaLeitura.code, error: erroDaLeitura.message });
  }
  const nomeDaOrg = new Map((orgs.data ?? []).map((o) => [o.id as string, o.display_name as string]));

  const totalDoPeriodo = totalizarCusto(linhas, () => "total").get("total");
  const porEmpresa = [...totalizarCusto(linhas, (l) => l.organization_id)]
    .map(([chave, total]) => ({ chave, nome: nomeDaOrg.get(chave) ?? chave, total }))
    .sort((a, b) => b.total.cobradas - a.total.cobradas);
  const porCategoria = [...totalizarCusto(linhas, (l) => l.categoria ?? "")]
    .map(([chave, total]) => ({ chave, nome: chave || t("sem categoria"), total }))
    .sort((a, b) => b.total.cobradas - a.total.cobradas);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("Custo da Meta")}</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            {t(
              "Estimativa do que a Meta cobra pelas mensagens do WhatsApp oficial, com os preços da tabela abaixo. A fatura de verdade é a da Meta. Só você vê esta tela: as empresas nunca veem valores da Meta.",
            )}
          </p>
        </div>
        <form method="get" className="flex flex-wrap items-end gap-2 text-sm">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">{t("De")}</span>
            <input type="date" name="de" defaultValue={de} className="rounded-md border bg-background px-2 py-1" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">{t("Até")}</span>
            <input type="date" name="ate" defaultValue={ate} className="rounded-md border bg-background px-2 py-1" />
          </label>
          <button type="submit" className="rounded-md border px-3 py-1 hover:bg-muted">
            {t("Ver período")}
          </button>
        </form>
      </div>

      {custo.error || orgs.error ? (
        <Card className="p-4 text-sm text-destructive" role="alert">
          {t("Não deu para ler o custo deste período. Nada foi somado; tente recarregar.")}
        </Card>
      ) : linhas.length === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground">
          {t("Nenhuma mensagem do WhatsApp oficial com cobrança informada pela Meta neste período.")}
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {totalDoPeriodo && (
            <Card className="flex flex-wrap items-center justify-between gap-4 p-4 lg:col-span-2" data-testid="total-do-periodo">
              <div>
                <p className="text-sm font-medium">{t("Total do período (estimativa)")}</p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {t("{m} mensagens, {c} cobradas")
                    .replace("{m}", totalDoPeriodo.mensagens.toLocaleString(tagDeIdioma(idioma)))
                    .replace("{c}", totalDoPeriodo.cobradas.toLocaleString(tagDeIdioma(idioma)))}
                </p>
              </div>
              <div className="text-lg">
                <Valor total={totalDoPeriodo} idioma={idioma} />
              </div>
            </Card>
          )}
          <Tabela titulo={t("Por empresa")} primeiraColuna={t("Empresa")} linhas={porEmpresa} idioma={idioma} />
          <Tabela titulo={t("Por categoria")} primeiraColuna={t("Categoria")} linhas={porCategoria} idioma={idioma} />
        </div>
      )}

      <TabelaDePrecos
        precos={(precos.data ?? []) as PrecoDaTabela[]}
        leituraFalhou={Boolean(precos.error)}
        hoje={hoje}
      />

      <p className="text-xs text-muted-foreground">
        {t("A Meta publica a tabela de preços por categoria e país.")}{" "}
        <Link
          href="https://developers.facebook.com/docs/whatsapp/pricing"
          target="_blank"
          rel="noreferrer"
          className="underline"
        >
          {t("Abrir a tabela da Meta")}
        </Link>
      </p>
    </div>
  );
}
