import { nomeDoContato, type ContatoNomeavel } from "@/lib/contacts/rotulo-do-contato";

/**
 * O título e a descrição do compromisso, montados em UM lugar.
 *
 * O título vai para a agenda do barbeiro e para o Google. Quando o modelo escolhia, o mesmo
 * atendimento saía "Corte" num dia e "Corte - Kayque" noutro. Aqui ele é determinístico.
 *
 * ⚠️ O cliente só entra se tiver NOME utilizável (`nomeDoClienteParaOTitulo`). Contato sem nome
 * nunca vira "Sem nome" nem mostra telefone num título que viaja para uma agenda externa.
 *
 * ⚠️ O título também chega ao WHATSAPP do cliente: o lembrete (`cron/agenda-reminder`) o usa na
 * frase e em `{{titulo}}`. Como a mensagem já cumprimenta o cliente pelo nome, o lembrete tira o
 * sufixo do cliente com `tituloSemOCliente` — que é o inverso exato desta montagem.
 */
type Entrada = { servico: string; cliente: string | null; profissional?: string | null };

/** O limite do campo `title` (a rota e a tool validam `max(200)`); o Google recebe no máximo isto. */
export const LIMITE_DO_TITULO = 200;

const SEPARADOR_DO_CLIENTE = " - ";
const RETICENCIAS = "…";

const limpo = (v: string | null | undefined): string | null => {
  const t = (v ?? "").trim();
  return t === "" ? null : t;
};

/**
 * Corta em `max` unidades de UTF-16 SEM partir um par substituto (emoji): um par partido
 * chegaria ao Google como caractere inválido.
 */
export function cortar(texto: string, max: number): string {
  let saida = "";
  for (const simbolo of texto) {
    if (saida.length + simbolo.length > max) break;
    saida += simbolo;
  }
  return saida;
}

/**
 * Parece um telefone (formatado ou não) gravado no lugar do nome?
 *
 * Só dígitos e a pontuação de telefone (`+ ( ) - .` e espaço), com 8 dígitos ou mais. O piso de
 * oito deixa "Sala 2" e "João 12-34" em paz. `ehIdentificadorTecnico` (rotulo-do-contato) já
 * pega número CRU longo; o que escapava dele é o número FORMATADO ("+55 31 99999-0000"), que é
 * "útil" numa tela de atendente e vazamento num título que viaja para fora.
 */
function pareceTelefone(valor: string): boolean {
  if (!/^[\d\s()+.-]+$/.test(valor)) return false;
  return (valor.match(/\d/g) ?? []).length >= 8;
}

/**
 * O nome do cliente PARA O TÍTULO — mais exigente que `nomeDoContato`, de propósito.
 *
 * `nomeDoContato` serve às telas e aos prompts, que aceitam o telefone formatado quando o
 * contato não tem outro nome. O título, não: ele sai para o Google e para o WhatsApp, então
 *   - telefone formatado no lugar do nome não é nome (e não esconde um `display_name` real: o
 *     telefone é descartado ANTES da escolha, e a ordem `name` → `display_name` segue sendo a
 *     de `nomeDoContato`);
 *   - contato ANONIMIZADO (LGPD) não tem nome — o rótulo "Cliente Anonimizado #N" não pertence
 *     a um título de agenda externa.
 *
 * `null` = sem nome utilizável: o título sai só com o serviço.
 */
export function nomeDoClienteParaOTitulo(
  contato: (ContatoNomeavel & { is_anonymized?: boolean | null }) | null | undefined,
): string | null {
  if (!contato || contato.is_anonymized) return null;
  const semTelefone = (v: string | null | undefined): string | null =>
    v && pareceTelefone(v.trim()) ? null : (v ?? null);
  return nomeDoContato({
    name: semTelefone(contato.name),
    display_name: semTelefone(contato.display_name),
  });
}

export function tituloDoCompromisso({ servico, cliente, profissional }: Entrada): string {
  const c = limpo(cliente);
  const p = limpo(profissional);
  const sufixoDoProfissional = p ? ` (${p})` : "";

  let base = servico;
  if (c) {
    // O teto cobra do CLIENTE: o serviço identifica o atendimento e o profissional é decisão
    // de quem montou a agenda. O corte é marcado com reticências para não parecer o nome inteiro.
    const cabe = LIMITE_DO_TITULO - servico.length - SEPARADOR_DO_CLIENTE.length - sufixoDoProfissional.length;
    if (c.length <= cabe) {
      base = `${servico}${SEPARADOR_DO_CLIENTE}${c}`;
    } else if (cabe >= 2) {
      base = `${servico}${SEPARADOR_DO_CLIENTE}${cortar(c, cabe - RETICENCIAS.length).trimEnd()}${RETICENCIAS}`;
    }
  }
  // Rede de segurança: serviço absurdamente longo também respeita o teto.
  return cortar(`${base}${sufixoDoProfissional}`, LIMITE_DO_TITULO);
}

/**
 * O inverso de `tituloDoCompromisso` para o cliente: devolve o título SEM o sufixo
 * ` - <cliente>` que o sistema pôs.
 *
 * Só tira quando o título TERMINA com exatamente esse sufixo (sem diferenciar maiúsculas nem
 * espaços nas pontas); qualquer outro título — o que uma pessoa digitou, por exemplo — volta
 * como veio. O nome é comparado como TEXTO, nunca como padrão (nome com `(`, `.*` ou `[` é
 * comum em apelido de WhatsApp). Nunca devolve título vazio.
 *
 * Também reconhece o título que `tituloDoCompromisso` CORTOU pelo teto: o pedaço do cliente
 * termina em reticências e é um começo do nome.
 */
export function tituloSemOCliente(titulo: string, cliente: string | null | undefined): string {
  const c = limpo(cliente);
  if (!c) return titulo;
  const t = titulo.trimEnd();
  const minusculo = (s: string) => s.toLowerCase();

  const sufixo = `${SEPARADOR_DO_CLIENTE}${c}`;
  if (t.length > sufixo.length && minusculo(t.slice(t.length - sufixo.length)) === minusculo(sufixo)) {
    return t.slice(0, t.length - sufixo.length);
  }

  if (t.endsWith(RETICENCIAS)) {
    // Um " - " pode aparecer no serviço e no próprio nome: tenta cada um, do mais à esquerda.
    let posicao = t.indexOf(SEPARADOR_DO_CLIENTE);
    while (posicao > 0) {
      const pedaco = t.slice(posicao + SEPARADOR_DO_CLIENTE.length, t.length - RETICENCIAS.length);
      if (pedaco !== "" && minusculo(c).startsWith(minusculo(pedaco))) return t.slice(0, posicao);
      posicao = t.indexOf(SEPARADOR_DO_CLIENTE, posicao + 1);
    }
  }
  return titulo;
}

const ROTULO_DE_QUEM_MARCOU = {
  ia: "atendente de IA",
  equipe: "equipe",
  cliente: "o próprio cliente",
  sistema: "sistema",
} as const;

/** Quem marcou, no vocabulário da descrição. */
export type QuemMarcou = keyof typeof ROTULO_DE_QUEM_MARCOU;

/**
 * A descrição que o SISTEMA monta quando ninguém escreveu uma.
 *
 * ⚠️ O nome do cliente NÃO entra aqui: ele já está no título (`Serviço - Cliente`), e repeti-lo na
 * descrição só espalhava o dado pessoal por mais um campo do Google Agenda — que a LGPD obriga a
 * apagar quando o titular é anonimizado. `cliente` segue em `Entrada` porque o título o usa.
 */
export function descricaoDoCompromisso(entrada: Entrada & { marcadoPor: QuemMarcou }): string {
  const linhas = [`Serviço: ${entrada.servico}`];
  const p = limpo(entrada.profissional);
  if (p) linhas.push(`Profissional: ${p}`);
  linhas.push(`Marcado por: ${ROTULO_DE_QUEM_MARCOU[entrada.marcadoPor]}`);
  return linhas.join("\n");
}
