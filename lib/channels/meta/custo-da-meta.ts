/**
 * Custo da Meta (F3.6): soma o que `fn_custo_meta_por_dia` devolve.
 *
 * Só o super-admin lê isto (`/admin/meta/custos`). O cliente nunca vê dinheiro
 * da Meta: nenhuma tela de `app/app` nem rota de `app/api/v1` importa este módulo
 * (vigiado em `tests/unit/custo-da-meta-so-no-admin.test.ts`).
 *
 * ⚠️ CATEGORIA SEM PREÇO NUNCA VIRA ZERO. A tabela de preços nasce vazia e é
 * digitada à mão; somar "sem preço" como 0 faria a tela afirmar um custo menor
 * que o real, sem sintoma. Mensagem cobrada sem preço vai para
 * `cobradasSemPreco`, e a tela a mostra como "sem preço cadastrado".
 */

export interface LinhaDoCustoDaMeta {
  organization_id: string;
  channel_session_id: string | null;
  dia: string;
  categoria: string | null;
  pais: string;
  mensagens: number;
  cobradas: number;
  /** Preço vigente no dia, em milionésimos da moeda. Nulo = sem preço cadastrado. */
  preco_micros: number | null;
  moeda: string | null;
}

export interface TotalDoCusto {
  mensagens: number;
  cobradas: number;
  /** Valor em micros por moeda. Só o que tem preço; moeda ausente não é zero. */
  micros: Record<string, number>;
  cobradasSemPreco: number;
}

function numero(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function textoOuNulo(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}

/** O PostgREST pode servir `bigint` como texto; a tela soma números. */
export function lerLinhasDoCusto(dados: unknown): LinhaDoCustoDaMeta[] {
  if (!Array.isArray(dados)) return [];
  return dados.map((d: Record<string, unknown>) => ({
    organization_id: String(d.organization_id),
    channel_session_id: textoOuNulo(d.channel_session_id),
    dia: String(d.dia),
    categoria: textoOuNulo(d.categoria),
    pais: String(d.pais ?? "*"),
    mensagens: numero(d.mensagens),
    cobradas: numero(d.cobradas),
    preco_micros: d.preco_micros === null || d.preco_micros === undefined ? null : numero(d.preco_micros),
    moeda: textoOuNulo(d.moeda),
  }));
}

export function totalizarCusto(
  linhas: readonly LinhaDoCustoDaMeta[],
  chave: (l: LinhaDoCustoDaMeta) => string,
): Map<string, TotalDoCusto> {
  const totais = new Map<string, TotalDoCusto>();
  for (const l of linhas) {
    const k = chave(l);
    const t = totais.get(k) ?? { mensagens: 0, cobradas: 0, micros: {}, cobradasSemPreco: 0 };
    t.mensagens += l.mensagens;
    t.cobradas += l.cobradas;
    if (l.cobradas > 0) {
      if (l.preco_micros === null || !l.moeda) t.cobradasSemPreco += l.cobradas;
      else t.micros[l.moeda] = (t.micros[l.moeda] ?? 0) + l.cobradas * l.preco_micros;
    }
    totais.set(k, t);
  }
  return totais;
}

/** "0,0625" ou "0.0625" → 62500. Até 6 casas, sem sinal, sem notação científica. */
export function decimalParaMicros(texto: string): number | null {
  const m = /^(\d{1,9})(?:[.,](\d{1,6}))?$/.exec(texto.trim());
  if (!m) return null;
  return Number(m[1]) * 1_000_000 + Number((m[2] ?? "").padEnd(6, "0"));
}
