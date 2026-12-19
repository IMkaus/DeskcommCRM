"use client";
/**
 * O MODELO EM CINCO PASSOS, para quem nunca ouviu falar em template da Meta.
 *
 * Os dados moram em quem chama (`EditorDeModelo`), para ir à página única e
 * voltar sem perder o que foi digitado. O que trava o envio sai de
 * `problemasDoPasso`, e cada problema diz em que passo se conserta.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { PreviaDaDefinicao } from "@/components/connections/PreviaDaDefinicao";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/i18n/useT";
import { formatoDoMime } from "@/lib/channels/arquivo-do-modelo";
import { LIMITES_DO_MODELO, textoDoProblema } from "@/lib/channels/limites-do-modelo";
import {
  EXPLICACAO_DA_CATEGORIA,
  NOME_DA_CATEGORIA,
  nomeLegivel,
  slugDoNome,
} from "@/lib/channels/meta/apresentacao-do-modelo";
import { CAMPOS_DO_MODELO, campoNaPonta, paraPosicional, soEnvioIndividual } from "@/lib/channels/meta/campos-do-modelo";
import { MODELOS_PRONTOS } from "@/lib/channels/meta/modelos-prontos";
import {
  doPronto,
  doZero,
  PASSOS,
  problemasDoPasso,
  type DadosDoPasso,
  type Passo,
  type ProblemaDoPasso,
} from "@/lib/channels/meta/passo-a-passo";
import { IDIOMAS_DA_DEFINICAO, LIMITE_BOTOES } from "@/lib/channels/template-conteudo";
import { Plus, Trash, UploadSimple } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

const NOME_DO_PASSO: Record<Passo, string> = {
  partida: "Começo",
  mensagem: "Mensagem",
  midia: "Arquivo",
  botoes: "Botões",
  revisar: "Revisar",
};

const TITULO_DO_PASSO: Record<Passo, string> = {
  partida: "Por onde você quer começar?",
  mensagem: "Escreva a mensagem",
  midia: "Quer mandar um arquivo junto?",
  botoes: "Quer botões de resposta?",
  revisar: "Confira antes de enviar",
};

/** 44 px no toque, o tamanho da casa no computador. */
const TOQUE = "h-11 md:h-9";
const FOCO = "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent-500";

export function PassoAPasso({
  dados,
  passo,
  editando,
  precisaDeMidia,
  nomeEmUso,
  salvando,
  aviso,
  onDados,
  onPasso,
  onEnviar,
  onPaginaUnica,
}: {
  dados: DadosDoPasso;
  passo: Passo;
  editando: boolean;
  precisaDeMidia: boolean;
  nomeEmUso: (slug: string, idioma: string) => boolean;
  salvando: boolean;
  /** Erro do envio ou aviso de rascunho; fica junto dos botões. */
  aviso?: ReactNode;
  onDados: (d: DadosDoPasso) => void;
  onPasso: (p: Passo) => void;
  onEnviar: () => void;
  onPaginaUnica: () => void;
}) {
  const t = useT();
  const id = useId();
  const caixa = useRef<HTMLTextAreaElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const arquivo = useRef<HTMLInputElement>(null);
  const [subindo, setSubindo] = useState(false);
  const [erroDoArquivo, setErroDoArquivo] = useState<string | null>(null);
  /** Campo vazio só vira erro depois que a pessoa tenta seguir. */
  const [tentou, setTentou] = useState<Passo | null>(null);

  const passos: readonly Passo[] = editando ? PASSOS.filter((p) => p !== "partida") : PASSOS;
  const indice = passos.indexOf(passo);
  const problemas = problemasDoPasso(dados, { editando, precisaDeMidia, nomeEmUso });
  const doPasso = problemas.filter((p) => p.passo === passo);
  const pos = paraPosicional(dados.texto);
  const individual = pos.ok && soEnvioIndividual(pos.campos);

  // Quem usa leitor de tela precisa saber que o passo mudou. Não na abertura.
  const anterior = useRef(passo);
  useEffect(() => {
    if (anterior.current !== passo) titulo.current?.focus();
    anterior.current = passo;
  }, [passo]);

  const mudar = (parte: Partial<DadosDoPasso>) => onDados({ ...dados, ...parte });

  function inserirCampo(rotulo: string) {
    const el = caixa.current;
    const inicio = el?.selectionStart ?? dados.texto.length;
    const fim = el?.selectionEnd ?? inicio;
    const marca = `[${rotulo}]`;
    mudar({ texto: dados.texto.slice(0, inicio) + marca + dados.texto.slice(fim) });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(inicio + marca.length, inicio + marca.length);
    });
  }

  async function subir(f: File) {
    setSubindo(true);
    setErroDoArquivo(null);
    try {
      const corpo = new FormData();
      corpo.append("file", f);
      const r = await fetch("/api/v1/channels/templates/media", { method: "POST", body: corpo });
      const j = (await r.json().catch(() => null)) as {
        data?: { url?: string; mime?: string };
        error?: { message?: string };
      } | null;
      if (!r.ok || !j?.data?.url) {
        setErroDoArquivo(j?.error?.message || t("Não consegui subir o arquivo."));
        return;
      }
      mudar({ midiaUrl: j.data.url, midiaFormato: formatoDoMime(j.data.mime) });
    } catch {
      setErroDoArquivo(t("Não consegui subir o arquivo."));
    } finally {
      setSubindo(false);
    }
  }

  function seguir() {
    if (doPasso.length > 0) return setTentou(passo);
    setTentou(null);
    onPasso(passos[indice + 1]!);
  }

  function enviar() {
    const primeiro = problemas[0];
    if (primeiro) {
      setTentou(primeiro.passo);
      return onPasso(primeiro.passo);
    }
    onEnviar();
  }

  const frase = (p: ProblemaDoPasso): string => {
    switch (p.tipo) {
      case "vazio":
        return t("Escreva a mensagem para continuar.");
      case "campo_desconhecido":
        return `${t("Não conheço este campo:")} ${p.marca}. ${t("Apague e use os botões de campo.")}`;
      case "arquivo_de_novo":
        return t("Este modelo tem um arquivo que não está guardado aqui. Envie o arquivo de novo para editar.");
      case "botao_vazio":
        return `${t("Botão")} ${p.botao}: ${t("escreva o texto ou remova o botão.")}`;
      case "botao_repetido":
        return `${t("Botão")} ${p.botao}: ${t("texto repetido. A Meta recusa botões iguais.")}`;
      case "limite":
        return textoDoProblema(p.problema, t);
      case "sem_nome":
        return t("Dê um nome ao modelo.");
      case "nome_em_uso":
        return t("Já existe um modelo com este nome. Escolha outro.");
    }
  };
  // Passar do limite aparece enquanto se digita; o que falta preencher, só ao tentar seguir.
  const visiveis = doPasso.filter(
    (p) => tentou === passo || ["limite", "campo_desconhecido", "botao_repetido", "nome_em_uso"].includes(p.tipo),
  );
  const temErro = visiveis.length > 0;
  const idDoErro = `${id}-erro`;
  const descrito = temErro ? idDoErro : undefined;
  const erroNoBotao = (n: number) =>
    visiveis.some((p) => ("botao" in p ? p.botao === n : p.tipo === "limite" && p.problema.botao === n));

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]" data-passo-a-passo={passo}>
      <div className="min-w-0 space-y-5">
        <nav aria-label={t("Passos")}>
          <ol className="flex flex-wrap gap-1">
            {passos.map((p, i) => (
              <li key={p}>
                <button
                  type="button"
                  aria-current={p === passo ? "step" : undefined}
                  // Para trás sempre; para a frente só pelo botão, que confere o passo.
                  disabled={i > indice || salvando}
                  onClick={() => onPasso(p)}
                  className={cn(
                    "flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-sm px-3 text-sm md:min-h-9",
                    FOCO,
                    p === passo ? "bg-surface-elevated font-medium text-text" : "text-text-muted",
                    i < indice && "hover:text-text",
                  )}
                >
                  <span className="tabular-nums">{i + 1}</span>
                  <span className={cn(p !== passo && "sr-only sm:not-sr-only")}>{t(NOME_DO_PASSO[p])}</span>
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <h2 ref={titulo} tabIndex={-1} className="text-lg font-semibold focus:outline-hidden">
          {t(TITULO_DO_PASSO[passo])}
        </h2>

        {passo === "partida" && (
          <div className="space-y-3">
            <p className="text-sm text-text-muted">{t("Escolha um modelo pronto e mude o que quiser depois.")}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {MODELOS_PRONTOS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    onDados(doPronto(m, dados));
                    onPasso("mensagem");
                  }}
                  className={cn("rounded-md border border-border p-4 text-left hover:border-accent", FOCO)}
                >
                  <span className="block font-medium">{m.titulo}</span>
                  <span className="mt-1 block text-sm text-text-muted">{m.quando}</span>
                  <span className="mt-2 block text-xs text-text-muted">{t(NOME_DA_CATEGORIA[m.categoria])}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  onDados({ ...doZero(dados.idioma), midiaUrl: dados.midiaUrl, midiaFormato: dados.midiaFormato });
                  onPasso("mensagem");
                }}
                className={cn("rounded-md border border-dashed border-border p-4 text-left hover:border-accent", FOCO)}
              >
                <span className="block font-medium">{t("Começar do zero")}</span>
                <span className="mt-1 block text-sm text-text-muted">{t("Escreva a sua própria mensagem.")}</span>
              </button>
            </div>
          </div>
        )}

        {passo === "mensagem" && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor={`${id}-texto`} className="block text-sm font-medium">
                {t("Texto da mensagem")}
              </label>
              <Textarea
                ref={caixa}
                id={`${id}-texto`}
                rows={7}
                value={dados.texto}
                onChange={(e) => mudar({ texto: e.target.value })}
                aria-invalid={temErro}
                aria-describedby={descrito}
                data-testid="modelo-texto"
              />
              <p className="text-right text-xs tabular-nums text-text-muted">
                {(pos.ok ? pos.corpo : dados.texto).length}/{LIMITES_DO_MODELO.corpo}
              </p>
            </div>
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">{t("Colocar um campo que muda para cada pessoa")}</legend>
              <div className="flex flex-wrap gap-2">
                {CAMPOS_DO_MODELO.map((c) => (
                  <Button key={c.id} type="button" variant="outline" className={TOQUE} onClick={() => inserirCampo(c.rotulo)}>
                    <Plus size={14} aria-hidden />
                    {c.rotulo}
                  </Button>
                ))}
              </div>
            </fieldset>
            {individual && (
              <p role="status" className="rounded-md bg-warning-bg p-3 text-sm text-warning-fg">
                {t("Este modelo não poderá ser usado em campanha. Data e horário só existem quando uma pessoa envia para um cliente.")}
              </p>
            )}
            {campoNaPonta(dados.texto) && (
              <p role="status" className="rounded-md bg-warning-bg p-3 text-sm text-warning-fg">
                {t("A Meta costuma recusar mensagem que começa ou termina com um campo. Coloque uma palavra antes e depois.")}
              </p>
            )}
          </div>
        )}

        {passo === "midia" && (
          <div className="space-y-3">
            <p className="text-sm text-text-muted">
              {t("É opcional. O arquivo aparece no topo da mensagem: imagem JPG ou PNG até 5 MB, vídeo MP4 ou PDF até 16 MB.")}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                className={TOQUE}
                disabled={subindo}
                aria-describedby={[descrito, erroDoArquivo ? "modelo-erro-do-arquivo" : null].filter(Boolean).join(" ") || undefined}
                onClick={() => arquivo.current?.click()}
              >
                <UploadSimple size={16} aria-hidden />
                {subindo ? t("Subindo…") : dados.midiaUrl ? t("Trocar arquivo") : t("Escolher arquivo")}
              </Button>
              {dados.midiaUrl && (
                <Button type="button" variant="ghost" className={TOQUE} disabled={subindo} onClick={() => mudar({ midiaUrl: "" })}>
                  <Trash size={16} aria-hidden />
                  {t("Tirar arquivo")}
                </Button>
              )}
              <input
                ref={arquivo}
                type="file"
                hidden
                accept="image/jpeg,image/png,video/mp4,application/pdf"
                aria-label={t("Arquivo do cabeçalho")}
                data-testid="modelo-arquivo"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void subir(f);
                  e.target.value = "";
                }}
              />
            </div>
            {erroDoArquivo && (
              <p id="modelo-erro-do-arquivo" role="alert" className="text-sm text-error-fg">
                {erroDoArquivo}
              </p>
            )}
          </div>
        )}

        {passo === "botoes" && (
          <div className="space-y-3">
            <p className="text-sm text-text-muted">
              {t("É opcional. A pessoa toca e a resposta chega na conversa. Dá para ter até 3 botões.")}
            </p>
            {dados.botoes.map((b, i) => (
              <div key={i} className="space-y-1.5">
                <label htmlFor={`${id}-botao-${i}`} className="block text-sm font-medium">
                  {t("Botão")} {i + 1}
                </label>
                <div className="flex items-center gap-2">
                  <Input
                    id={`${id}-botao-${i}`}
                    value={b}
                    className={TOQUE}
                    aria-invalid={erroNoBotao(i + 1)}
                    aria-describedby={descrito}
                    onChange={(e) => mudar({ botoes: dados.botoes.map((x, j) => (j === i ? e.target.value : x)) })}
                  />
                  <span className="w-10 shrink-0 text-right text-xs tabular-nums text-text-muted">
                    {b.length}/{LIMITES_DO_MODELO.textoDoBotao}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    className="size-11 shrink-0 p-0 md:size-9"
                    aria-label={`${t("Remover botão")} ${i + 1}`}
                    onClick={() => mudar({ botoes: dados.botoes.filter((_, j) => j !== i) })}
                  >
                    <Trash size={16} aria-hidden />
                  </Button>
                </div>
              </div>
            ))}
            {dados.botoes.length < LIMITE_BOTOES && (
              <Button type="button" variant="outline" className={TOQUE} onClick={() => mudar({ botoes: [...dados.botoes, ""] })}>
                <Plus size={14} aria-hidden />
                {t("Adicionar botão")}
              </Button>
            )}
          </div>
        )}

        {passo === "revisar" && editando && (
          <p className="text-sm text-text-muted">
            <strong className="text-text">{nomeLegivel(dados.nome)}</strong> ·{" "}
            {t("nome, idioma e categoria não mudam depois de criado.")}
          </p>
        )}

        {passo === "revisar" && !editando && (
          <div className="space-y-5">
            <div className="space-y-1.5">
              <label htmlFor={`${id}-nome`} className="block text-sm font-medium">
                {t("Nome do modelo")}
              </label>
              <Input
                id={`${id}-nome`}
                value={dados.nome}
                className={TOQUE}
                onChange={(e) => mudar({ nome: e.target.value })}
                aria-invalid={temErro}
                aria-describedby={cn(`${id}-nome-ajuda`, descrito)}
                data-testid="modelo-nome"
              />
              <p id={`${id}-nome-ajuda`} className="text-xs text-text-muted">
                {t("Só a sua equipe vê. Na lista, ele aparece sem acentos.")}{" "}
                {slugDoNome(dados.nome) && (
                  <>
                    {t("Na Meta ele fica como")} <span className="break-all font-mono">{slugDoNome(dados.nome)}</span>
                  </>
                )}
              </p>
            </div>
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">{t("Para que serve esta mensagem?")}</legend>
              {(["UTILITY", "MARKETING"] as const).map((c) => (
                <label
                  key={c}
                  className={cn(
                    "flex min-h-11 cursor-pointer items-start gap-3 rounded-md border p-3",
                    dados.categoria === c ? "border-accent" : "border-border",
                  )}
                >
                  <input
                    type="radio"
                    name={`${id}-categoria`}
                    className="mt-1 accent-accent"
                    checked={dados.categoria === c}
                    onChange={() => mudar({ categoria: c })}
                  />
                  <span>
                    <span className="block text-sm font-medium">{t(NOME_DA_CATEGORIA[c])}</span>
                    <span className="block text-sm text-text-muted">{t(EXPLICACAO_DA_CATEGORIA[c])}</span>
                  </span>
                </label>
              ))}
              <p className="text-xs text-text-muted">
                {t("A Meta cobra mais por Marketing e troca a categoria se o texto não combinar.")}
              </p>
            </fieldset>
            <div className="space-y-1.5">
              <label htmlFor={`${id}-idioma`} className="block text-sm font-medium">
                {t("Idioma da mensagem")}
              </label>
              <select
                id={`${id}-idioma`}
                className={cn("w-full rounded-sm border border-input bg-bg px-3 text-base md:text-sm", TOQUE, FOCO)}
                value={dados.idioma}
                onChange={(e) => mudar({ idioma: e.target.value })}
              >
                {IDIOMAS_DA_DEFINICAO.map((i) => (
                  <option key={i.codigo} value={i.codigo}>
                    {t(i.rotulo)}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {temErro && (
          <ul id={idDoErro} role="alert" className="space-y-1 text-sm text-error-fg">
            {visiveis.map((p, i) => (
              <li key={i}>{frase(p)}</li>
            ))}
          </ul>
        )}
      </div>

      {/* Uma prévia só. No celular ela vem aqui, antes dos botões de seguir e enviar. */}
      <details open className="min-w-0 lg:sticky lg:top-4 lg:row-span-2 lg:self-start">
        <summary className={cn("flex min-h-11 cursor-pointer items-center text-sm font-medium lg:hidden", FOCO)}>
          {t("Mostrar ou esconder a prévia")}
        </summary>
        <PreviaDaDefinicao
          cabecalho=""
          midiaUrl={dados.midiaUrl}
          midiaFormato={dados.midiaFormato}
          corpo={dados.texto}
          rodape=""
          botoes={dados.botoes.map((texto) => ({ tipo: "quick_reply", texto }))}
          etiquetas
        />
      </details>

      <div className="min-w-0 space-y-3 border-t border-border pt-4">
        {aviso}
        <div className="flex flex-wrap items-center gap-2">
          {indice > 0 && (
            <Button type="button" variant="outline" className={TOQUE} disabled={salvando} onClick={() => onPasso(passos[indice - 1]!)}>
              {t("Voltar")}
            </Button>
          )}
          {passo === "revisar" ? (
            <Button type="button" className={TOQUE} disabled={salvando} onClick={enviar} data-testid="modelo-enviar">
              {salvando ? t("Enviando…") : t("Enviar para análise da Meta")}
            </Button>
          ) : passo !== "partida" ? (
            <Button type="button" className={TOQUE} disabled={subindo} onClick={seguir} data-testid="modelo-seguir">
              {t("Continuar")}
            </Button>
          ) : null}
          <Button type="button" variant="link" className={cn(TOQUE, "ml-auto")} disabled={salvando} onClick={onPaginaUnica}>
            {t("Editar tudo numa página")}
          </Button>
        </div>
      </div>
    </div>
  );
}
