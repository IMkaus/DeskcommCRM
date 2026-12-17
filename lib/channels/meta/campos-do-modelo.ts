/**
 * OS CAMPOS DO PASSO A PASSO: o leigo escreve `[Nome do cliente]`, a Meta recebe
 * `{{1}}`.
 *
 * Uma tabela só, usada em quatro lugares: os botões de campo da tela, o exemplo
 * que a revisão da Meta exige, o preenchimento na conversa e a origem na
 * campanha. O que fica gravado é `meta_templates.field_map`
 * (`{ corpo, campos }`, migration 9800): o mapa vale só enquanto o corpo for
 * aquele. Alguém pode reescrever o modelo no painel da Meta, e aí o `{{1}}` já
 * é outra coisa — preencher com o nome do cliente seria mandar o dado errado.
 *
 * Os rótulos são dado do texto, não tradução de tela: ficam em português em
 * qualquer idioma, porque é por eles que o texto volta a virar `{{n}}`.
 *
 * Puro e sem I/O.
 */
import { numerosDoCorpo } from "@/lib/channels/limites-do-modelo";
import { lerConteudo } from "@/lib/channels/template-conteudo";

import { valorDaFonte, type FonteDeVariavel } from "./variaveis-do-fluxo";

export const CAMPOS_DO_MODELO = [
  { id: "primeiro_nome", rotulo: "Nome do cliente", exemplo: "Maria", fonte: "contact_first_name" },
  { id: "nome_completo", rotulo: "Nome completo", exemplo: "Maria Souza", fonte: "contact_name" },
  // Sem fonte: só quem está mandando sabe o dia e a hora. Por isso o modelo com
  // um destes serve para envio individual, e não para campanha.
  { id: "data", rotulo: "Data", exemplo: "18/12", fonte: null },
  { id: "horario", rotulo: "Horário", exemplo: "14h30", fonte: null },
] as const satisfies ReadonlyArray<{
  id: string;
  rotulo: string;
  exemplo: string;
  fonte: Extract<FonteDeVariavel["kind"], "contact_first_name" | "contact_name"> | null;
}>;

export type CampoId = (typeof CAMPOS_DO_MODELO)[number]["id"];
/** Número da variável (`"1"`) → campo. */
export type CamposDoModelo = Record<string, CampoId>;

const porId = (id: string) => CAMPOS_DO_MODELO.find((c) => c.id === id);

const normal = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim().toLowerCase();

/** `[qualquer coisa]` ou `{{qualquer coisa}}`. */
const MARCA = /\[([^[\]\n]*)\]|\{\{[^{}\n]*\}\}/g;

export type TextoPosicional =
  | { ok: true; corpo: string; campos: CamposDoModelo; exemplos: string[] }
  | { ok: false; desconhecido: string };

export function paraPosicional(texto: string): TextoPosicional {
  const campos: CamposDoModelo = {};
  const numeroDe = new Map<CampoId, number>();
  let desconhecido: string | null = null;

  const corpo = texto.replace(MARCA, (inteiro, rotulo?: string) => {
    const campo =
      rotulo === undefined ? undefined : CAMPOS_DO_MODELO.find((c) => normal(c.rotulo) === normal(rotulo));
    if (!campo) {
      desconhecido ??= inteiro;
      return inteiro;
    }
    const n = numeroDe.get(campo.id) ?? numeroDe.size + 1;
    numeroDe.set(campo.id, n);
    campos[String(n)] = campo.id;
    return `{{${n}}}`;
  });

  if (desconhecido !== null) return { ok: false, desconhecido };
  return { ok: true, corpo, campos, exemplos: [...numeroDe.keys()].map((id) => porId(id)!.exemplo) };
}

/** O caminho de volta. `null` quando alguma variável não tem campo: abre no formulário completo. */
export function paraMarcado(corpo: string, campos: CamposDoModelo): string | null {
  if (numerosDoCorpo(corpo).some((n) => !porId(campos[String(n)] ?? ""))) return null;
  return corpo.replace(/\{\{\s*(\d+)\s*\}\}/g, (_m, n: string) => `[${porId(campos[n]!)!.rotulo}]`);
}

/** O mapa gravado, se ainda vale para o corpo de hoje. Nunca lança. */
export function camposDoModelo(components: unknown, fieldMap: unknown): CamposDoModelo | null {
  if (!fieldMap || typeof fieldMap !== "object" || Array.isArray(fieldMap)) return null;
  const { corpo, campos } = fieldMap as { corpo?: unknown; campos?: unknown };
  if (typeof corpo !== "string" || !campos || typeof campos !== "object" || Array.isArray(campos)) return null;
  if (lerConteudo(components).body !== corpo) return null;
  const entradas = Object.entries(campos as Record<string, unknown>);
  if (!entradas.every(([, id]) => typeof id === "string" && porId(id))) return null;
  return Object.fromEntries(entradas) as CamposDoModelo;
}

/** O mapa cobre exatamente as variáveis do texto? */
export function camposBatemComOCorpo(components: unknown, campos: CamposDoModelo): boolean {
  const doMapa = Object.keys(campos)
    .map(Number)
    .sort((a, b) => a - b)
    .join(",");
  return doMapa === numerosDoCorpo(lerConteudo(components).body).join(",");
}

/** Data e horário só existem no envio de uma pessoa para uma pessoa. */
export function soEnvioIndividual(campos: CamposDoModelo): boolean {
  return Object.values(campos).some((id) => porId(id)?.fonte === null);
}

/** O que já dá para preencher com o contato. Vazio = quem envia digita. */
export function valorDoCampo(id: CampoId, nomeDoContato: string | null): string {
  const fonte = porId(id)?.fonte;
  if (!fonte) return "";
  return valorDaFonte({ kind: fonte }, { nomeDoContato, camposDoNegocio: {} }) ?? "";
}

/**
 * A mensagem começa ou termina com um campo. A Meta costuma recusar; a tela
 * avisa e não bloqueia, porque quem decide é ela.
 */
export function campoNaPonta(texto: string): boolean {
  const t = texto.trim();
  return /^\[[^[\]]*\]/.test(t) || /\[[^[\]]*\]$/.test(t);
}
