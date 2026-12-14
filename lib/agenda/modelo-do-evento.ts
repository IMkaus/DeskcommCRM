import { phoneForDisplay } from "@/lib/channels/phone-variants";
import type { ContatoNomeavel } from "@/lib/contacts/rotulo-do-contato";

import {
  LIMITE_DO_TITULO,
  cortar,
  descricaoDoCompromisso,
  nomeDoClienteParaOTitulo,
  tituloDoCompromisso,
  type QuemMarcou,
} from "./titulo-do-compromisso";

/**
 * O MODELO DO EVENTO — o que cada TIPO de compromisso escolhe para o título e a descrição.
 *
 * Duas coisas moram aqui e em nenhum outro lugar: (1) a regra de PREENCHER um modelo com as
 * variáveis do cliente (`renderizaModelo`) e (2) a regra de QUEM MANDA em cada campo na hora de
 * marcar (`textosDoEvento`). O handler só chama; a tela usa as mesmas funções na prévia. Duas
 * cópias da regra divergiriam, e o dono veria na prévia um texto e no Google outro.
 *
 * ⚠️ O título viaja para o Google e o lembrete o lê: por isso `{{telefone}}` só aparece se o dono o
 * escrever, o contato anonimizado (LGPD) não tem nome nem telefone, e o resultado nunca é vazio.
 *
 * As constantes abaixo têm de falar o MESMO vocabulário do banco (migrations 0660 e 0661):
 * `tests/invariants/vocabulario-banco-x-typescript.test.ts` lê `MODOS_DA_DESCRICAO_DO_EVENTO` e
 * `MODOS_DO_TITULO_DO_EVENTO` daqui e compara com o CHECK de `event_description_mode` e de
 * `event_title_mode`.
 */
export const MODOS_DA_DESCRICAO_DO_EVENTO = ["padrao", "modelo", "ia"] as const;
export type ModoDaDescricaoDoEvento = (typeof MODOS_DA_DESCRICAO_DO_EVENTO)[number];

/**
 * Como o TÍTULO nasce (migration 0661): `padrao` = `Serviço - Cliente`; `modelo` = o texto do dono, fixo
 * ou com variáveis; `ia` = a IA escreve o título ao marcar. Texto fixo não é um modo à parte: é um
 * modelo sem variáveis.
 */
export const MODOS_DO_TITULO_DO_EVENTO = ["padrao", "modelo", "ia"] as const;
export type ModoDoTituloDoEvento = (typeof MODOS_DO_TITULO_DO_EVENTO)[number];

/** Valor fora do vocabulário (impossível pelo CHECK da 0661) cai em `padrao` e nunca lança. */
export function lerModoDoTitulo(v: unknown): ModoDoTituloDoEvento {
  return (MODOS_DO_TITULO_DO_EVENTO as readonly unknown[]).includes(v) ? (v as ModoDoTituloDoEvento) : "padrao";
}

/**
 * O título gravado nos compromissos deste tipo é DO DONO (o modelo dele, ou o que a IA escreveu), e não o
 * `Serviço - Cliente` do sistema? Quem lê o título depois — o lembrete — só sabe tirar o sufixo
 * ` - Cliente` do título do sistema; no do dono não há sufixo conhecido.
 */
export function tituloEhDoDono(modo: unknown, modelo: string | null | undefined): boolean {
  const m = lerModoDoTitulo(modo);
  return m === "ia" || (m === "modelo" && !!modelo?.trim());
}

/** Os mesmos limites do CHECK do banco (migration 0660). */
export const LIMITE_DO_MODELO_DO_TITULO = 200;
export const LIMITE_DO_MODELO_DA_DESCRICAO = 2000;

export const VARIAVEIS_DO_EVENTO = ["tipo", "nome", "primeiro_nome", "telefone"] as const;
export type VariavelDoEvento = (typeof VARIAVEIS_DO_EVENTO)[number];
export type ValoresDoModelo = Record<VariavelDoEvento, string | null>;

/**
 * Marcadores internos, todos da área de uso privado do Unicode (nunca aparecem em texto de gente):
 *  - `VAZIO` ocupa o lugar de uma variável SEM valor e some na limpeza;
 *  - `ABRE_VALOR` + índice + `FECHA_VALOR` ocupa o lugar de uma variável COM valor enquanto a limpeza
 *    roda, e é trocado pelo valor real DEPOIS dela. Assim a limpeza só enxerga o texto do dono: o valor
 *    nunca vira "palavra de rótulo", nunca tem as pontas aparadas, e o tamanho dele sai das regex.
 * Escritos como escape de propósito: caractere privado cru é invisível e se perde numa edição.
 */
const VAZIO = "\uE000";
const ABRE_VALOR = "\uE001";
const FECHA_VALOR = "\uE002";
const TEM_MARCADOR = /[\uE000-\uE002]/;
const MARCADORES = /[\uE000-\uE002]/g;
const VALOR_GUARDADO = /\uE001(\d+)\uE002/g;
/**
 * Separadores que PRENDEM uma variável ao texto vizinho: espaço, hífens (inclusive o U+2011 que não
 * quebra e o sinal de menos U+2212), travessões, ponto médio, ponto grosso, barra, vírgula, `+`, `&`,
 * seta...
 */
const SEPARADORES = String.raw`\s\-–—·•|,;:/+&→\u2212\u2011`;
/** Uma palavra do rótulo: sem separador e, sobretudo, sem os colchetes do marcador de valor (valor nunca é rótulo). */
const PALAVRA_DE_ROTULO = String.raw`[^${SEPARADORES}\uE001\uE002]+`;
/** Separadores soltos no FIM do texto: o que o corte no teto pode deixar pendurado ("…x -"). */
const SEPARADORES_NO_FIM = new RegExp(String.raw`[${SEPARADORES}]+$`);
const TOKEN = /\{\{\s*([a-z_]+)\s*\}\}/gi;

/** `Object.prototype` tem nomes ("constructor", "__proto__") que casam com `[a-z_]+`: só vale o que a lista diz. */
function ehVariavelDoEvento(nome: string): nome is VariavelDoEvento {
  return (VARIAVEIS_DO_EVENTO as readonly string[]).includes(nome);
}

/** Por que um modelo foi recusado — o código e o que a frase precisa citar; o TEXTO sai de `mensagemDaRecusa`. */
export type RecusaDoModelo =
  | { ok: false; codigo: "caractere_interno"; mensagem: string }
  | { ok: false; codigo: "uma_linha"; mensagem: string }
  | { ok: false; codigo: "variavel_desconhecida"; desconhecidas: string[]; mensagem: string }
  | { ok: false; codigo: "chaves_soltas"; mensagem: string };

type CausaDaRecusa =
  | { codigo: "caractere_interno" }
  | { codigo: "uma_linha" }
  | { codigo: "variavel_desconhecida"; desconhecidas: string[] }
  | { codigo: "chaves_soltas" };

/**
 * A frase de cada recusa, num lugar só. `traduz` é um dicionário LITERAL (`useT`): ele não interpola, então
 * as frases com lista de variáveis saem de pedaços fixos que o dicionário conhece — em português (o padrão)
 * o resultado é exatamente o texto que `validaModelo` sempre devolveu em `mensagem`.
 */
export function mensagemDaRecusa(causa: CausaDaRecusa, traduz: (pt: string) => string = (pt) => pt): string {
  const lista = VARIAVEIS_DO_EVENTO.map((v) => `{{${v}}}`).join(", ");
  switch (causa.codigo) {
    case "caractere_interno":
      return traduz("O modelo tem um caractere que não pode ser usado.");
    case "uma_linha":
      return traduz("O título do evento cabe em uma linha só.");
    case "variavel_desconhecida":
      return `${traduz("Variável desconhecida no modelo:")} ${causa.desconhecidas.join(", ")}. ${traduz("As disponíveis são")} ${lista}.`;
    case "chaves_soltas":
      return `${traduz("O modelo tem chaves soltas. Use as variáveis")} ${lista}${traduz(", cada uma entre {{ e }}.")}`;
  }
}

function recusa(causa: CausaDaRecusa): RecusaDoModelo {
  return { ok: false, ...causa, mensagem: mensagemDaRecusa(causa) } as RecusaDoModelo;
}

/**
 * Recusa um modelo ANTES de ele chegar ao banco. Variável desconhecida é nomeada; chaves soltas e
 * os marcadores internos também são recusados; título não pode ter quebra de linha.
 */
export function validaModelo(
  texto: string,
  opcoes: { linhaUnica?: boolean } = {},
): { ok: true } | RecusaDoModelo {
  if (TEM_MARCADOR.test(texto)) return recusa({ codigo: "caractere_interno" });
  if (opcoes.linhaUnica && /[\r\n]/.test(texto)) return recusa({ codigo: "uma_linha" });
  const desconhecidas = new Set<string>();
  for (const m of texto.matchAll(TOKEN)) {
    const nome = (m[1] ?? "").toLowerCase();
    if (!ehVariavelDoEvento(nome)) desconhecidas.add(`{{${nome}}}`);
  }
  if (desconhecidas.size > 0) return recusa({ codigo: "variavel_desconhecida", desconhecidas: [...desconhecidas] });
  const semVariaveis = texto.replace(TOKEN, "");
  if (/\{\{|\}\}/.test(semVariaveis)) return recusa({ codigo: "chaves_soltas" });
  return { ok: true };
}

/**
 * Limpa UMA linha em que alguma variável ficou sem valor (marcada com `VAZIO`). As variáveis COM valor
 * chegam aqui como `ABRE_VALOR…FECHA_VALOR`, e nenhuma regra as trata como parte de um rótulo.
 */
function limpaLinha(linha: string): string {
  let t = linha;
  // 1. o rótulo ("Cliente:", até 3 palavras do DONO terminadas em dois-pontos) vai junto com a variável vazia
  t = t.replace(
    new RegExp(String.raw`(?:${PALAVRA_DE_ROTULO}\s+){0,2}${PALAVRA_DE_ROTULO}:\s*${VAZIO}`, "g"),
    VAZIO,
  );
  // 2. parênteses/colchetes que ficam vazios caem com a variável
  t = t.replace(new RegExp(String.raw`[(\[]\s*${VAZIO}\s*[)\]]`, "g"), VAZIO);
  // 3. a variável vazia leva embora o separador que a prendia à esquerda...
  t = t.replace(new RegExp(String.raw`[${SEPARADORES}]+${VAZIO}`, "g"), VAZIO);
  // ...ou, no começo da linha, o da direita
  t = t.replace(new RegExp(String.raw`^${VAZIO}[${SEPARADORES}]*`), "");
  t = t.split(VAZIO).join("");
  t = t.replace(/[ \t]{2,}/g, " ");
  return t.replace(new RegExp(String.raw`^[${SEPARADORES}]+|[${SEPARADORES}]+$`, "g"), "");
}

/**
 * Preenche o modelo. Variável SEM valor some junto com o separador que a prendia; a linha que só
 * tinha variáveis vazias some inteira (a linha em branco que o dono escreveu fica). `linhaUnica`
 * junta o resultado numa linha (título), inclusive as quebras de linha que vierem DENTRO de um valor.
 * Resultado vazio = o chamador cai no padrão.
 *
 * Nome de variável que não está em `VARIAVEIS_DO_EVENTO` renderiza vazio (a prévia pode chamar sem
 * validar); nunca lança.
 */
export function renderizaModelo(
  modelo: string,
  valores: ValoresDoModelo,
  opcoes: { linhaUnica?: boolean; max?: number } = {},
): string {
  const guardados: string[] = [];
  const valorDe = (nome: string): string => {
    const chave = nome.toLowerCase();
    if (!ehVariavelDoEvento(chave)) return "";
    const semMarcador = (valores[chave] ?? "").replace(MARCADORES, "");
    return (opcoes.linhaUnica ? semMarcador.replace(/\s+/g, " ") : semMarcador).trim();
  };

  const linhas = modelo
    .replace(MARCADORES, "")
    .split(/\r?\n/)
    .map((linha) => {
      let vazio = false;
      const texto = linha.replace(TOKEN, (_, nome: string) => {
        const v = valorDe(nome);
        if (v === "") {
          vazio = true;
          return VAZIO;
        }
        guardados.push(v);
        return `${ABRE_VALOR}${guardados.length - 1}${FECHA_VALOR}`;
      });
      const limpa = vazio ? limpaLinha(texto) : texto;
      return { texto: limpa.replace(VALOR_GUARDADO, (_, i: string) => guardados[Number(i)] ?? ""), vazio };
    });
  const mantidas = linhas.filter((l) => !(l.vazio && l.texto === "")).map((l) => l.texto);
  const junto = opcoes.linhaUnica ? mantidas.join(" ").replace(/\s+/g, " ") : mantidas.join("\n");
  const saida = junto.trim();
  if (!opcoes.max) return saida;
  const cortado = cortar(saida, opcoes.max);
  // Cabendo no teto, o texto sai como o dono o escreveu (a pontuação final dele é dele). Só o CORTE pode
  // deixar um separador pendurado: o pedaço que ele prendia caiu fora, então o separador não prende mais nada.
  if (cortado.length >= saida.length) return saida;
  return cortado.trimEnd().replace(SEPARADORES_NO_FIM, "").trimEnd();
}

type ContatoDoEvento = (ContatoNomeavel & { phone_number?: string | null; is_anonymized?: boolean | null }) | null | undefined;

/** O cliente como o modelo o enxerga: o que `dadosDoClienteParaOEvento` devolve e `textosDoEvento` recebe. */
export type ClienteDoEvento = { nome: string | null; primeiroNome: string | null; telefone: string | null };

/** O cliente como o modelo o enxerga. Anonimizado (LGPD) não tem nada; telefone só formatado. */
export function dadosDoClienteParaOEvento(contato: ContatoDoEvento): ClienteDoEvento {
  if (!contato || contato.is_anonymized) return { nome: null, primeiroNome: null, telefone: null };
  const nome = nomeDoClienteParaOTitulo(contato);
  const bruto = (contato.phone_number ?? "").trim();
  return {
    nome,
    primeiroNome: nome ? (nome.split(/\s+/)[0] ?? null) : null,
    telefone: bruto === "" ? null : phoneForDisplay(bruto),
  };
}

export type EntradaDosTextos = {
  /** O ator é uma PESSOA (ator `user`). IA, token e automação são `false`. */
  ehPessoa: boolean;
  /**
   * `input.title` do pedido, se veio. Pessoa que digitou vence em qualquer modo; de IA ou integração só
   * vale quando o tipo está no modo `ia`.
   */
  tituloDoPedido?: string;
  /** `input.description` do pedido; `undefined` = não veio. */
  descricaoDoPedido?: string;
  tipo: {
    nome: string;
    tituloModo: ModoDoTituloDoEvento;
    /** O texto do modelo, usado quando `tituloModo === "modelo"`. */
    tituloModelo: string | null;
    descricaoModo: ModoDaDescricaoDoEvento;
    descricaoModelo: string | null;
  };
  cliente: ClienteDoEvento;
  marcadoPor: QuemMarcou;
};

export type AvisoDosTextos = "modelo_de_titulo_vazio" | "modelo_de_descricao_vazio" | "titulo_da_ia_ausente";

/**
 * Caracteres que não se enxergam e que um título não precisa: controles (inclui NUL, que o Postgres recusa),
 * hífen opcional, espaços de largura zero, marcas e isolamentos de direção (um `U+202E` inverte o texto que
 * vem depois dele no Google) e o BOM. Lista explícita, e não `\p{Cf}`: o `U+200D` (junta emoji em família) e o
 * `U+200C` (letras de alguns idiomas) também são "formato", e arrancá-los quebraria texto legítimo.
 */
const INVISIVEIS_DO_TITULO = /[\u0000-\u001F\u007F-\u009F­​‎‏‪-‮⁠-⁤⁦-⁩﻿]/g;

/** O título numa linha só: quebras viram espaço, invisíveis saem, as pontas são aparadas. */
function umaLinhaLimpa(texto: string): string {
  return texto.replace(/\s+/g, " ").replace(INVISIVEIS_DO_TITULO, "").trim();
}

/**
 * Quem manda no título e na descrição na hora de marcar.
 *
 * TÍTULO: (1) o que uma PESSOA digitou (aparado e cortado no teto; só espaços não conta) → (2) o que o
 * MODO do tipo manda: `modelo` = o texto do dono renderizado; `ia` = o título que a IA escreveu (numa
 * linha só, cortado no teto) → (3) o padrão do sistema, que também é a rede de segurança dos dois.
 * Fora do modo `ia`, título de IA ou de integração por token é ignorado, como sempre foi.
 *
 * DESCRIÇÃO, por modo do tipo — a PESSOA que digitou sempre vence (aparada e cortada no teto):
 *  - `padrao`: o bloco do sistema (a IA NÃO escreve; "padrão" tem de ser previsível);
 *  - `modelo`: o modelo renderizado (a IA também não escreve);
 *  - `ia`: o resumo que a IA mandou; sem resumo, o bloco do sistema (rede de segurança).
 * Pessoa sem texto em `padrao` continua com descrição nula, como sempre foi — e em `ia` também: o bloco
 * do sistema é a rede de segurança da IA ausente, nunca da pessoa.
 */
export function textosDoEvento(e: EntradaDosTextos): {
  titulo: string;
  descricao: string | null;
  avisos: AvisoDosTextos[];
} {
  const avisos: AvisoDosTextos[] = [];
  const valores: ValoresDoModelo = {
    tipo: e.tipo.nome,
    nome: e.cliente.nome,
    primeiro_nome: e.cliente.primeiroNome,
    telefone: e.cliente.telefone,
  };

  // ── título
  const digitado = e.ehPessoa ? umaLinhaLimpa(e.tituloDoPedido ?? "") : "";
  let titulo: string | null = digitado !== "" ? cortar(digitado, LIMITE_DO_TITULO).trimEnd() : null;
  if (titulo === null && e.tipo.tituloModo === "modelo") {
    const modelo = e.tipo.tituloModelo?.trim();
    const r = modelo ? umaLinhaLimpa(renderizaModelo(modelo, valores, { linhaUnica: true, max: LIMITE_DO_TITULO })) : "";
    if (r !== "") titulo = r;
    else avisos.push("modelo_de_titulo_vazio");
  } else if (titulo === null && e.tipo.tituloModo === "ia" && !e.ehPessoa) {
    // O título da IA vai para o Google e para o lembrete: numa linha só e sem caractere invisível — um
    // título que só tem espaço de largura zero não é vazio para o `trim`, mas é vazio para quem o lê.
    const daIa = umaLinhaLimpa(e.tituloDoPedido ?? "");
    if (daIa !== "") titulo = cortar(daIa, LIMITE_DO_TITULO).trimEnd();
    else avisos.push("titulo_da_ia_ausente");
  }
  titulo ??= tituloDoCompromisso({ servico: e.tipo.nome, cliente: e.cliente.nome });

  // ── descrição
  const padrao = (): string | null =>
    e.ehPessoa
      ? null
      : descricaoDoCompromisso({ servico: e.tipo.nome, cliente: e.cliente.nome, marcadoPor: e.marcadoPor });

  let descricao: string | null;
  if (e.ehPessoa && e.descricaoDoPedido !== undefined) {
    const digitada = e.descricaoDoPedido.trim();
    descricao = digitada ? cortar(digitada, LIMITE_DO_MODELO_DA_DESCRICAO).trimEnd() : null;
  } else if (e.tipo.descricaoModo === "modelo") {
    const modelo = e.tipo.descricaoModelo?.trim();
    const r = modelo ? renderizaModelo(modelo, valores, { max: LIMITE_DO_MODELO_DA_DESCRICAO }) : "";
    if (r !== "") descricao = r;
    else {
      avisos.push("modelo_de_descricao_vazio");
      descricao = padrao();
    }
  } else if (e.tipo.descricaoModo === "ia") {
    const resumo = e.descricaoDoPedido?.trim();
    descricao = resumo ? cortar(resumo, LIMITE_DO_MODELO_DA_DESCRICAO).trimEnd() : padrao();
  } else {
    descricao = padrao();
  }

  return { titulo, descricao, avisos };
}
