"use client";
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useT } from "@/hooks/i18n/useT";
import { usePermission } from "@/hooks/auth/AuthProvider";
import { useSendMessage } from "@/hooks/inbox/useSendMessage";
import { apiClient } from "@/lib/api/client";
import { motivoDaFalhaDaMensagem } from "@/lib/inbox/motivo-da-falha";
import { fonteDeTemplates, rotaDeTemplates, type FonteDeTemplates } from "@/lib/channels/templates-fonte";
import { renderTemplatePreview } from "@/lib/channels/meta/render-template";
import { NOME_DA_CATEGORIA, categoriaConhecida, nomeLegivel } from "@/lib/channels/meta/apresentacao-do-modelo";
import {
  aprovado,
  camposDoEnvio,
  camposFaltando,
  comecoDoTexto,
  ehSlotDeMidia,
  emAnalise,
  filtrarModelos,
  textoDoModelo,
  valoresIniciais,
  type ModeloDaConversa,
} from "@/lib/inbox/seletor-de-modelo";
import { PreviaDoModelo } from "@/components/channels/PreviaDoModelo";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { MagnifyingGlass } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

/**
 * F2.6 — O SELETOR DE MODELO: um componente só, para a janela fechada, para o
 * "Enviar modelo" do composer e para a nova conversa (embutido).
 *
 * A regra (o que listar, o que pedir, com o que pré-preencher) mora em
 * `lib/inbox/seletor-de-modelo.ts`, sem tela. Aqui fica só o desenho e os
 * estados: carregando; falha com "Tentar de novo"; nenhum aprovado mas N em
 * análise; nenhum modelo (admin vai a `/app/modelos`, atendente pede a quem
 * administra); busca sem resultado.
 *
 * O envio fica FORA do seletor (`useEnviarModelo`): na nova conversa o modelo
 * só sai depois que a conversa existe, e quem decide o momento é o painel.
 */

/** O que a pessoa escolheu e preencheu — o suficiente para enviar. */
export interface EscolhaDoModelo {
  /** O canal de onde veio a lista — decide onde o link é salvo. */
  provider: string | null;
  modelo: ModeloDaConversa;
  valores: Record<string, string>;
  /** Chaves dos links que a pessoa pediu para salvar no modelo. */
  salvar: string[];
  /** Todos os campos preenchidos: o botão de enviar espera isto. */
  completa: boolean;
}

const chaveDoModelo = (m: ModeloDaConversa) => `${m.name}|${m.language}`;

/**
 * A lista de modelos da conta desta conversa. A chave inclui a fonte: sem isso,
 * trocar de conversa entre canais serviria a lista em cache do canal anterior.
 */
function useModelosDaConversa(fonte: FonteDeTemplates | null) {
  return useQuery({
    queryKey: ["templates-da-conversa", fonte],
    enabled: fonte !== null,
    queryFn: async () => apiClient.get<{ data: { templates: ModeloDaConversa[] } }>(rotaDeTemplates(fonte!)),
    staleTime: 30_000,
  });
}

const CAMPO =
  // 16px e 44px no toque: o Safari do iPhone amplia a página ao focar campo
  // com fonte menor.
  "h-11 w-full rounded-md border border-input bg-background px-3 text-base md:text-sm lg:h-9 focus:outline-hidden focus:ring-1 focus:ring-ring";

export function SeletorDeModelo({
  provider,
  nomeDoContato,
  desabilitado = false,
  aoMudar,
}: {
  provider: string | null;
  nomeDoContato: string | null;
  desabilitado?: boolean;
  aoMudar: (escolha: EscolhaDoModelo | null) => void;
}) {
  const t = useT();
  const podeCriar = usePermission("settings.write");
  const fonte = fonteDeTemplates(provider);
  const consulta = useModelosDaConversa(fonte);
  const [busca, setBusca] = useState("");
  const [escolhido, setEscolhido] = useState<ModeloDaConversa | null>(null);
  const [valores, setValores] = useState<Record<string, string>>({});
  const [salvar, setSalvar] = useState<Record<string, boolean>>({});

  const campos = escolhido ? camposDoEnvio(escolhido, nomeDoContato) : [];

  /** Avisa o dono a cada mudança — no evento, não num efeito. */
  function mudar(modelo: ModeloDaConversa | null, vals: Record<string, string>, salv: Record<string, boolean>) {
    setEscolhido(modelo);
    setValores(vals);
    setSalvar(salv);
    if (!modelo) return aoMudar(null);
    aoMudar({
      provider,
      modelo,
      valores: vals,
      salvar: Object.keys(salv).filter((k) => salv[k]),
      completa: camposFaltando(camposDoEnvio(modelo, nomeDoContato), vals).length === 0,
    });
  }

  if (!fonte) return null;

  if (consulta.isPending) {
    return (
      <p role="status" className="py-6 text-center text-sm text-muted-foreground">
        {t("Carregando modelos…")}
      </p>
    );
  }

  if (consulta.isError) {
    return (
      <div role="alert" className="flex flex-col items-center gap-2 py-6 text-center text-sm">
        <p className="text-muted-foreground">{t("Não consegui carregar os modelos.")}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => void consulta.refetch()}>
          {t("Tentar de novo")}
        </Button>
      </div>
    );
  }

  // `daConexao: false` é a rota oficial dizendo "este é de outra conexão da
  // empresa": a Meta recusaria o envio por este número. As outras fontes não
  // mandam o campo e ficam como estão.
  const todos = (consulta.data?.data.templates ?? []).filter((m) => m.daConexao !== false);
  const aprovados = todos.filter(aprovado);

  if (aprovados.length === 0) {
    const analise = emAnalise(todos);
    return (
      <div role="status" className="flex flex-col items-center gap-2 py-6 text-center text-sm text-muted-foreground">
        <p>{t("Nenhum modelo aprovado ainda.")}</p>
        {analise > 0 ? (
          <p>
            {analise === 1
              ? t("1 modelo está em análise pela Meta. Avisamos na Central quando ela responder.")
              : `${analise} ${t("modelos estão em análise pela Meta. Avisamos na Central quando ela responder.")}`}
          </p>
        ) : podeCriar ? (
          <Button asChild variant="outline" size="sm">
            <Link href="/app/modelos">{t("Criar modelo")}</Link>
          </Button>
        ) : (
          <p>{t("Peça a quem administra a conta para criar um modelo.")}</p>
        )}
      </div>
    );
  }

  if (!escolhido) {
    const lista = filtrarModelos(aprovados, busca);
    // O idioma só aparece quando o mesmo nome existe em mais de um.
    const nomes = new Map<string, number>();
    for (const m of aprovados) nomes.set(m.name, (nomes.get(m.name) ?? 0) + 1);
    return (
      <div className="flex min-h-0 flex-col gap-3">
        <label className="relative block">
          <span className="sr-only">{t("Buscar modelo")}</span>
          <MagnifyingGlass
            size={16}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder={t("Buscar modelo")}
            disabled={desabilitado}
            className={cn(CAMPO, "pl-9")}
          />
        </label>
        {lista.length === 0 ? (
          <p role="status" className="py-4 text-center text-sm text-muted-foreground">
            {t("Nenhum modelo encontrado para")} “{busca.trim()}”.
          </p>
        ) : (
          <ul className="flex flex-col gap-1" aria-label={t("Modelos aprovados")}>
            {lista.map((m) => {
              const categoria = categoriaConhecida(m.category ?? null);
              return (
                <li key={chaveDoModelo(m)}>
                  <button
                    type="button"
                    disabled={desabilitado}
                    onClick={() => {
                      const iniciais = valoresIniciais(camposDoEnvio(m, nomeDoContato));
                      mudar(m, iniciais, {});
                    }}
                    className="flex w-full flex-col gap-0.5 rounded-md border border-transparent px-3 py-2 text-left transition-colors hover:border-border hover:bg-muted focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden"
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-medium">
                        {nomeLegivel(m.name)}
                        {(nomes.get(m.name) ?? 0) > 1 && (
                          <span className="ml-1 font-normal text-muted-foreground">· {m.language}</span>
                        )}
                      </span>
                      {categoria && (
                        <span className="shrink-0 text-xs text-muted-foreground">{t(NOME_DA_CATEGORIA[categoria])}</span>
                      )}
                    </span>
                    <span className="line-clamp-2 text-xs text-muted-foreground">{comecoDoTexto(m)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  }

  // A prévia é a da mensagem inteira, com os valores digitados. O arquivo
  // guardado no CRM entra no lugar do link do cabeçalho: é a miniatura.
  const valoresDaPrevia = { ...valores };
  if (escolhido.midia) {
    const slot = (escolhido.slots ?? []).find(ehSlotDeMidia);
    if (slot) valoresDaPrevia[slot.valueKey] = escolhido.midia.url;
  }
  const previa = renderTemplatePreview(escolhido.components ?? [], valoresDaPrevia, {
    name: escolhido.name,
    language: escolhido.language,
  });

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">{nomeLegivel(escolhido.name)}</p>
        <Button type="button" variant="ghost" size="sm" disabled={desabilitado} onClick={() => mudar(null, {}, {})}>
          {t("Trocar modelo")}
        </Button>
      </div>

      {campos.length > 0 && (
        <div className="flex flex-col gap-3">
          {campos.map((campo) => {
            const vazio = !(valores[campo.valueKey] ?? "").trim();
            const idDaDica = `dica-${campo.valueKey}`;
            return (
              <div key={campo.valueKey} className="flex flex-col gap-1">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium">{campo.traduzir ? t(campo.rotulo) : campo.rotulo}</span>
                  <input
                    type={campo.tipo === "link" ? "url" : "text"}
                    value={valores[campo.valueKey] ?? ""}
                    onChange={(e) => mudar(escolhido, { ...valores, [campo.valueKey]: e.target.value }, salvar)}
                    placeholder={campo.dica ?? ""}
                    required
                    aria-invalid={vazio}
                    aria-describedby={campo.dica ? idDaDica : undefined}
                    disabled={desabilitado}
                    className={CAMPO}
                  />
                </label>
                {campo.dica && (
                  <span id={idDaDica} className="text-xs text-muted-foreground">
                    {t("Exemplo:")} {campo.dica}
                  </span>
                )}
                {/* Gravar o link no modelo é escrita do catálogo: só admin (PATCH da rota). */}
                {campo.podeSalvar && podeCriar && (
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={salvar[campo.valueKey] ?? false}
                      onChange={(e) => mudar(escolhido, valores, { ...salvar, [campo.valueKey]: e.target.checked })}
                      disabled={desabilitado}
                    />
                    {t("Salvar este link no modelo")}
                  </label>
                )}
              </div>
            );
          })}
        </div>
      )}

      <PreviaDoModelo previa={previa} tom="neutro" />
    </div>
  );
}

/**
 * O envio voltou 200 mas PAROU? Mesma régua da bolha (`MessageBubble`,
 * `paradaSemConexao`): `queued` com `queued_reason` e sem ser a otimista.
 * `pausa` é o limite de velocidade do canal (`*_throttled`), que o reenvio
 * desacelerado manda sozinho; o resto não sai sem alguém agir.
 */
export function paradaDoEnvio(
  m: { status?: string | null; metadata?: Record<string, unknown> | null } | null | undefined,
): "sem_conexao" | "pausa" | "nao_configurado" | null {
  if (!m || m.status !== "queued") return null;
  const motivo = m.metadata?.["queued_reason"];
  if (typeof motivo !== "string" || !motivo || m.metadata?.["_optimistic"]) return null;
  if (motivo === "channel_session_not_working") return "sem_conexao";
  if (motivo.endsWith("_throttled")) return "pausa";
  return "nao_configurado";
}

/**
 * O envio do modelo escolhido, compartilhado pelo diálogo e pela nova conversa.
 *
 * ─── 2xx NÃO é "saiu" ───────────────────────────────────────────────────────
 *
 * A rota grava a linha ANTES de tentar o transporte e, quando o envio falha,
 * atualiza a MESMA linha para `failed` e devolve 200 com ela. Um `onSuccess`
 * que só olha o código HTTP celebra o que não saiu: em 2026-09-21 um modelo com
 * cabeçalho de imagem virou `template_missing_values: 1`, e o operador leu
 * "Modelo enviado" com nada no aparelho do cliente. Fora da janela este é o
 * único caminho que ele tem — mentir aqui custa o lead inteiro.
 *
 * O link marcado para salvar é gravado DEPOIS que o envio sai, para um link que
 * a plataforma recusou não virar o padrão do modelo.
 */
export function useEnviarModelo() {
  const t = useT();
  const send = useSendMessage();
  const qc = useQueryClient();

  function salvarNoModelo(escolha: EscolhaDoModelo) {
    const fonte = fonteDeTemplates(escolha.provider);
    if (!fonte || escolha.salvar.length === 0) return;
    const values = Object.fromEntries(escolha.salvar.map((k) => [k, escolha.valores[k] ?? ""]));
    apiClient
      .patch(rotaDeTemplates(fonte), { name: escolha.modelo.name, language: escolha.modelo.language, values })
      .then(() => qc.invalidateQueries({ queryKey: ["templates-da-conversa", fonte] }))
      .catch(() => toast.error(t("O modelo saiu, mas não consegui salvar o link nele.")));
  }

  /** Resolve `true` só quando a mensagem não voltou `failed`. Nunca rejeita. */
  function enviar(
    conversationId: string,
    escolha: EscolhaDoModelo,
    opcoes: { sucesso?: string; tituloDaFalha?: string } = {},
  ): Promise<boolean> {
    const titulo = opcoes.tituloDaFalha ?? t("Não consegui enviar o modelo.");
    return new Promise((resolve) => {
      send.mutate(
        {
          conversation_id: conversationId,
          type: "template",
          template_name: escolha.modelo.name,
          template_language: escolha.modelo.language,
          // O servidor reescreve o texto a partir do espelho (F2.1); este é o
          // de fallback, e a bolha otimista mostra ele até o servidor responder.
          body: textoDoModelo(escolha.modelo),
          template_values: escolha.valores,
        },
        {
          onSuccess: (res) => {
            const enviada = res.data;
            if (enviada?.status === "failed") {
              toast.error(titulo, { description: motivoDaFalhaDaMensagem(enviada, t) });
              return resolve(false);
            }
            // `queued` com motivo é a linha que o envio PAROU (a mesma régua da
            // bolha, `paradaSemConexao`): 200 sem ter saído. Só a pausa pedida
            // pelo canal é reenviada sozinha; as outras ficam paradas na conversa.
            const parada = paradaDoEnvio(enviada);
            if (parada === "pausa") {
              // O servidor aceitou e reenvia sozinho: o link marcado vale.
              salvarNoModelo(escolha);
              toast.info(t("O canal pediu uma pausa — o modelo sai sozinho em seguida."));
              return resolve(true);
            }
            if (parada) {
              toast.error(titulo, {
                description:
                  parada === "sem_conexao"
                    ? t("O número desta conversa está sem conexão. O modelo ficou parado na conversa e não foi enviado.")
                    : t("O número desta conversa não está pronto para enviar. O modelo ficou parado na conversa e não foi enviado."),
              });
              return resolve(false);
            }
            salvarNoModelo(escolha);
            toast.success(opcoes.sucesso ?? t("Modelo enviado — a janela reabre quando o cliente responder."));
            resolve(true);
          },
          onError: (e: unknown) => {
            const motivo = e instanceof Error ? e.message : null;
            if (opcoes.tituloDaFalha) toast.error(titulo, motivo ? { description: motivo } : undefined);
            else toast.error(motivo ?? titulo);
            resolve(false);
          },
        },
      );
    });
  }

  return { enviar, enviando: send.isPending };
}

/**
 * O seletor num diálogo (computador) ou numa folha inferior (celular). Abre da
 * janela fechada e do "+" do composer. A folha é só CSS: o modal anima pela
 * variável `--ds-modal-y` (ver `app/globals.css`), então no celular basta
 * ancorá-lo no rodapé e zerar a variável.
 */
export function EnviarModeloDialog({
  aberto,
  aoMudarAberto,
  conversationId,
  provider,
  nomeDoContato,
  janelaAberta = false,
}: {
  aberto: boolean;
  aoMudarAberto: (aberto: boolean) => void;
  conversationId: string;
  provider: string | null;
  nomeDoContato: string | null;
  janelaAberta?: boolean;
}) {
  const t = useT();
  const [escolha, setEscolha] = useState<EscolhaDoModelo | null>(null);
  const { enviar, enviando } = useEnviarModelo();

  function fechar(v: boolean) {
    if (!v) setEscolha(null);
    aoMudarAberto(v);
  }

  async function confirmar() {
    if (!escolha?.completa) return;
    const ok = await enviar(conversationId, escolha, janelaAberta ? { sucesso: t("Modelo enviado.") } : {});
    if (ok) fechar(false);
  }

  return (
    <Dialog open={aberto} onOpenChange={fechar}>
      <DialogContent
        className={cn(
          "max-w-xl",
          "max-md:top-auto max-md:bottom-0 max-md:max-h-[90dvh] max-md:translate-y-0 max-md:rounded-t-xl max-md:[--ds-modal-y:0%]",
        )}
      >
        <DialogHeader>
          <DialogTitle>{t("Enviar modelo")}</DialogTitle>
          <DialogDescription>{t("Mensagem aprovada pela Meta. Confira a prévia antes de enviar.")}</DialogDescription>
        </DialogHeader>
        <SeletorDeModelo
          provider={provider}
          nomeDoContato={nomeDoContato}
          desabilitado={enviando}
          aoMudar={setEscolha}
        />
        {escolha && (
          <DialogFooter className="items-center gap-2">
            {!escolha.completa && (
              <p className="text-xs text-muted-foreground sm:mr-auto">{t("Preencha todos os campos para enviar.")}</p>
            )}
            <Button type="button" onClick={() => void confirmar()} disabled={!escolha.completa || enviando}>
              {enviando ? t("Enviando…") : t("Enviar modelo")}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
