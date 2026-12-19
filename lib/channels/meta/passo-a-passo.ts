/**
 * O QUE O PASSO A PASSO GUARDA e como vira o corpo da rota. Puro, para a tela e
 * o teste lerem a mesma regra.
 */
import { problemasDoModelo, type ProblemaDoModelo } from "@/lib/channels/limites-do-modelo";
import {
  lerConteudo,
  montarComponents,
  paraFormulario,
  type FormatoDeMidia,
} from "@/lib/channels/template-conteudo";
import { formatoDoMime } from "@/lib/channels/arquivo-do-modelo";

import { nomeDaTela, slugDoNome } from "./apresentacao-do-modelo";
import { paraMarcado, paraPosicional, type CamposDoModelo } from "./campos-do-modelo";
import type { CategoriaDoPasso, ModeloPronto } from "./modelos-prontos";

export const PASSOS = ["partida", "mensagem", "midia", "botoes", "revisar"] as const;
export type Passo = (typeof PASSOS)[number];

export interface DadosDoPasso {
  nome: string;
  idioma: string;
  categoria: CategoriaDoPasso;
  /** Com `[Nome do cliente]`, nunca `{{1}}`. */
  texto: string;
  midiaUrl: string;
  midiaFormato: FormatoDeMidia;
  botoes: string[];
}

export const doZero = (idioma: string): DadosDoPasso => ({
  nome: "",
  idioma,
  categoria: "UTILITY",
  texto: "",
  midiaUrl: "",
  midiaFormato: "IMAGE",
  botoes: [],
});

/** Trocar o ponto de partida troca o texto; o arquivo já enviado e o idioma ficam. */
export const doPronto = (m: ModeloPronto, atual: DadosDoPasso): DadosDoPasso => ({
  ...atual,
  nome: m.titulo,
  categoria: m.categoria,
  texto: m.texto,
  botoes: [...m.botoes],
});

/** Só para o que `cabeNoPassoAPasso` aprovou. */
export function doModelo(m: {
  name: string;
  nome?: string | null;
  language: string;
  category: string | null;
  components: unknown[];
  campos: CamposDoModelo | null;
  midia: { url: string; mime: string } | null;
}): DadosDoPasso {
  const f = paraFormulario(lerConteudo(m.components));
  return {
    nome: nomeDaTela(m),
    idioma: m.language,
    categoria: m.category === "MARKETING" ? "MARKETING" : "UTILITY",
    texto: paraMarcado(f.corpo, m.campos ?? {}) ?? f.corpo,
    // O link da Meta vence em dias: sem arquivo guardado aqui, pede-se de novo.
    midiaUrl: m.midia?.url ?? "",
    midiaFormato: m.midia ? formatoDoMime(m.midia.mime) : f.midiaFormato,
    botoes: f.botoes.map((b) => b.texto),
  };
}

export function montarDoPasso(d: DadosDoPasso): { components: unknown[]; campos: CamposDoModelo | null } {
  const pos = paraPosicional(d.texto.trim());
  return {
    components: montarComponents({
      body: pos.ok ? pos.corpo : d.texto.trim(),
      exemplos: pos.ok ? pos.exemplos : [],
      cabecalho: { midiaUrl: d.midiaUrl, midiaFormato: d.midiaFormato },
      botoes: d.botoes.map((texto) => ({ tipo: "quick_reply", texto })),
    }),
    campos: pos.ok && Object.keys(pos.campos).length > 0 ? pos.campos : null,
  };
}

export type ProblemaDoPasso =
  | { passo: "mensagem"; tipo: "vazio" }
  | { passo: "mensagem"; tipo: "campo_desconhecido"; marca: string }
  | { passo: "midia"; tipo: "arquivo_de_novo" }
  | { passo: "botoes"; tipo: "botao_vazio" | "botao_repetido"; botao: number }
  | { passo: "mensagem" | "botoes"; tipo: "limite"; problema: ProblemaDoModelo }
  | { passo: "revisar"; tipo: "sem_nome" | "nome_em_uso" };

/**
 * Tudo o que impede o envio, com o passo onde se conserta. `precisaDeMidia`: o
 * modelo na Meta tem arquivo no cabeçalho e aqui não há cópia dele.
 */
export function problemasDoPasso(
  d: DadosDoPasso,
  ctx: { editando: boolean; precisaDeMidia: boolean; nomeEmUso: (slug: string, idioma: string) => boolean },
): ProblemaDoPasso[] {
  const out: ProblemaDoPasso[] = [];
  const pos = paraPosicional(d.texto.trim());
  if (!d.texto.trim()) out.push({ passo: "mensagem", tipo: "vazio" });
  else if (!pos.ok) out.push({ passo: "mensagem", tipo: "campo_desconhecido", marca: pos.desconhecido });

  for (const problema of problemasDoModelo({
    corpo: pos.ok ? pos.corpo : d.texto,
    exemplos: pos.ok ? pos.exemplos : [],
    botoes: d.botoes.map((texto) => ({ texto })),
  })) {
    // Exemplo é sempre nosso: se falta, é porque o campo é desconhecido, já dito acima.
    if (problema.campo === "exemploDaVariavel") continue;
    out.push({ passo: problema.campo === "corpo" ? "mensagem" : "botoes", tipo: "limite", problema });
  }

  if (ctx.precisaDeMidia && !d.midiaUrl) out.push({ passo: "midia", tipo: "arquivo_de_novo" });

  const vistos = new Set<string>();
  d.botoes.forEach((b, i) => {
    const texto = b.trim().toLowerCase();
    if (!texto) out.push({ passo: "botoes", tipo: "botao_vazio", botao: i + 1 });
    else if (vistos.has(texto)) out.push({ passo: "botoes", tipo: "botao_repetido", botao: i + 1 });
    vistos.add(texto);
  });

  if (!ctx.editando) {
    const slug = slugDoNome(d.nome);
    if (!slug) out.push({ passo: "revisar", tipo: "sem_nome" });
    else if (ctx.nomeEmUso(slug, d.idioma)) out.push({ passo: "revisar", tipo: "nome_em_uso" });
  }
  return out;
}

const VERSAO_DO_RASCUNHO = 1;
export const chaveDoRascunho = (orgId: string) => `modelo-rascunho:${orgId}`;

export const escreverRascunho = (dados: DadosDoPasso, passo: Passo): string =>
  JSON.stringify({ v: VERSAO_DO_RASCUNHO, dados, passo });

/** `null` para rascunho ausente, vazio ou de outro formato. Nunca lança. */
export function lerRascunho(cru: string | null): { dados: DadosDoPasso; passo: Passo } | null {
  try {
    const { v, dados, passo } = JSON.parse(cru ?? "null") ?? {};
    const textos = ["nome", "idioma", "categoria", "texto", "midiaUrl", "midiaFormato"];
    if (v !== VERSAO_DO_RASCUNHO || !dados || !PASSOS.includes(passo)) return null;
    if (textos.some((k) => typeof dados[k] !== "string")) return null;
    if (!Array.isArray(dados.botoes) || dados.botoes.some((b: unknown) => typeof b !== "string")) return null;
    return dados.texto.trim() || dados.midiaUrl ? { dados, passo } : null;
  } catch {
    return null;
  }
}
