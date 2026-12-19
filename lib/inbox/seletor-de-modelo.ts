/**
 * F2.6 — A REGRA DO SELETOR DE MODELO, sem tela: o que listar, o que pedir e com
 * o que pré-preencher. Usado pela janela fechada, pelo "Enviar modelo" do
 * composer e pela nova conversa (`components/inbox/SeletorDeModelo.tsx`).
 *
 * Puro e sem I/O.
 */
import { lerConteudo } from "@/lib/channels/template-conteudo";
import { CAMPOS_DO_MODELO, valorDoCampo, type CamposDoModelo } from "@/lib/channels/meta/campos-do-modelo";
import { nomeDaTela } from "@/lib/channels/meta/apresentacao-do-modelo";

/** Um valor que o modelo exige no envio. Espelha `TemplateView['slots'][n]`. */
export interface SlotDoModelo {
  key: string;
  /** `image` | `video` | `document` | `text` | `url_suffix` | `coupon_code`. */
  expects: string;
  /** Rótulo humano do endereço: "cabeçalho", "corpo", "botão 1 (url)". */
  onde: string;
  /** A chave deste valor em `template_values` (corpo = só o número). */
  valueKey: string;
}

/** O modelo como a rota de modelos o devolve — só o que o seletor usa. */
export interface ModeloDaConversa {
  name: string;
  /** Como foi digitado no CRM; ausente ou `null` = derivar de `name`. */
  nome?: string | null;
  language: string;
  status: string;
  category?: string | null;
  slots?: SlotDoModelo[];
  components?: unknown[];
  savedValues?: Record<string, string>;
  /** Número da variável → campo do passo a passo. `null` = modelo feito fora dele. */
  campos?: CamposDoModelo | null;
  /** O arquivo do cabeçalho guardado no CRM: o servidor o usa, ninguém cola link. */
  midia?: { url: string; mime: string } | null;
  /** Só a rota oficial manda: `false` = modelo de outra conexão da empresa. */
  daConexao?: boolean;
}

export type TipoDoCampo = "texto" | "link";

/** Um campo do formulário de envio. */
export interface CampoDoEnvio {
  valueKey: string;
  /** Rótulo pronto para a tela; `traduzir` diz se passa por `t()`. */
  rotulo: string;
  traduzir: boolean;
  /** O exemplo aprovado pela Meta, como dica. */
  dica: string | null;
  inicial: string;
  tipo: TipoDoCampo;
  /** Só link de mídia sem arquivo guardado: pode ser salvo no modelo. */
  podeSalvar: boolean;
}

const MIDIA = new Set(["image", "video", "document"]);

export function ehSlotDeMidia(slot: SlotDoModelo): boolean {
  return MIDIA.has(slot.expects);
}

/** O corpo (`{{1}}`) não tem prefixo na chave — ver `slotKey`. */
function ehDoCorpo(slot: SlotDoModelo): boolean {
  return slot.valueKey === slot.key;
}

/**
 * Os campos que quem envia vê, na ordem dos slots.
 *
 * - corpo com o mapa do passo a passo: o nome do campo ("Nome do cliente") e o
 *   valor tirado do contato; contato sem nome = vazio (e obrigatório);
 * - corpo sem mapa: "Campo 1", com o exemplo aprovado como dica;
 * - cabeçalho de mídia com arquivo guardado: nenhum campo (o servidor manda o
 *   arquivo); sem arquivo, o link — com o salvo no modelo já preenchido.
 */
export function camposDoEnvio(modelo: ModeloDaConversa, nomeDoContato: string | null): CampoDoEnvio[] {
  const exemplos = lerConteudo(modelo.components ?? []).exemplos ?? [];
  const salvos = modelo.savedValues ?? {};
  const out: CampoDoEnvio[] = [];
  for (const slot of modelo.slots ?? []) {
    if (ehSlotDeMidia(slot)) {
      if (modelo.midia) continue;
      out.push({
        valueKey: slot.valueKey,
        rotulo:
          slot.expects === "image" ? "Link da imagem" : slot.expects === "video" ? "Link do vídeo" : "Link do documento",
        traduzir: true,
        dica: "https://…",
        inicial: salvos[slot.valueKey] ?? "",
        tipo: "link",
        podeSalvar: modelo.savedValues !== undefined,
      });
      continue;
    }
    if (ehDoCorpo(slot)) {
      const id = modelo.campos?.[slot.key];
      const campo = id ? CAMPOS_DO_MODELO.find((c) => c.id === id) : undefined;
      const exemplo = exemplos[Number(slot.key) - 1] ?? null;
      out.push({
        valueKey: slot.valueKey,
        // O rótulo do passo a passo é dado do texto, não tradução de tela.
        rotulo: campo ? campo.rotulo : `Campo ${slot.key}`,
        traduzir: false,
        dica: campo ? campo.exemplo : exemplo,
        inicial: campo ? valorDoCampo(campo.id, nomeDoContato) : "",
        tipo: "texto",
        podeSalvar: false,
      });
      continue;
    }
    out.push({
      valueKey: slot.valueKey,
      rotulo:
        slot.expects === "url_suffix"
          ? `${slot.onde} — final do link`
          : slot.expects === "coupon_code"
            ? `${slot.onde} — código do cupom`
            : `${slot.onde} — campo ${slot.key}`,
      traduzir: false,
      dica: null,
      inicial: salvos[slot.valueKey] ?? "",
      tipo: "texto",
      podeSalvar: false,
    });
  }
  return out;
}

/** Valores iniciais do formulário, na chave de `template_values`. */
export function valoresIniciais(campos: CampoDoEnvio[]): Record<string, string> {
  return Object.fromEntries(campos.map((c) => [c.valueKey, c.inicial]));
}

/** Os campos ainda vazios — o botão de enviar espera todos. */
export function camposFaltando(campos: CampoDoEnvio[], valores: Record<string, string>): CampoDoEnvio[] {
  return campos.filter((c) => !(valores[c.valueKey] ?? "").trim());
}

export function aprovado(m: ModeloDaConversa): boolean {
  return m.status?.toUpperCase() === "APPROVED";
}

/** Quantos estão em análise — o estado "nenhum aprovado, mas N em análise". */
export function emAnalise(lista: ModeloDaConversa[]): number {
  return lista.filter((m) => ["PENDING", "IN_APPEAL"].includes(m.status?.toUpperCase())).length;
}

const normal = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Busca pelo nome legível, pelo nome técnico e pelo texto. */
export function filtrarModelos(lista: ModeloDaConversa[], busca: string): ModeloDaConversa[] {
  const termo = normal(busca.trim());
  if (!termo) return lista;
  return lista.filter((m) =>
    [nomeDaTela(m), m.name, lerConteudo(m.components ?? []).body ?? ""].some((s) => normal(s).includes(termo)),
  );
}

/** O começo do texto, para a linha da lista. */
export function comecoDoTexto(m: ModeloDaConversa, limite = 80): string {
  const corpo = (lerConteudo(m.components ?? []).body ?? "").replace(/\s+/g, " ").trim();
  return corpo.length > limite ? `${corpo.slice(0, limite - 1)}…` : corpo;
}

/**
 * O texto da definição aprovada, que vai no `body` do envio. Cai para o nome
 * quando a definição não traz corpo: um `body` vazio reprova no schema.
 */
export function textoDoModelo(m: ModeloDaConversa): string {
  return lerConteudo(m.components ?? []).body?.trim() || m.name;
}
