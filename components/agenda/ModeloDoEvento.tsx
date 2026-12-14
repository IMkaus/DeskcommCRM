"use client";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import {
  LIMITE_DO_MODELO_DA_DESCRICAO,
  LIMITE_DO_MODELO_DO_TITULO,
  MODOS_DA_DESCRICAO_DO_EVENTO,
  MODOS_DO_TITULO_DO_EVENTO,
  VARIAVEIS_DO_EVENTO,
  mensagemDaRecusa,
  textosDoEvento,
  validaModelo,
  type ClienteDoEvento,
  type ModoDaDescricaoDoEvento,
  type ModoDoTituloDoEvento,
  type VariavelDoEvento,
} from "@/lib/agenda/modelo-do-evento";

/**
 * "TÍTULO E DESCRIÇÃO DO EVENTO" — a escolha de cada TIPO de compromisso (migrations 0660 e 0661).
 *
 * O título tem três modos: o padrão do sistema, o texto do dono (fixo, ou com as variáveis) e "a IA
 * escolhe". Texto fixo não é um modo à parte: é o texto do dono sem variáveis.
 *
 * Os campos têm `name` e vivem DENTRO do formulário do tipo: quem salva é o `onSubmit` de
 * `app/app/settings/tenant/agenda/_client.tsx`, que lê o `FormData`. A prévia chama a MESMA função
 * que o handler de marcar (`textosDoEvento`, como a IA ou uma integração marcando), com um cliente
 * FICTÍCIO marcado como exemplo: o dono vê aqui o que o Google vai receber, antes de um cliente real
 * marcar. A regra de quem manda em cada campo não é reescrita aqui.
 *
 * ⚠️ O cliente do exemplo é inventado de ponta a ponta, o telefone inclusive. Nunca ponha aqui o
 * número de uma pessoa real: este arquivo é código aberto e a prévia aparece em captura de tela.
 */
const EXEMPLO: ClienteDoEvento = {
  nome: "Lucas Almeida",
  primeiroNome: "Lucas",
  // O formato que o handler produz (`phoneForDisplay`) para um cliente real.
  telefone: "+5511900001234",
};

const ROTULO_DO_MODO: Record<ModoDaDescricaoDoEvento, string> = {
  padrao: "Padrão do sistema",
  modelo: "Meu modelo",
  ia: "A IA resume o pedido",
};

const ROTULO_DO_MODO_DO_TITULO: Record<ModoDoTituloDoEvento, string> = {
  padrao: "Padrão do sistema",
  modelo: "Meu texto (fixo ou com variáveis)",
  ia: "A IA escolhe",
};

const CLASSE_DO_CAMPO = "min-w-0 rounded-md border border-border bg-surface-elevated p-2 text-sm text-text";

export interface ModeloDoEventoProps {
  tipoId: string;
  nomeDoTipo: string;
  tituloModo: ModoDoTituloDoEvento;
  tituloModelo: string | null;
  descricaoModo: ModoDaDescricaoDoEvento;
  descricaoModelo: string | null;
}

export function ModeloDoEvento({
  tipoId,
  nomeDoTipo,
  tituloModo,
  tituloModelo,
  descricaoModo,
  descricaoModelo,
}: ModeloDoEventoProps) {
  const t = useT();
  const uid = React.useId();
  const [modoTitulo, setModoTitulo] = React.useState<ModoDoTituloDoEvento>(tituloModo);
  const [titulo, setTitulo] = React.useState(tituloModelo ?? "");
  const [modo, setModo] = React.useState<ModoDaDescricaoDoEvento>(descricaoModo);
  const [descricao, setDescricao] = React.useState(descricaoModelo ?? "");
  // De qual campo a última variável foi recusada por não caber (ver `insere`); some ao mexer em qualquer campo.
  const [semEspaco, setSemEspaco] = React.useState<"titulo" | "descricao" | null>(null);
  const campoAtivo = React.useRef<"titulo" | "descricao">("titulo");
  const refTitulo = React.useRef<HTMLInputElement>(null);
  const refDescricao = React.useRef<HTMLTextAreaElement>(null);
  // Onde o cursor deve ficar depois que um botão de variável escreveu no campo.
  const cursorDepois = React.useRef<{ campo: "titulo" | "descricao"; posicao: number } | null>(null);

  const idErroTitulo = `${uid}-erro-titulo`;
  const idAvisoTitulo = `${uid}-aviso-titulo`;
  const idVazioTitulo = `${uid}-vazio-titulo`;
  const idErroDescricao = `${uid}-erro-descricao`;
  const idAvisoDescricao = `${uid}-aviso-descricao`;
  const idDasVariaveis = `${uid}-variaveis`;

  const tituloEmModelo = modoTitulo === "modelo";
  const descricaoEmModelo = modo === "modelo";
  const checagemDoTitulo =
    !tituloEmModelo || titulo.trim() === "" ? null : validaModelo(titulo.trim(), { linhaUnica: true });
  // A frase da recusa sai traduzida: `validaModelo().mensagem` é sempre em português (é o que a rota devolve).
  const erroTitulo = checagemDoTitulo && !checagemDoTitulo.ok ? mensagemDaRecusa(checagemDoTitulo, t) : null;
  const checagemDaDescricao = descricaoEmModelo && descricao.trim() !== "" ? validaModelo(descricao.trim()) : null;
  const erroDescricao =
    checagemDaDescricao && !checagemDaDescricao.ok ? mensagemDaRecusa(checagemDaDescricao, t) : null;

  // Modelo com erro não chega a ser usado: o sistema cairia no padrão, e a prévia mostra exatamente isso.
  // Modelo vazio, ou que dá texto vazio, cai no padrão dentro de `textosDoEvento`.
  const textos = textosDoEvento({
    ehPessoa: false,
    tipo: {
      nome: nomeDoTipo,
      tituloModo: modoTitulo,
      tituloModelo: erroTitulo === null ? titulo : null,
      descricaoModo: modo,
      descricaoModelo: erroDescricao === null ? descricao : null,
    },
    cliente: EXEMPLO,
    marcadoPor: "ia",
  });
  // No modo IA o título é da IA, escrito na hora de marcar: não há o que renderizar, só explicar.
  const previaTitulo =
    modoTitulo === "ia"
      ? t("A IA escreve o título ao marcar: o serviço e quem vai ser atendido. Se ela não escrever, vale o padrão do sistema.")
      : textos.titulo;
  // No modo IA o texto é da IA, escrito na hora de marcar: não há o que renderizar, só explicar.
  const previaDescricao =
    modo === "ia"
      ? t("A IA escreve aqui um resumo do que o cliente pediu. Se ela não escrever, vale o padrão do sistema.")
      : (textos.descricao ?? "");
  // `modelo` sem texto não salva (a rota recusa): a tela diz isso antes do clique em Salvar.
  const modeloDoTituloVazio = tituloEmModelo && titulo.trim() === "";
  const modeloDaDescricaoVazio = descricaoEmModelo && descricao.trim() === "";

  function insere(variavel: VariavelDoEvento) {
    // Os botões só existem quando há um texto do dono para escrever. Com os dois campos abertos vale
    // aquele onde o cursor estava; com um só, esse.
    const noTitulo = tituloEmModelo && (!descricaoEmModelo || campoAtivo.current === "titulo");
    const campo = noTitulo ? refTitulo.current : refDescricao.current;
    const marca = `{{${variavel}}}`;
    const atual = noTitulo ? titulo : descricao;
    const limite = noTitulo ? LIMITE_DO_MODELO_DO_TITULO : LIMITE_DO_MODELO_DA_DESCRICAO;
    const ini = campo?.selectionStart ?? atual.length;
    const fim = campo?.selectionEnd ?? atual.length;
    const novo = atual.slice(0, ini) + marca + atual.slice(fim);
    // Cortar a variável ao meio deixaria `{{prim` no modelo e um erro de chaves soltas na tela:
    // não entra, e a tela diz por quê em vez de ignorar o clique.
    if (novo.length > limite) {
      setSemEspaco(noTitulo ? "titulo" : "descricao");
      return;
    }
    setSemEspaco(null);
    cursorDepois.current = { campo: noTitulo ? "titulo" : "descricao", posicao: ini + marca.length };
    if (noTitulo) setTitulo(novo);
    else setDescricao(novo);
  }

  // Clicar no botão tira o foco do campo; devolvê-lo, com o cursor depois da variável, deixa a
  // pessoa continuar escrevendo sem ter de clicar de volta.
  React.useEffect(() => {
    const pedido = cursorDepois.current;
    if (!pedido) return;
    cursorDepois.current = null;
    const campo = pedido.campo === "titulo" ? refTitulo.current : refDescricao.current;
    if (!campo) return;
    campo.focus();
    campo.setSelectionRange(pedido.posicao, pedido.posicao);
  }, [titulo, descricao]);

  return (
    <fieldset
      className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3"
      data-testid={`modelo-do-evento-${tipoId}`}
    >
      <legend className="px-1 text-xs font-medium text-text-muted">{t("Título e descrição do evento")}</legend>

      <div className="flex min-w-0 flex-col gap-1">
        <label className="flex flex-col gap-1 text-xs text-text-muted">
          {t("Título do evento")}
          <select
            name="event_title_mode"
            value={modoTitulo}
            onChange={(e) => {
              setModoTitulo(e.target.value as ModoDoTituloDoEvento);
              setSemEspaco(null);
            }}
            data-testid={`modelo-modo-titulo-${tipoId}`}
            className={CLASSE_DO_CAMPO}
          >
            {MODOS_DO_TITULO_DO_EVENTO.map((m) => (
              <option key={m} value={m}>
                {t(ROTULO_DO_MODO_DO_TITULO[m])}
              </option>
            ))}
          </select>
        </label>
        {modoTitulo === "padrao" ? (
          <p className="text-[11px] text-text-muted">{t("O título de sempre: Serviço - Cliente.")}</p>
        ) : null}
        {modoTitulo === "ia" ? (
          <p className="text-[11px] text-text-muted">{t("O que a IA escrever vai para o Google Agenda.")}</p>
        ) : null}
      </div>

      {tituloEmModelo ? (
        <div className="flex min-w-0 flex-col gap-1">
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            {t("Texto do título")}
            <input
              ref={refTitulo}
              name="event_title_template"
              value={titulo}
              maxLength={LIMITE_DO_MODELO_DO_TITULO}
              onChange={(e) => {
                setTitulo(e.target.value);
                setSemEspaco(null);
              }}
              onFocus={() => (campoAtivo.current = "titulo")}
              placeholder="{{tipo}} - {{primeiro_nome}}"
              aria-invalid={erroTitulo !== null ? true : undefined}
              aria-describedby={
                erroTitulo !== null
                  ? `${idErroTitulo} ${idAvisoTitulo}`
                  : modeloDoTituloVazio
                    ? `${idVazioTitulo} ${idAvisoTitulo}`
                    : idAvisoTitulo
              }
              data-testid={`modelo-titulo-${tipoId}`}
              className={CLASSE_DO_CAMPO}
            />
          </label>
          {erroTitulo !== null ? (
            <p id={idErroTitulo} role="alert" className="text-xs text-destructive">
              {erroTitulo}
            </p>
          ) : null}
          {modeloDoTituloVazio ? (
            <p id={idVazioTitulo} className="text-[11px] text-text-muted">
              {t("Escreva o texto do título ou escolha outro modo.")}
            </p>
          ) : null}
          <p className="text-[11px] text-text-muted">
            {t("Sem variáveis, o título é o mesmo em todos os compromissos.")}
          </p>
          <p id={idAvisoTitulo} className="text-[11px] text-text-muted">
            {t("O telefone só aparece se você colocar {{telefone}} no modelo. O título vai para o Google Agenda.")}
          </p>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-col gap-1">
        <label className="flex flex-col gap-1 text-xs text-text-muted">
          {t("Descrição do evento")}
          <select
            name="event_description_mode"
            value={modo}
            onChange={(e) => {
              setModo(e.target.value as ModoDaDescricaoDoEvento);
              setSemEspaco(null);
            }}
            data-testid={`modelo-modo-${tipoId}`}
            className={CLASSE_DO_CAMPO}
          >
            {MODOS_DA_DESCRICAO_DO_EVENTO.map((m) => (
              <option key={m} value={m}>
                {t(ROTULO_DO_MODO[m])}
              </option>
            ))}
          </select>
        </label>
        {modo === "ia" ? (
          <p className="text-[11px] text-text-muted">{t("O que a IA escrever vai para o Google Agenda.")}</p>
        ) : null}
      </div>

      {modo === "modelo" ? (
        <div className="flex min-w-0 flex-col gap-1">
          <label className="flex flex-col gap-1 text-xs text-text-muted">
            {t("Modelo da descrição")}
            <textarea
              ref={refDescricao}
              name="event_description_template"
              value={descricao}
              maxLength={LIMITE_DO_MODELO_DA_DESCRICAO}
              rows={4}
              onChange={(e) => {
                setDescricao(e.target.value);
                setSemEspaco(null);
              }}
              onFocus={() => (campoAtivo.current = "descricao")}
              aria-invalid={erroDescricao !== null ? true : undefined}
              aria-describedby={
                erroDescricao !== null ? idErroDescricao : modeloDaDescricaoVazio ? idAvisoDescricao : undefined
              }
              data-testid={`modelo-descricao-${tipoId}`}
              className={CLASSE_DO_CAMPO}
            />
          </label>
          {erroDescricao !== null ? (
            <p id={idErroDescricao} role="alert" className="text-xs text-destructive">
              {erroDescricao}
            </p>
          ) : null}
          {modeloDaDescricaoVazio ? (
            <p id={idAvisoDescricao} className="text-[11px] text-text-muted">
              {t("Escreva o modelo da descrição ou escolha outro modo.")}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Os botões ficam depois dos DOIS campos de texto: escrevem no que estiver aberto (ver `insere`). */}
      {tituloEmModelo || descricaoEmModelo ? (
        <div role="group" aria-labelledby={idDasVariaveis} className="flex flex-wrap items-center gap-1.5 text-[11px] text-text-muted">
          <span id={idDasVariaveis}>{t("Inserir:")}</span>
          {VARIAVEIS_DO_EVENTO.map((v) => (
            <Button
              key={v}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => insere(v)}
              data-testid={`modelo-variavel-${v}-${tipoId}`}
              className="font-mono"
            >
              {`{{${v}}}`}
            </Button>
          ))}
          {semEspaco !== null ? (
            <p role="status" className="basis-full text-[11px] text-text-muted" data-testid={`modelo-sem-espaco-${tipoId}`}>
              {semEspaco === "titulo"
                ? t("Essa variável não cabe: o título do evento aceita até 200 caracteres.")
                : t("Essa variável não cabe: o modelo da descrição aceita até 2000 caracteres.")}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="min-w-0 rounded-md border border-dashed border-border p-2 text-xs">
        <p className="text-[11px] text-text-muted">{t("Exemplo, com um cliente fictício:")}</p>
        <p className="mt-1 break-words font-medium text-text" data-testid={`modelo-previa-titulo-${tipoId}`}>
          {previaTitulo}
        </p>
        <p className="mt-1 whitespace-pre-line break-words text-text" data-testid={`modelo-previa-descricao-${tipoId}`}>
          {previaDescricao}
        </p>
      </div>
    </fieldset>
  );
}
