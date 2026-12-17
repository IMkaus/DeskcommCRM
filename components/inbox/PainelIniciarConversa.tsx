"use client";
/**
 * O painel "Iniciar conversa" do Inbox (issue #2813).
 *
 * ─── Por que ele existe ─────────────────────────────────────────────────────
 *
 * Até aqui, começar uma conversa exigia passar pela tabela de Contatos: o
 * atendente abria Contatos, achava (ou criava) a ficha, clicava no ícone de
 * conversa. Quem trabalha o dia inteiro DENTRO do Inbox tinha de sair dele para
 * falar com alguém. Este painel traz o mesmo caminho para o topo da lista.
 *
 * ─── O que ele NÃO reinventa ────────────────────────────────────────────────
 *
 * Nada da regra de canal, de contato ou de atribuição mora aqui:
 *
 *   • a lista de números conectados e a escolha do canal saem de
 *     `useConversaNovaComEscolhaDeCanal` / `SeletorDeCanalParaConversa` — o
 *     MESMO componente que a tabela de Contatos usa (#2382). Canais sociais
 *     ficam de fora porque `candidatosParaConversaNova` já os exclui: eles não
 *     iniciam conversa com um contato de telefone. Aqui não há segunda peneira;
 *     duas listas divergem no dia em que uma ganhar regra nova;
 *   • o POST é o mesmo `POST /conversations/open-with-contact`, com o mesmo
 *     `channel_session_id` e o mesmo `role: agent` do servidor;
 *   • a ficha é reusada porque o painel manda `contact_id` quando o número
 *     digitado já é de alguém da base, em vez de mandar só o telefone e deixar
 *     a rota criar de novo;
 *   • a ATRIBUIÇÃO segue `useContinuarPorOutroNumero` (#2450): `claim` com
 *     `expected_assignee: null` grava o dono E o silêncio do bot na mesma
 *     transação. Abrir conversa por aqui não é abrir conversa para a IA.
 *
 * ─── O telefone digitado ────────────────────────────────────────────────────
 *
 * `normalizePhoneBR` (`lib/channels/phone-variants.ts`) é a régua do produto
 * para o telefone que chega de fora: DDD + número ganha `+55`, o celular ganha
 * o nono dígito, quem veio com `+` passa direto. A mesma função lê o CSV de
 * contatos e o webhook de captação.
 *
 * ─── O número e o modelo (F2.5) ─────────────────────────────────────────────
 *
 * A ordem é para quem → por qual número → mensagem ou modelo. "Por qual número"
 * só aparece com DOIS ou mais canais elegíveis, e é a mesma opção de rádio do
 * diálogo de canal (`OpcaoDeCanal`). No número oficial, a janela de 24 horas
 * decide a caixa: ela vem do `last_inbound_at` da conversa que o contato JÁ tem
 * naquele número; contato novo, ou sem conversa ali, é janela fechada — e a caixa
 * de texto vira o seletor de modelo (`SeletorDeModelo`, embutido). O modelo sai
 * depois que a conversa existe e foi assumida; se ele falhar, a conversa abre
 * mesmo assim e a tela diz que o modelo não foi enviado.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  type AlvoDeConversa,
  OpcaoDeCanal,
  useConversaNovaComEscolhaDeCanal,
} from "@/components/channels/SeletorDeCanalParaConversa";
import {
  SeletorDeModelo,
  paradaDoEnvio,
  useEnviarModelo,
  type EscolhaDoModelo,
} from "@/components/inbox/SeletorDeModelo";
import { motivoDaFalhaDaMensagem } from "@/lib/inbox/motivo-da-falha";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { elegiveisParaConversaNova } from "@/lib/channels/conversa-nova";
import { aJanelaRegulatoriaSeAplica, canalAceitaTextoLivreAgora } from "@/lib/channels/janela";
import { fonteDeTemplates } from "@/lib/channels/templates-fonte";
import { normalizePhoneBR, phoneForDisplay, samePhone } from "@/lib/channels/phone-variants";
import { rotuloParaAEquipe } from "@/lib/contacts/rotulo-do-contato";
import { assumirConversaAoAbrir } from "@/lib/inbox/assumir-conversa-ao-abrir";
import { ChatCircle, UserCircle, Users } from "@/lib/ui/icons";
import { useAuth, usePermission } from "@/hooks/auth/AuthProvider";
import { useContactList } from "@/hooks/contacts/useContactList";
import { useT } from "@/hooks/i18n/useT";
import { useMessageTemplates } from "@/hooks/inbox/useMessageTemplates";
import type { Contact } from "@/lib/types/contacts";
import type { ChannelSession } from "@/hooks/channels/useChannelSessions";
import { cn } from "@/lib/utils";

/**
 * O corpo do painel — os três campos que o operador preenche.
 *
 * Mora num componente PRÓPRIO porque ele só deve EXISTIR com o diálogo aberto:
 * as duas leituras que ele faz (`/api/v1/contacts` e `/api/v1/message-templates`)
 * não têm por que sair no carregamento do Inbox para quem nem tocou no botão.
 * Dentro do `<DialogContent>` ele é montado só quando o diálogo abre, e
 * desmontado quando fecha — o estado novo a cada abertura vem de graça.
 */
/** O que o painel entrega ao confirmar. */
interface PedidoDeConversa {
  alvo: AlvoDeConversa;
  /** `null` = a tela não escolheu (lista de canais indisponível): o hook decide. */
  canal: string | null;
  mensagem: string;
  modelo: EscolhaDoModelo | null;
}

function CorpoDoPainel({
  abrindo,
  candidatos,
  aoConfirmar,
  aoCancelar,
}: {
  abrindo: boolean;
  candidatos: ChannelSession[];
  aoConfirmar: (pedido: PedidoDeConversa) => void;
  aoCancelar: () => void;
}) {
  const t = useT();
  const [termo, setTermo] = useState("");
  const [termoBuscado, setTermoBuscado] = useState("");
  const [nome, setNome] = useState("");
  const [mensagem, setMensagem] = useState("");
  // `""` é o valor que o Radix lê como "nada escolhido" e troca pelo placeholder,
  // que é o rótulo visível do gatilho. Um valor que não é `SelectItem` deixaria a caixa vazia.
  const [modelo, setModelo] = useState("");
  const [contatoEscolhido, setContatoEscolhido] = useState<Contact | null>(null);
  const [canalMarcado, setCanalMarcado] = useState<string | null>(null);
  const [escolhaDoModelo, setEscolhaDoModelo] = useState<EscolhaDoModelo | null>(null);
  // O relógio da janela é lido uma vez por abertura do painel: o painel vive
  // segundos, e um `new Date()` no render quebra a pureza que o compilador exige.
  const [agora] = useState(() => new Date());

  /**
   * A busca anda 250 ms atrás da digitação: cada tecla é uma ida ao servidor, e
   * a lista de contatos de uma operação real é grande.
   */
  useEffect(() => {
    const id = setTimeout(() => setTermoBuscado(termo.trim()), 250);
    return () => clearTimeout(id);
  }, [termo]);

  const busca = useContactList({ search: termoBuscado || undefined, limit: 20 });
  const contatos = useMemo(
    () =>
      (busca.data?.pages.flatMap((pagina) => pagina.data) ?? []).filter(
        (c) => !c.is_anonymized && Boolean(c.phone_number),
      ),
    [busca.data],
  );

  const telefone = normalizePhoneBR(termo);

  /**
   * O número digitado já é de alguém da base? Então a ficha é DELA.
   *
   * A comparação é por `samePhone`, que enxerga o nono dígito: `+5531998966398` e
   * `+553198966398` são a mesma pessoa, e tratá-las como duas criaria o segundo
   * contato que a issue veio evitar.
   */
  const contatoDoTelefone = useMemo(() => {
    if (!telefone) return null;
    return contatos.find((c) => c.phone_number && samePhone(c.phone_number, telefone)) ?? null;
  }, [contatos, telefone]);

  const alvoContato = contatoEscolhido ?? contatoDoTelefone;
  const outros = contatos.filter((c) => c.id !== alvoContato?.id);

  const modelos = useMessageTemplates();
  const listaDeModelos = modelos.data ?? [];

  // ── Passo 2: por qual número ──
  const elegiveis = elegiveisParaConversaNova(candidatos);
  const canal = elegiveis.find((c) => c.id === canalMarcado) ?? elegiveis[0] ?? null;
  const comJanela = Boolean(canal && aJanelaRegulatoriaSeAplica(canal.provider) && fonteDeTemplates(canal.provider));

  // ── A janela: a conversa que o contato JÁ tem neste número ──
  const conversaExistente = useQuery({
    queryKey: ["janela-da-conversa-nova", alvoContato?.id ?? null, canal?.id ?? null],
    enabled: comJanela && Boolean(alvoContato),
    queryFn: async () => {
      const qs = new URLSearchParams({ contact_id: alvoContato!.id, channel_session_id: canal!.id, limit: "1" });
      return apiClient.get<{ data: Array<{ last_inbound_at: string | null }> }>(`/api/v1/conversations?${qs}`);
    },
    staleTime: 30_000,
  });
  const conferindoJanela = comJanela && Boolean(alvoContato) && conversaExistente.isPending;
  // Contato novo não tem conversa: janela fechada. Leitura que falhou também
  // oferece o modelo — modelo sai com a janela aberta ou fechada; texto livre não.
  const precisaDeModelo =
    comJanela &&
    !conferindoJanela &&
    !canalAceitaTextoLivreAgora(canal!.provider, conversaExistente.data?.data[0]?.last_inbound_at ?? null, agora);

  const alvo: AlvoDeConversa | null = alvoContato
    ? { contact_id: alvoContato.id }
    : telefone
      ? { phone_number: telefone, ...(nome.trim() ? { name: nome.trim() } : {}) }
      : null;

  return (
    <>
      <div className="space-y-4">
        {/* ── Passo 1: para quem ─────────────────────────────────────────── */}
        <div className="space-y-1.5">
          <Label htmlFor="iniciar-conversa-para-quem">{t("Para quem")}</Label>
          <Input
            id="iniciar-conversa-para-quem"
            value={termo}
            autoComplete="off"
            placeholder={t("Telefone ou nome do contato")}
            onChange={(evento) => {
              setTermo(evento.target.value);
              setContatoEscolhido(null);
            }}
          />

          {alvoContato ? (
            <div
              className={cn(
                "flex items-center gap-2 rounded-lg border border-primary bg-primary/5 px-3 py-2",
                "text-sm",
              )}
            >
              <UserCircle size={16} weight="regular" aria-hidden className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                {t("Contato existente")}: {rotuloParaAEquipe(alvoContato, t)}
              </span>
            </div>
          ) : telefone ? (
            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
              <UserCircle size={16} weight="regular" aria-hidden className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                {t("Novo contato")}: {phoneForDisplay(telefone)}
              </span>
            </div>
          ) : null}

          {outros.length > 0 && (
            <div className="max-h-40 space-y-1 overflow-y-auto pt-1">
              {outros.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={cn(
                    "flex w-full items-center gap-2 rounded-lg border border-border px-3 py-2 text-left text-sm",
                    "hover:border-accent hover:bg-accent-soft",
                  )}
                  onClick={() => setContatoEscolhido(c)}
                >
                  <Users size={16} weight="regular" aria-hidden className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{rotuloParaAEquipe(c, t)}</span>
                  {c.phone_number && (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {phoneForDisplay(c.phone_number)}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}

          {termoBuscado.length >= 2 && !busca.isFetching && outros.length === 0 && !alvoContato && (
            <p className="text-xs text-muted-foreground">{t("Nenhum contato encontrado")}</p>
          )}
        </div>

        {/* ── Passo 3: nome do contato novo e primeira mensagem ───────────── */}
        {!alvoContato && (
          <div className="space-y-1.5">
            <Label htmlFor="iniciar-conversa-nome">{t("Nome (opcional)")}</Label>
            <Input
              id="iniciar-conversa-nome"
              value={nome}
              autoComplete="off"
              placeholder={t("Como o contato aparece no CRM")}
              onChange={(evento) => setNome(evento.target.value)}
            />
          </div>
        )}

        {elegiveis.length >= 2 && (
          <div className="space-y-1.5">
            <p id="iniciar-conversa-numero" className="text-sm font-medium">{t("Por qual número")}</p>
            <div role="radiogroup" aria-labelledby="iniciar-conversa-numero" className="space-y-2">
              {candidatos.map((c) => (
                <OpcaoDeCanal
                  key={c.id}
                  canal={c}
                  escolhido={canal?.id === c.id}
                  elegivel={elegiveis.some((e) => e.id === c.id)}
                  aoMudar={() => {
                    setCanalMarcado(c.id);
                    setEscolhaDoModelo(null);
                  }}
                />
              ))}
            </div>
          </div>
        )}

        {conferindoJanela ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t("Conferindo a janela de 24 horas deste contato…")}
          </p>
        ) : precisaDeModelo ? (
          <div className="space-y-1.5">
            <p className="text-sm font-medium">{t("Modelo de mensagem")}</p>
            <p className="text-xs text-muted-foreground">
              {t("Este contato não escreveu neste número nas últimas 24 horas: a conversa começa com um modelo aprovado.")}
            </p>
            <SeletorDeModelo
              key={`${alvoContato?.id ?? telefone}|${canal?.id}`}
              provider={canal!.provider ?? null}
              nomeDoContato={alvoContato?.name ?? (nome.trim() || null)}
              desabilitado={abrindo}
              aoMudar={setEscolhaDoModelo}
            />
          </div>
        ) : (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="iniciar-conversa-mensagem">{t("Primeira mensagem")}</Label>
            {listaDeModelos.length > 0 && (
              <Select
                value={modelo}
                onValueChange={(escolhido) => {
                  setModelo(escolhido);
                  const achado = listaDeModelos.find((m) => m.id === escolhido);
                  if (achado) setMensagem(achado.body);
                }}
              >
                <SelectTrigger
                  className="h-7 w-auto gap-1 text-xs"
                  aria-label={t("Usar resposta rápida")}
                >
                  <SelectValue placeholder={t("Usar resposta rápida")} />
                </SelectTrigger>
                <SelectContent>
                  {listaDeModelos.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <Textarea
            id="iniciar-conversa-mensagem"
            value={mensagem}
            rows={3}
            placeholder={t("O que dizer ao contato (opcional)")}
            onChange={(evento) => setMensagem(evento.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {t("A conversa abre atribuída a você: a IA não assume este atendimento.")}
          </p>
        </div>
        )}
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" disabled={abrindo} onClick={aoCancelar}>
          {t("Cancelar")}
        </Button>
        <Button
          type="button"
          disabled={!alvo || abrindo || conferindoJanela || (precisaDeModelo && !escolhaDoModelo?.completa)}
          aria-busy={abrindo}
          onClick={() => {
            if (!alvo) return;
            aoConfirmar({
              alvo,
              canal: canal?.id ?? null,
              mensagem: precisaDeModelo ? "" : mensagem.trim(),
              modelo: precisaDeModelo ? escolhaDoModelo : null,
            });
          }}
        >
          {abrindo ? t("Abrindo…") : t("Criar conversa")}
        </Button>
      </DialogFooter>
    </>
  );
}

export function IniciarConversaDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const { user } = useAuth();
  /** A primeira mensagem, lida no `aoAbrir` — quando a conversa já existe. */
  const primeiraMensagem = useRef("");
  /** O modelo da janela fechada, enviado no `aoAbrir` depois de assumir. */
  const primeiroModelo = useRef<EscolhaDoModelo | null>(null);
  const { enviar: enviarModelo } = useEnviarModelo();

  const { iniciarConversa, abrirPor, candidatos, abrindo, seletor } = useConversaNovaComEscolhaDeCanal({
    aoAbrir: async (conversationId) => {
      /**
       * ATRIBUIR antes de qualquer mensagem. `expected_assignee: null` é o
       * contrato de "assuma se estiver livre" — o dono passa a ser quem iniciou
       * e o bot é silenciado na mesma transação (mesma chamada de
       * `useContinuarPorOutroNumero`). Recusa (409) significa que a conversa
       * reaberta já tinha dono: aí não se rouba atendimento de ninguém, e a
       * conversa segue aberta na tela.
       *
       * A chamada mora em `lib/inbox/assumir-conversa-ao-abrir` desde a #3483:
       * o cadastro de contato e de negócio pedem o MESMO claim depois de
       * salvar, e duas cópias divergiriam no dia em que a regra ganhasse um
       * detalhe. Os desfechos são os de antes — `true` = a conversa é sua;
       * `false` = sem dono seu, e a primeira mensagem não sai: não se fala na
       * conversa de outro atendente, nem numa que a IA ainda atende.
       */
      const assumiu = await assumirConversaAoAbrir(conversationId, { userId: user.id, t });

      const modelo = primeiroModelo.current;
      const texto = primeiraMensagem.current.trim();
      if (modelo && assumiu) {
        // `enviarModelo` nunca rejeita e já diz o que houve: a falha vira
        // "a conversa abriu, mas o modelo não foi enviado", e a tela segue.
        await enviarModelo(conversationId, modelo, {
          sucesso: t("Modelo enviado."),
          tituloDaFalha: t("A conversa abriu, mas o modelo não foi enviado."),
        });
      } else if (texto && assumiu) {
        const tituloDaFalha = t("A conversa abriu, mas a primeira mensagem não pôde ser enviada.");
        try {
          // 2xx NÃO é "saiu": a rota devolve 200 com a linha `failed`, ou
          // `queued` PARADA por falta de conexão (a régua de `paradaDoEnvio`).
          const res = await apiClient.post<{
            data?: {
              status?: string | null;
              metadata?: Record<string, unknown> | null;
              error_code?: string | null;
              error_message?: string | null;
            };
          }>("/api/v1/messages", { conversation_id: conversationId, body: texto });
          const enviada = res?.data;
          const parada = paradaDoEnvio(enviada);
          if (enviada?.status === "failed") {
            toast.error(tituloDaFalha, {
              description: motivoDaFalhaDaMensagem(
                { error_code: enviada.error_code ?? null, error_message: enviada.error_message ?? null },
                t,
              ),
            });
          } else if (parada === "pausa") {
            toast.info(t("O canal pediu uma pausa — a mensagem sai sozinha em seguida."));
          } else if (parada === "sem_conexao" || parada === "nao_configurado") {
            toast.error(tituloDaFalha, {
              description:
                parada === "sem_conexao"
                  ? t("O número desta conversa está sem conexão. A mensagem ficou parada na conversa e não foi enviada.")
                  : t("O número desta conversa não está pronto para enviar. A mensagem ficou parada na conversa e não foi enviada."),
            });
          }
        } catch (e) {
          // A conversa existe: perder a primeira frase é ruim, perder a tela é
          // pior. O erro é dito COM o motivo do servidor (ex.: a janela de 24 h
          // fechada pede modelo), e o atendente continua onde precisa estar.
          // Texto sem o envelope da casa não foi escrito para a tela.
          const motivo = e instanceof ApiError && !e.semEnvelope && e.message !== e.code ? e.message : null;
          toast.error(tituloDaFalha, motivo ? { description: motivo } : undefined);
        }
      } else if (modelo || texto) {
        // Sem dono seu, nada sai — e quem clicou precisa saber que o que
        // escolheu ficou para trás (o claim já disse por quê).
        toast.info(
          modelo
            ? t("A conversa abriu, mas o modelo não foi enviado: ela não ficou com você.")
            : t("A conversa abriu, mas a primeira mensagem não foi enviada: ela não ficou com você."),
        );
      }

      await qc.invalidateQueries({ queryKey: ["conversations"] });
      onOpenChange(false);
      router.push(`/app/inbox?id=${conversationId}`);
    },
  });

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("Nova conversa")}</DialogTitle>
            <DialogDescription>
              {t(
                "Diga para quem e o que dizer. O canal de saída é você quem escolhe quando há mais de um número.",
              )}
            </DialogDescription>
          </DialogHeader>
          <CorpoDoPainel
            abrindo={abrindo}
            candidatos={candidatos}
            aoCancelar={() => onOpenChange(false)}
            aoConfirmar={({ alvo, canal, mensagem, modelo }) => {
              primeiraMensagem.current = mensagem;
              primeiroModelo.current = modelo;
              void (canal ? abrirPor(alvo, canal) : iniciarConversa(alvo));
            }}
          />
        </DialogContent>
      </Dialog>

      {/* O seletor de canal (#2382) POR CIMA do painel: cancelar volta para os
          campos preenchidos, em vez de jogar fora o que já foi digitado. */}
      {seletor}
    </>
  );
}

/**
 * O botão do topo da lista do Inbox, com o painel atrás dele.
 *
 * A guarda de papel é a mesma do fluxo equivalente: `inbox.claim` é o posto
 * `agent`, que é o que a rota exige para abrir conversa em nome da organização.
 * Quem não pode atender não vê um botão que o servidor vai recusar.
 */
export function BotaoIniciarConversa() {
  const t = useT();
  const podeIniciar = usePermission("inbox.claim");
  const [aberto, setAberto] = useState(false);

  if (!podeIniciar) return null;

  return (
    <>
      {/*
        COMPACTO no computador, FLUTUANTE no celular — as duas metades de
        #5472 e #5465, que não se sobrepõem.

        #5472: o botão ocupava a linha inteira acima da busca e dos filtros e
        pesava mais que a própria lista; a ação secundária virava o elemento
        mais visível da coluna. `flex` + `size="sm"` mantêm o alvo de toque do
        tamanho do rótulo, sem esticar.

        #5465: no celular a faixa larga custava 52px de topo para um comando
        de uma vez por sessão — ela some (`max-md:hidden`) e o MESMO comando
        vira o botão flutuante "Nova conversa" abaixo. Os dois não coexistem.
        `--rodape-ocupado`/safe-area descontam a barra de baixo, pelo mesmo
        motivo que a camada da conversa desconta.
      */}
      <div className="flex px-3 pt-2 pb-1 max-md:hidden">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-1.5"
          onClick={() => setAberto(true)}
        >
          <ChatCircle size={16} weight="regular" aria-hidden />
          {t("Iniciar conversa")}
        </Button>
      </div>
      <Button
        type="button"
        variant="outline"
        data-testid="nova-conversa-no-celular"
        className="fixed right-4 z-40 gap-2 rounded-full shadow-lg md:hidden"
        style={{ bottom: "calc(env(safe-area-inset-bottom) + var(--rodape-ocupado, 0px) + 1rem)" }}
        onClick={() => setAberto(true)}
      >
        <ChatCircle size={16} weight="regular" aria-hidden />
        {t("Nova conversa")}
      </Button>
      <IniciarConversaDialog open={aberto} onOpenChange={setAberto} />
    </>
  );
}
