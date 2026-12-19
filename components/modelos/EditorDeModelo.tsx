"use client";
/**
 * CRIAR E EDITAR MODELO: o passo a passo é o padrão; "Editar tudo numa página"
 * abre o formulário completo com o que já foi digitado. Os dois mandam o mesmo
 * corpo para a mesma rota.
 */
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";

import { FormularioDaDefinicao, type CorpoDoModelo } from "@/components/connections/FormularioDaDefinicao";
import { EmptyState } from "@/components/empty";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useActiveOrg, useLocaleDaOrgAtiva } from "@/hooks/auth/AuthProvider";
import {
  motivoDaPlataforma,
  semCerteza,
  useSalvarModelo,
  type CorpoDaGestao,
} from "@/hooks/channels/useGestaoDeModelos";
import { useTemplates, type TemplateView } from "@/hooks/channels/useTemplates";
import { useT } from "@/hooks/i18n/useT";
import { useDepoisDeMontar } from "@/hooks/ui/useDepoisDeMontar";
import { ApiError } from "@/lib/api/types";
import {
  cabeNoCrm,
  cabeNoPassoAPasso,
  nomeDaTela,
  podeEditar,
  slugDoNome,
} from "@/lib/channels/meta/apresentacao-do-modelo";
import { camposBatemComOCorpo } from "@/lib/channels/meta/campos-do-modelo";
import {
  chaveDoRascunho,
  doModelo,
  doZero,
  escreverRascunho,
  lerRascunho,
  montarDoPasso,
  type Passo,
} from "@/lib/channels/meta/passo-a-passo";
import { idiomaInicialDaDefinicao, lerConteudo } from "@/lib/channels/template-conteudo";
import { CheckCircle, FileText, WhatsappLogo } from "@/lib/ui/icons";

import { PassoAPasso } from "./PassoAPasso";

const LISTA = "/app/modelos";

export function EditorDeModelo({ alvo = null }: { alvo?: { name: string; language: string } | null }) {
  const t = useT();
  const q = useTemplates();
  // O rascunho mora no navegador: no primeiro render o servidor não o conhece.
  const montado = useDepoisDeMontar();
  const chave = chaveDoRascunho(useActiveOrg()?.orgId ?? "");
  const dados = q.data?.data;

  // Só sem dado nenhum: falha ao recarregar não pode apagar o que se está digitando.
  if (q.isError && !dados) {
    return (
      <Card className="p-6 text-center">
        <p className="text-sm text-error-fg">{t("Não consegui carregar os modelos.")}</p>
        <Button variant="outline" className="mt-3 h-11 md:h-9" onClick={() => q.refetch()}>
          {t("Tentar de novo")}
        </Button>
      </Card>
    );
  }
  if (!dados || !montado) {
    return (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  // Só depois de montar: o servidor não tem o navegador, e o primeiro render tem de bater.
  const rascunho = alvo ? null : lerRascunho(lerDoNavegador(chave));
  return (
    <Aberto
      key={alvo ? `${alvo.name}:${alvo.language}` : "novo"}
      alvo={alvo}
      waba={dados.waba}
      templates={dados.templates}
      chave={chave}
      rascunho={rascunho}
    />
  );
}

type Rascunho = ReturnType<typeof lerRascunho>;

function Aberto({
  alvo,
  waba,
  templates,
  chave,
  rascunho,
}: {
  alvo: { name: string; language: string } | null;
  waba: string | null;
  templates: TemplateView[];
  chave: string;
  rascunho: Rascunho;
}) {
  const t = useT();
  const daConta = templates.filter((m) => m.daConexao);
  // O modelo como estava ao abrir. Depois de salvar a lista volta "em análise", e
  // sem isto a tela trocaria o "enviado" por "não pode ser editado".
  const [modelo] = useState(() => daConta.find((m) => m.name === alvo?.name && m.language === alvo?.language) ?? null);
  const verModelos = { label: t("Ver modelos"), href: LISTA };

  if (!waba) {
    return (
      <EmptyState
        icon={WhatsappLogo}
        headline={t("Conecte o WhatsApp oficial primeiro")}
        subcopy={t("Os modelos são aprovados pela Meta e saem pelo número oficial.")}
        primary={{ label: t("Ir para Conexões"), href: "/app/connections?aba=oficial" }}
      />
    );
  }
  if (alvo && !modelo) {
    return (
      <EmptyState
        icon={FileText}
        headline={t("Modelo não encontrado")}
        subcopy={t("Ele pode ter sido apagado na Meta.")}
        primary={verModelos}
      />
    );
  }
  if (modelo && !podeEditar(modelo.status)) {
    return (
      <EmptyState
        icon={FileText}
        headline={t("Este modelo não pode ser editado agora")}
        subcopy={t("A Meta só aceita mudança em modelo aprovado, recusado ou pausado.")}
        primary={verModelos}
      />
    );
  }
  if (modelo && !cabeNoCrm(modelo.components)) {
    return (
      <EmptyState
        icon={FileText}
        headline={t("Edite este modelo no Gerenciador do WhatsApp")}
        subcopy={t("Ele tem partes que o CRM ainda não edita. Mexer por aqui apagaria essas partes. O Gerenciador fica na sua conta da Meta.")}
        primary={verModelos}
      />
    );
  }
  return <Editor modelo={modelo} daConta={daConta} chave={chave} rascunho={modelo ? null : rascunho} />;
}


function Editor({
  modelo,
  daConta,
  chave,
  rascunho,
}: {
  modelo: TemplateView | null;
  daConta: TemplateView[];
  chave: string;
  rascunho: Rascunho;
}) {
  const t = useT();
  const idiomaPadrao = idiomaInicialDaDefinicao(useLocaleDaOrgAtiva());
  const salvar = useSalvarModelo();
  const [dados, setDados] = useState(() => (modelo ? doModelo(modelo) : (rascunho?.dados ?? doZero(idiomaPadrao))));
  const [passo, setPasso] = useState<Passo>(modelo ? "mensagem" : (rascunho?.passo ?? "partida"));
  const [retomado, setRetomado] = useState(rascunho !== null);
  const temPassoAPasso = !modelo || cabeNoPassoAPasso(modelo.components, modelo.campos);
  // A página única recebe o que foi digitado só quando há o que levar: o passo a
  // passo não guarda rodapé, botão de link nem o arquivo da Meta, e mandar o texto
  // dele sem mudança nenhuma apagaria essas partes do modelo.
  const mexeuNoPasso =
    temPassoAPasso && (!modelo || JSON.stringify(dados) !== JSON.stringify(doModelo(modelo)));
  const [pagina, setPagina] = useState(!temPassoAPasso);
  const [confirmar, setConfirmar] = useState<CorpoDaGestao | null>(null);
  const [erro, setErro] = useState<ReactNode>(null);
  const [pronto, setPronto] = useState<{ incompleto: boolean } | null>(null);

  useEffect(() => {
    if (!modelo && !pronto) gravarNoNavegador(chave, escreverRascunho(dados, passo));
  }, [modelo, pronto, chave, dados, passo]);

  const nomeEmUso = (slug: string, idioma: string) => daConta.some((m) => m.name === slug && m.language === idioma);
  const cabecalho = modelo ? lerConteudo(modelo.components).header : null;

  function mandar(corpo: CorpoDaGestao) {
    setConfirmar(null);
    setErro(null);
    salvar.mutate(corpo, {
      onSuccess: (r) => {
        if (!modelo) gravarNoNavegador(chave, null);
        setPronto({ incompleto: r.data.incompleto === true });
      },
      onError: (e) => {
        const motivo = motivoDaPlataforma(e);
        if (!semCerteza(e)) return setErro(motivo ? `${t(e.message)} ${t("Motivo:")} ${motivo}` : t(e.message));
        setErro(
          <>
            {t("Não sabemos se a Meta recebeu. Antes de enviar de novo, abra a lista e toque em Conferir agora.")}{" "}
            <Link href={LISTA} className="underline underline-offset-2">
              {t("Ver modelos")}
            </Link>
            {e instanceof ApiError && e.message && (
              <span className="mt-1 block text-xs">
                {t("Detalhe:")} {e.message}
              </span>
            )}
          </>,
        );
      },
    });
  }
  // Modelo que já está valendo sai do ar até a Meta aprovar: isso se confirma.
  const pedir = (corpo: CorpoDaGestao) => (corpo.acao === "editar" ? setConfirmar(corpo) : mandar(corpo));

  function enviarDoPasso() {
    const { components, campos } = montarDoPasso(dados);
    pedir(
      modelo
        ? { acao: "editar", name: modelo.name, language: modelo.language, components, campos }
        : {
            acao: "criar",
            name: slugDoNome(dados.nome),
            nome: dados.nome.trim(),
            language: dados.idioma,
            category: dados.categoria,
            components,
            campos,
          },
    );
  }

  function enviarDaPagina(corpo: CorpoDoModelo) {
    // Na edição o servidor guarda o mapa se as variáveis forem as mesmas. Na
    // criação ele ainda não existe: vai junto se o texto manteve os números.
    const { campos } = montarDoPasso(dados);
    const levaCampos = corpo.acao === "criar" && campos && camposBatemComOCorpo(corpo.components, campos);
    // O servidor descarta o nome se o identificador foi trocado na página.
    const nome = corpo.acao === "criar" ? { nome: dados.nome.trim() } : {};
    pedir({ ...corpo, ...(levaCampos ? { campos } : {}), ...nome });
  }

  if (pronto) {
    return (
      <Card className="p-2" role="status">
        <EmptyState
          icon={CheckCircle}
          headline={t("Enviado para análise")}
          subcopy={
            pronto.incompleto
              ? t("A Meta recebeu, mas a lista ainda não atualizou. Abra os modelos e toque em Conferir agora.")
              : t("Avisamos na Central quando a Meta responder. Costuma levar de alguns minutos a 24 horas.")
          }
          primary={{ label: t("Ver modelos"), href: LISTA }}
        />
      </Card>
    );
  }

  const caixaDeErro = erro ? (
    <p role="alert" className="rounded-md bg-error-bg p-3 text-sm text-error-fg">
      {erro}
    </p>
  ) : null;

  return (
    <>
      {modelo && <p className="break-words text-sm text-text-muted">{nomeDaTela(modelo)}</p>}
      {pagina ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            {temPassoAPasso && (
              <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => setPagina(false)}>
                {t("Voltar ao passo a passo")}
              </Button>
            )}
            <p className="text-sm text-text-muted">
              {temPassoAPasso
                ? t("Nesta página os campos aparecem como números.")
                : t("Este modelo tem partes que o passo a passo não mostra, por isso abre aqui.")}
            </p>
          </div>
          {caixaDeErro}
          <FormularioDaDefinicao
            editando={modelo}
            inicial={
              mexeuNoPasso
                ? {
                    nome: slugDoNome(dados.nome),
                    idioma: dados.idioma,
                    categoria: dados.categoria,
                    components: montarDoPasso(dados).components,
                  }
                : null
            }
            salvando={salvar.isPending}
            rotaDeMidia="/api/v1/channels/templates/media"
            midias="todas"
            onEnviar={enviarDaPagina}
          />
        </div>
      ) : (
        <PassoAPasso
          dados={dados}
          passo={passo}
          editando={modelo !== null}
          precisaDeMidia={cabecalho !== null && cabecalho.formato !== "TEXT" && !modelo?.midia}
          nomeEmUso={nomeEmUso}
          salvando={salvar.isPending}
          aviso={
            <>
              {retomado && (
                <p role="status" className="flex flex-wrap items-center gap-2 text-sm text-text-muted">
                  {t("Continuamos de onde você parou.")}
                  <Button
                    type="button"
                    variant="link"
                    className="h-11 p-0 md:h-9"
                    onClick={() => {
                      setDados(doZero(idiomaPadrao));
                      setPasso("partida");
                      setRetomado(false);
                    }}
                  >
                    {t("Começar de novo")}
                  </Button>
                </p>
              )}
              {caixaDeErro}
            </>
          }
          onDados={setDados}
          onPasso={setPasso}
          onEnviar={enviarDoPasso}
          onPaginaUnica={() => setPagina(true)}
        />
      )}

      <AlertDialog open={confirmar !== null} onOpenChange={(v) => !v && setConfirmar(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("Salvar as mudanças?")} {modelo ? nomeDaTela(modelo) : ""}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("Ao salvar, a Meta analisa de novo. Até aprovar, este modelo não pode ser enviado.")}{" "}
              {t("Modelo aprovado aceita 1 edição em 24 horas e 10 em 30 dias.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancelar")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => confirmar && mandar(confirmar)}>{t("Salvar e enviar")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// Navegação privada ou armazenamento cheio: sem rascunho, e a tela segue.
function lerDoNavegador(chave: string): string | null {
  try {
    return window.localStorage.getItem(chave);
  } catch {
    return null;
  }
}
function gravarNoNavegador(chave: string, valor: string | null) {
  try {
    if (valor === null) window.localStorage.removeItem(chave);
    else window.localStorage.setItem(chave, valor);
  } catch {
    /* sem armazenamento */
  }
}
