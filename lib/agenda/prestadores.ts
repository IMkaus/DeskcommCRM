/**
 * QUEM FAZ cada serviço (migration 0662, tabela `calendar_event_type_owners`).
 *
 * `resolverPrestador` é a regra pura: dado o pedido, o padrão do tipo e os elegíveis, decide o dono do
 * compromisso. `prestadoresDoTipo` é a leitura. Duas plateias: o `nome` serve ao cliente; o `id`
 * serve só ao modelo (nunca entra em texto para o cliente).
 */
import { donosDaAgenda } from "@/lib/agenda/donos-da-agenda";
import type { createClient } from "@/lib/supabase/server";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";

export type Prestador = { id: string; nome: string | null };

/** `usar_padrao`: pessoa na tela. `exigir_escolha`: IA/token — com 2+ prestadores, tem de escolher. */
export type PoliticaSemPedido = "usar_padrao" | "exigir_escolha";

export type CodigoDePrestador = "sem_responsavel" | "prestador_obrigatorio" | "prestador_invalido";

export type ResolucaoDePrestador =
  | { ok: true; ownerUserId: string; prestadores: Prestador[] }
  | { ok: false; codigo: CodigoDePrestador; prestadores: Prestador[] };

export function resolverPrestador(p: {
  pedido: string | null | undefined;
  padrao: string | null;
  elegiveis: Prestador[];
  semPedido: PoliticaSemPedido;
}): ResolucaoDePrestador {
  const { pedido, padrao, elegiveis, semPedido } = p;

  // Sem vínculos (instalação antiga, tipo sem conjunto, tabela ainda ausente): o comportamento de antes.
  if (elegiveis.length === 0) {
    const dono = pedido ?? padrao;
    return dono
      ? { ok: true, ownerUserId: dono, prestadores: [] }
      : { ok: false, codigo: "sem_responsavel", prestadores: [] };
  }

  if (pedido) {
    return elegiveis.some((e) => e.id === pedido)
      ? { ok: true, ownerUserId: pedido, prestadores: elegiveis }
      : { ok: false, codigo: "prestador_invalido", prestadores: elegiveis };
  }

  const primeiro = elegiveis[0]!;
  if (elegiveis.length === 1) return { ok: true, ownerUserId: primeiro.id, prestadores: elegiveis };
  if (semPedido === "exigir_escolha") {
    return { ok: false, codigo: "prestador_obrigatorio", prestadores: elegiveis };
  }
  const dono = elegiveis.find((e) => e.id === padrao)?.id ?? primeiro.id;
  return { ok: true, ownerUserId: dono, prestadores: elegiveis };
}

/**
 * Os prestadores ATIVOS do tipo. Membro revogado sai (lido pelo client admin — a RLS de
 * `user_organizations` esconde os outros de quem é `agent`/`viewer`). Falha de leitura NÃO derruba:
 * devolve lista vazia (cai no padrão), porque marcar com o responsável de antes é melhor que não marcar.
 */
export async function prestadoresDoTipo(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  eventTypeId: string,
): Promise<Prestador[]> {
  const { data, error } = await supabase
    .from("calendar_event_type_owners")
    .select("user_id, created_at")
    .eq("organization_id", organizationId)
    .eq("event_type_id", eventTypeId);
  if (error) {
    // Tabela ausente (código novo antes da migration; PostgREST diz PGRST205, o Postgres 42P01): sem vínculos.
    if (error.code === "42P01" || error.code === "PGRST205") return [];
    // Qualquer outro erro NÃO vira "sem vínculos": a IA cairia no responsável padrão sem ninguém saber.
    throw new ErroDePrestadores(error.message);
  }
  // Do mais antigo para o mais novo: o primeiro vira o padrão quando ninguém foi pedido.
  const ordenados = [...(data ?? [])].sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")));
  return ativosComNome(organizationId, ordenados.map((l) => l.user_id as string));
}

/** A leitura dos prestadores falhou de verdade (não é tabela ausente). Quem chama recusa, não adivinha. */
export class ErroDePrestadores extends Error {}

/** Dos `ids`, só quem ainda é membro ativo da organização, na ordem recebida, com o nome (ou null). */
export async function ativosComNome(organizationId: string, ids: string[]): Promise<Prestador[]> {
  if (ids.length === 0) return [];
  const { donos, erro } = await donosDaAgenda(organizationId);
  if (erro) throw new ErroDePrestadores(erro);
  const ativos = ids.filter((id) => donos.includes(id));
  const nomes = await nomesDosAtendentes(organizationId, ativos);
  return ativos.map((id) => ({ id, nome: nomes.get(id) ?? null }));
}

/**
 * O conjunto de prestadores que uma gravação deixa no tipo, e o padrão que sobra — a regra "o padrão pertence
 * SEMPRE ao conjunto", pura e testável.
 *
 * - `prestadores` ausente + padrão novo: só ACRESCENTA o padrão ao conjunto (`substituir: false`).
 * - `prestadores` presente: é o conjunto inteiro. Padrão explícito fora dele entra; padrão herdado que ficou de fora
 *   é trocado pelo primeiro do conjunto (ou nulo, se vazio).
 */
export function conjuntoDoTipo(p: {
  prestadores: string[] | undefined;
  padraoNoCorpo: string | null | undefined;
  padraoAtual: string | null;
}): { ids: string[]; substituir: boolean; padrao: string | null | undefined } {
  const { prestadores, padraoNoCorpo, padraoAtual } = p;
  if (prestadores === undefined) {
    return { ids: padraoNoCorpo ? [padraoNoCorpo] : [], substituir: false, padrao: padraoNoCorpo };
  }
  const ids = [...new Set(prestadores)];
  if (padraoNoCorpo) {
    if (!ids.includes(padraoNoCorpo)) ids.push(padraoNoCorpo);
    return { ids, substituir: true, padrao: padraoNoCorpo };
  }
  if (padraoNoCorpo === null) return { ids, substituir: true, padrao: null };
  if (padraoAtual && !ids.includes(padraoAtual)) return { ids, substituir: true, padrao: ids[0] ?? null };
  return { ids, substituir: true, padrao: undefined };
}
