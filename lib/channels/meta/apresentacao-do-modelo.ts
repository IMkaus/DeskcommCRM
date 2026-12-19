/**
 * COMO UM MODELO APARECE PARA QUEM NÃO CONHECE A META: nome legível, estado com
 * o próximo passo, e o que o CRM consegue editar.
 *
 * Os textos são chaves do dicionário (`lib/i18n/modelos-oficiais.ts`): quem
 * renderiza passa por `t()`. Puro e sem I/O, para a tela importar.
 */
import { LIMITE_BOTOES, lerConteudo } from "@/lib/channels/template-conteudo";

import { paraMarcado, paraPosicional, type CamposDoModelo } from "./campos-do-modelo";
import { MODELOS_PRONTOS } from "./modelos-prontos";

/** O formato que a Meta aceita: minúsculas sem acento, números e `_`. */
export function slugDoNome(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 512);
}

/** `confirmar_horario` → "Confirmar horário" (modelo pronto) ou "Promo de natal". */
export function nomeLegivel(slug: string): string {
  const pronto = MODELOS_PRONTOS.find((m) => slugDoNome(m.titulo) === slug);
  if (pronto) return pronto.titulo;
  const texto = slug.replace(/_+/g, " ").trim();
  return texto ? texto[0]!.toUpperCase() + texto.slice(1) : slug;
}

/** O nome que a tela mostra: o digitado aqui ou, sem ele, o da Meta em formato legível. */
export function nomeDaTela(m: { name: string; nome?: string | null }): string {
  return m.nome || nomeLegivel(m.name);
}

export type EstadoDoModelo =
  | "APPROVED"
  | "PENDING"
  | "REJECTED"
  | "PAUSED"
  | "DISABLED"
  | "IN_APPEAL"
  | "PENDING_DELETION"
  | "ARCHIVED"
  | "OUTRO";

export const NOME_DO_ESTADO: Record<EstadoDoModelo, string> = {
  APPROVED: "Aprovado",
  PENDING: "Em análise",
  REJECTED: "Recusado",
  PAUSED: "Pausado pela Meta",
  DISABLED: "Desativado",
  IN_APPEAL: "Em recurso",
  PENDING_DELETION: "Sendo apagado",
  ARCHIVED: "Arquivado pela Meta",
  OUTRO: "Situação desconhecida",
};

export const PROXIMO_PASSO: Record<EstadoDoModelo, string> = {
  APPROVED: "Pronto para enviar.",
  PENDING: "A Meta está analisando. Avisamos na Central quando ela responder.",
  REJECTED: "Não pode ser enviado. Corrija o texto e envie de novo para análise.",
  PAUSED: "Não pode ser enviado agora. A Meta pausa quando muita gente bloqueia ou ignora a mensagem.",
  DISABLED: "Não pode mais ser enviado. Crie outro modelo com um texto diferente.",
  IN_APPEAL: "Não pode ser enviado até a Meta terminar de rever a decisão.",
  PENDING_DELETION: "A Meta está apagando este modelo.",
  ARCHIVED: "Não pode ser enviado. Recupere o modelo no Gerenciador do WhatsApp.",
  OUTRO: "Toque em Conferir agora para atualizar.",
};

export function estadoDoModelo(status: string): EstadoDoModelo {
  const s = status.toUpperCase();
  return s !== "OUTRO" && Object.hasOwn(NOME_DO_ESTADO, s) ? (s as EstadoDoModelo) : "OUTRO";
}

/**
 * Motivo da recusa em português, a partir do que a Meta manda.
 *
 * O vocabulário dela é aberto e muda sem aviso; o que não está aqui vira texto
 * genérico, e é o comportamento certo: inventar tradução para um código
 * desconhecido seria adivinhar o problema do cliente.
 */
export const MOTIVOS_DA_RECUSA = {
  ABUSIVE_CONTENT: "O texto foi considerado abusivo pela Meta.",
  INVALID_FORMAT:
    "O formato não segue o que a Meta aceita — confira variáveis, exemplos, cabeçalho e botões.",
  INVALID_MEDIA: "A imagem ou o arquivo do cabeçalho não foi aceito.",
  INVALID_PARAMETER: "Um dos campos do modelo está inválido.",
  INVALID_PARAMETERS: "Um dos campos do modelo está inválido.",
  PROMOTIONAL:
    "O texto parece promoção, e a categoria escolhida não permite conteúdo promocional.",
  TAG_MISMATCH: "A categoria escolhida não combina com o conteúdo do texto.",
  INCORRECT_CATEGORY: "A categoria do modelo não corresponde ao conteúdo do texto.",
  SCAM: "O texto foi classificado como golpe pela Meta.",
} as const;

/** `null`: a Meta não mandou motivo (`NONE`) ou mandou um que não traduzimos. "CODIGO: texto" vale o código. */
export function codigoDaRecusa(reason: string | null): keyof typeof MOTIVOS_DA_RECUSA | null {
  const codigo = (reason ?? "").split(":")[0]!.trim().toUpperCase();
  return Object.hasOwn(MOTIVOS_DA_RECUSA, codigo) ? (codigo as keyof typeof MOTIVOS_DA_RECUSA) : null;
}

export type CategoriaConhecida = "UTILITY" | "MARKETING" | "AUTHENTICATION";

export const NOME_DA_CATEGORIA: Record<CategoriaConhecida, string> = {
  UTILITY: "Utilidade",
  MARKETING: "Marketing",
  AUTHENTICATION: "Autenticação",
};

export const EXPLICACAO_DA_CATEGORIA: Record<CategoriaConhecida, string> = {
  UTILITY: "Fala de algo que o cliente já combinou com você: horário, pedido, atendimento.",
  MARKETING: "Chama o cliente para comprar, voltar ou conhecer uma novidade.",
  AUTHENTICATION: "Código de verificação.",
};

export function categoriaConhecida(categoria: string | null): CategoriaConhecida | null {
  return categoria && Object.hasOwn(NOME_DA_CATEGORIA, categoria) ? (categoria as CategoriaConhecida) : null;
}

/** A Meta só aceita edição nestes três. Em análise, ela recusa. */
export function podeEditar(status: string): boolean {
  return ["APPROVED", "REJECTED", "PAUSED"].includes(status.toUpperCase());
}

type Parte = Record<string, unknown>;
const texto = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * O CRM sabe montar este modelo de volta sem perder nada? Carrossel, código de
 * verificação, cupom, mais de três botões ou link com parte variável sairiam
 * mutilados da nossa edição, e a Meta aprovaria o modelo mutilado.
 */
export function cabeNoCrm(components: unknown): boolean {
  const partes = (Array.isArray(components) ? components : []) as Parte[];
  if (!lerConteudo(components).body) return false;
  return partes.every((p) => {
    const tipo = texto(p.type).toUpperCase();
    // Variável com nome (`{{nome}}`) não tem lugar no nosso formulário, que numera.
    if (/\{\{\s*[^\s\d}][^}]*\}\}/.test(texto(p.text))) return false;
    if (tipo === "BODY" || tipo === "FOOTER") return true;
    if (tipo === "HEADER") {
      const formato = (texto(p.format) || "TEXT").toUpperCase();
      return ["TEXT", "IMAGE", "VIDEO", "DOCUMENT"].includes(formato);
    }
    if (tipo !== "BUTTONS") return false;
    const botoes = (Array.isArray(p.buttons) ? p.buttons : []) as Parte[];
    return (
      botoes.length <= LIMITE_BOTOES &&
      botoes.every((b) => {
        const t = texto(b.type).toUpperCase();
        return t === "QUICK_REPLY" || t === "PHONE_NUMBER" || (t === "URL" && !texto(b.url).includes("{{"));
      })
    );
  });
}

/**
 * O passo a passo é menor que o formulário: sem título de texto, sem rodapé, só
 * respostas rápidas, e toda variável com um campo nosso. O que não cabe abre na
 * página única, nunca perde uma parte em silêncio.
 */
export function cabeNoPassoAPasso(components: unknown, campos: CamposDoModelo | null): boolean {
  if (!cabeNoCrm(components)) return false;
  const c = lerConteudo(components);
  const marcado = c.body ? paraMarcado(c.body, campos ?? {}) : null;
  return (
    marcado !== null &&
    paraPosicional(marcado).ok &&
    !c.footer &&
    (!c.header || c.header.formato !== "TEXT") &&
    c.botoes.every((b) => b.tipo === "QUICK_REPLY")
  );
}
