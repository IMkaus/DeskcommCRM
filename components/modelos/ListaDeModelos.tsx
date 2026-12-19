"use client";
/**
 * MODELOS DE MENSAGEM: o que dá para mandar fora da janela de 24 horas, em que
 * pé cada um está e o que fazer agora. Quem atende vê; quem administra altera.
 */
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { DialogoDeApagarModelo, type AlvoDoApagamento } from "@/components/connections/DialogoDeApagarModelo";
import { EmptyState } from "@/components/empty";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { semCerteza, useApagarModelo, usosDoModelo } from "@/hooks/channels/useGestaoDeModelos";
import { useSyncTemplates, useTemplates, type TemplateView } from "@/hooks/channels/useTemplates";
import { useT } from "@/hooks/i18n/useT";
import { ApiError } from "@/lib/api/types";
import {
  cabeNoCrm,
  categoriaConhecida,
  codigoDaRecusa,
  estadoDoModelo,
  EXPLICACAO_DA_CATEGORIA,
  MOTIVOS_DA_RECUSA,
  NOME_DA_CATEGORIA,
  NOME_DO_ESTADO,
  nomeLegivel,
  podeEditar,
  PROXIMO_PASSO,
  type EstadoDoModelo,
} from "@/lib/channels/meta/apresentacao-do-modelo";
import { paraMarcado, soEnvioIndividual } from "@/lib/channels/meta/campos-do-modelo";
import { IDIOMAS_DA_DEFINICAO, lerConteudo } from "@/lib/channels/template-conteudo";
import { ArrowsClockwise, FileText, PencilSimple, Plus, Trash, WhatsappLogo } from "@/lib/ui/icons";

import { TextoComCampos } from "./TextoComCampos";

const COR_DO_ESTADO: Record<EstadoDoModelo, "success" | "info" | "warning" | "error" | "neutral"> = {
  APPROVED: "success",
  PENDING: "info",
  REJECTED: "error",
  PAUSED: "warning",
  DISABLED: "error",
  IN_APPEAL: "warning",
  PENDING_DELETION: "neutral",
  ARCHIVED: "neutral",
  OUTRO: "neutral",
};

const TOQUE = "h-11 md:h-9";

/** Sem acento e sem caixa, para "horario" achar "Horário". */
const achavel = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function ListaDeModelos({ podeAlterar }: { podeAlterar: boolean }) {
  const t = useT();
  const q = useTemplates();
  const conferir = useSyncTemplates();
  const apagar = useApagarModelo();
  const [busca, setBusca] = useState("");
  const [estado, setEstado] = useState<EstadoDoModelo | "">("");
  const [apagando, setApagando] = useState<AlvoDoApagamento | null>(null);

  const dados = q.data?.data;
  const todos = (dados?.templates ?? []).filter((m) => m.daConexao);
  const termo = achavel(busca.trim());
  const visiveis = todos.filter(
    (m) =>
      (!estado || estadoDoModelo(m.status) === estado) &&
      (!termo || achavel(`${nomeLegivel(m.name)} ${m.name} ${lerConteudo(m.components).body ?? ""}`).includes(termo)),
  );
  const estados = (Object.keys(NOME_DO_ESTADO) as EstadoDoModelo[]).filter((e) =>
    todos.some((m) => estadoDoModelo(m.status) === e),
  );

  const confirmarApagar = (alvo: AlvoDoApagamento, confirmado: boolean) =>
    apagar.mutate(
      { name: alvo.name, language: alvo.language, confirmado },
      {
        onSuccess: (r) => {
          if (r.data.incompleto) {
            toast.warning(t("Modelo apagado na Meta, mas ainda aparece aqui. Toque em Apagar de novo para tirar da lista."));
          } else {
            toast.success(t("Modelo apagado."));
          }
          setApagando(null);
        },
        onError: (e) => {
          const usos = usosDoModelo(e);
          if (usos) return setApagando({ ...alvo, usos });
          if (e instanceof ApiError && e.code === "template_in_use_by_campaign") setApagando(null);
          if (semCerteza(e)) {
            setApagando(null);
            toast.error(t("Não sabemos se a Meta apagou o modelo. A lista foi atualizada: confira antes de tentar de novo."));
            return;
          }
          toast.error(t(e.message));
        },
      },
    );

  return (
    <div className="space-y-4 p-6" data-testid="modelos">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{t("Modelos de mensagem")}</h1>
          <p className="text-sm text-text-muted">
            {t("Mensagens que a Meta precisa aprovar, para falar com quem não escreveu nas últimas 24 horas.")}
          </p>
        </div>
        {podeAlterar && dados?.waba && (
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button
              variant="outline"
              className={TOQUE}
              disabled={conferir.isPending}
              onClick={() => conferir.mutate(undefined, { onSuccess: () => toast.success(t("Lista atualizada com a Meta.")) })}
            >
              <ArrowsClockwise size={16} aria-hidden />
              {conferir.isPending ? t("Conferindo…") : t("Conferir agora")}
            </Button>
            <Button asChild className={TOQUE}>
              <Link href="/app/modelos/novo">
                <Plus size={16} aria-hidden />
                {t("Novo modelo")}
              </Link>
            </Button>
          </div>
        )}
      </header>

      {!podeAlterar && (
        <p className="text-sm text-text-muted">{t("Só quem administra a conta cria e altera modelos.")}</p>
      )}

      {q.isError && !dados ? (
        <Card className="p-6 text-center">
          <p className="text-sm text-error-fg">{t("Não consegui carregar os modelos.")}</p>
          <Button variant="outline" className={`mt-3 ${TOQUE}`} onClick={() => q.refetch()}>
            {t("Tentar de novo")}
          </Button>
        </Card>
      ) : !dados ? (
        <div className="space-y-2" aria-busy="true">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
      ) : !dados.waba ? (
        <Card className="p-2">
          <EmptyState
            icon={WhatsappLogo}
            headline={t("O WhatsApp oficial ainda não está conectado")}
            subcopy={
              podeAlterar
                ? t("Os modelos são aprovados pela Meta e saem pelo número oficial. Conecte o número para criar o primeiro.")
                : t("Os modelos são aprovados pela Meta e saem pelo número oficial. Peça a quem administra a conta para conectar.")
            }
            {...(podeAlterar && { primary: { label: t("Ir para Conexões"), href: "/app/connections?aba=oficial" } })}
          />
        </Card>
      ) : todos.length === 0 ? (
        <Card className="p-2">
          <EmptyState
            icon={FileText}
            headline={t("Nenhum modelo ainda")}
            subcopy={t("Comece por um modelo pronto, como confirmar horário ou retomar orçamento.")}
            {...(podeAlterar && { primary: { label: t("Novo modelo"), href: "/app/modelos/novo" } })}
          />
        </Card>
      ) : (
        <>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="flex-1 space-y-1.5">
              <label htmlFor="busca-modelo" className="block text-sm font-medium">
                {t("Buscar")}
              </label>
              <Input
                id="busca-modelo"
                type="search"
                className={TOQUE}
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder={t("Nome ou texto")}
              />
            </div>
            <div className="space-y-1.5 sm:w-56">
              <label htmlFor="estado-modelo" className="block text-sm font-medium">
                {t("Situação")}
              </label>
              <select
                id="estado-modelo"
                className={`w-full rounded-sm border border-input bg-bg px-3 text-base md:text-sm ${TOQUE}`}
                value={estado}
                onChange={(e) => setEstado(e.target.value as EstadoDoModelo | "")}
              >
                <option value="">{t("Todas")}</option>
                {estados.map((e) => (
                  <option key={e} value={e}>
                    {t(NOME_DO_ESTADO[e])}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {visiveis.length === 0 ? (
            <Card className="p-6 text-center text-sm text-text-muted">
              <p>{t("Nenhum modelo com esse filtro.")}</p>
              <Button
                variant="outline"
                className={`mt-3 ${TOQUE}`}
                onClick={() => {
                  setBusca("");
                  setEstado("");
                }}
              >
                {t("Limpar filtro")}
              </Button>
            </Card>
          ) : (
            <ul className="space-y-3">
              {visiveis.map((m) => (
                <li key={`${m.name}:${m.language}`}>
                  <CartaoDoModelo
                    modelo={m}
                    podeAlterar={podeAlterar}
                    onApagar={() => setApagando({ name: m.name, language: m.language, usos: null })}
                  />
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <DialogoDeApagarModelo
        alvo={apagando}
        apagando={apagar.isPending}
        onCancelar={() => setApagando(null)}
        onConfirmar={(confirmado) => apagando && confirmarApagar(apagando, confirmado)}
      />
    </div>
  );
}

function CartaoDoModelo({
  modelo: m,
  podeAlterar,
  onApagar,
}: {
  modelo: TemplateView;
  podeAlterar: boolean;
  onApagar: () => void;
}) {
  const t = useT();
  const estado = estadoDoModelo(m.status);
  const recusa = codigoDaRecusa(m.rejectedReason);
  // O webhook grava "CÓDIGO: o que a Meta escreveu"; o detalhe é dela e não se traduz.
  const detalheDaMeta = m.rejectedReason?.includes(":") ? m.rejectedReason.slice(m.rejectedReason.indexOf(":") + 1).trim() : "";
  const categoria = categoriaConhecida(m.category);
  const anterior = categoriaConhecida(m.categoriaAnterior);
  const idioma = IDIOMAS_DA_DEFINICAO.find((i) => i.codigo === m.language);
  const corpo = lerConteudo(m.components).body ?? "";
  const texto = paraMarcado(corpo, m.campos ?? {}) ?? corpo;
  const editaAqui = cabeNoCrm(m.components);
  const endereco = `/app/modelos/editar?${new URLSearchParams({ name: m.name, language: m.language })}`;

  return (
    <Card className="space-y-3 p-4" data-testid="modelo-cartao" data-modelo={m.name}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 break-words font-medium">{nomeLegivel(m.name)}</h2>
        <Badge variant={COR_DO_ESTADO[estado]}>{t(NOME_DO_ESTADO[estado])}</Badge>
      </div>

      <p className="text-sm">
        {t(PROXIMO_PASSO[estado])}
        {estado === "REJECTED" && (
          <span className="block text-error-fg">
            {recusa
              ? t(MOTIVOS_DA_RECUSA[recusa])
              : detalheDaMeta
                ? t("A Meta explicou o motivo em inglês:")
                : t("A Meta não detalhou o motivo.")}
          </span>
        )}
        {estado === "REJECTED" && detalheDaMeta && (
          <span className="mt-1 block text-xs text-text-muted" lang="en">
            {t("Texto da Meta:")} {detalheDaMeta}
          </span>
        )}
      </p>

      {texto && (
        <p className="line-clamp-4 whitespace-pre-wrap break-words rounded-md bg-surface-elevated p-3 text-sm">
          <TextoComCampos texto={texto} />
        </p>
      )}

      <p className="text-xs text-text-muted">
        {categoria && (
          <>
            <span className="font-medium">{t(NOME_DA_CATEGORIA[categoria])}</span>
            {": "}
            {t(EXPLICACAO_DA_CATEGORIA[categoria])}{" "}
          </>
        )}
        {idioma ? t(idioma.rotulo) : m.language}
        {m.campos && soEnvioIndividual(m.campos) && (
          <span className="block">{t("Só para envio individual: usa data ou horário.")}</span>
        )}
        {anterior && categoria && anterior !== categoria && (
          <span className="block text-warning-fg">
            {t("A Meta trocou a categoria. Antes era")} {t(NOME_DA_CATEGORIA[anterior])}.
          </span>
        )}
      </p>

      {podeAlterar && (
        <div className="flex flex-wrap gap-2">
          {!podeEditar(m.status) ? null : editaAqui ? (
            <Button asChild variant="outline" className={TOQUE}>
              <Link href={endereco}>
                <PencilSimple size={14} aria-hidden />
                {t("Editar")}
              </Link>
            </Button>
          ) : (
            <p className="self-center text-xs text-text-muted">
              {t("Este modelo tem partes que o CRM não edita. Altere no Gerenciador do WhatsApp, na sua conta da Meta.")}
            </p>
          )}
          {estado !== "PENDING_DELETION" && (
            <Button variant="ghost" className={`${TOQUE} text-error-fg`} onClick={onApagar}>
              <Trash size={14} aria-hidden />
              {t("Apagar")}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
