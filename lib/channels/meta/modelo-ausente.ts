/**
 * F2.4 — MODELO FORA DO ESPELHO, NO NÚMERO OFICIAL DIRETO.
 *
 * Quem digita ou integra escolhe um modelo que o espelho local não tem: criado
 * na Meta agora há pouco, ou nome/idioma errado. Sem isto a linha nascia, o
 * envio falhava com `template_missing` e a conversa ficava com uma bolha
 * vermelha. O handler pergunta aqui ANTES do insert: uma sincronização e, se o
 * modelo continuar ausente, a recusa é dele (422 `modelo_nao_encontrado`).
 *
 * A espera de 60 s é por CONEXÃO, não por nome: depois de uma sincronização o
 * espelho daquela conta está fresco para todos os nomes, e um token que manda
 * nomes inventados não faz uma chamada à Meta por nome. Sincronização que
 * falhou também espera — senão cada envio com a Meta fora do ar pagaria o tempo
 * de mais uma tentativa —, mas falha não vira recusa: o envio segue e decide,
 * como antes.
 *
 * O estado mora na memória do processo: é economia de chamadas, não regra. Dois
 * processos sincronizam um cada, e nada além disso muda.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { resolveMetaCreds } from "./credentials";
import { syncTemplates } from "./template-sync";

export const ESPERA_ENTRE_SINCRONIZACOES_MS = 60_000;

const ultimas = new Map<string, { em: number; falhou: boolean }>();

export type BuscaDoModelo =
  | { tipo: "presente" }
  | { tipo: "ausente" }
  | { tipo: "sem_conferir"; erro: string | null };

/**
 * O modelo apareceu? `reler` devolve `true` quando o espelho já tem a linha.
 * Dentro da espera, a última sincronização vale: ausente continua ausente, e
 * falha continua sem conferir.
 */
export async function buscarModeloAusente(
  conexao: string,
  passos: { sincronizar: () => Promise<void>; reler: () => Promise<boolean> },
): Promise<BuscaDoModelo> {
  const agora = Date.now();
  const ultima = ultimas.get(conexao);
  if (ultima && agora - ultima.em < ESPERA_ENTRE_SINCRONIZACOES_MS) {
    return ultima.falhou ? { tipo: "sem_conferir", erro: null } : { tipo: "ausente" };
  }
  if (ultimas.size > 1000) {
    for (const [chave, v] of ultimas) if (agora - v.em >= ESPERA_ENTRE_SINCRONIZACOES_MS) ultimas.delete(chave);
  }
  try {
    await passos.sincronizar();
  } catch (err) {
    ultimas.set(conexao, { em: agora, falhou: true });
    return { tipo: "sem_conferir", erro: err instanceof Error ? err.message : String(err) };
  }
  try {
    const presente = await passos.reler();
    ultimas.set(conexao, { em: agora, falhou: false });
    return presente ? { tipo: "presente" } : { tipo: "ausente" };
  } catch (err) {
    // Releitura que falhou não conferiu nada: lembrar "fresco" faria o próximo
    // envio da espera virar 422 para um modelo que talvez exista.
    ultimas.set(conexao, { em: agora, falhou: true });
    return { tipo: "sem_conferir", erro: err instanceof Error ? err.message : String(err) };
  }
}

/** Para os testes: começa sem nenhuma sincronização lembrada. */
export function esquecerSincronizacoesDeModelo(): void {
  ultimas.clear();
}

/**
 * Sincroniza os modelos da conta oficial desta conexão. `db` tem de ser o admin
 * client: a credencial gravada só se lê com ele. A organização vem do chamador
 * (o contexto autenticado do handler), nunca do corpo.
 */
export async function sincronizarModelosDaConexao(
  db: SupabaseClient,
  conexao: { organizationId: string; channelSessionId: string; phoneNumberId: string },
): Promise<void> {
  const { data, error } = await db
    .from("channel_sessions")
    .select("meta_waba_id")
    .eq("organization_id", conexao.organizationId)
    .eq("id", conexao.channelSessionId)
    .maybeSingle();
  if (error) throw new Error(`leitura da conexão falhou — ${error.message}`);
  const wabaId = (data as { meta_waba_id?: string | null } | null)?.meta_waba_id;
  if (!wabaId) throw new Error("a conexão não tem conta oficial (WABA) gravada");
  const creds = await resolveMetaCreds(db, {
    organizationId: conexao.organizationId,
    phoneNumberId: conexao.phoneNumberId,
  });
  if (!creds) throw new Error("sem credencial para esta conexão");
  await syncTemplates({
    organizationId: conexao.organizationId,
    wabaId,
    token: creds.token,
    graphVersion: creds.graphVersion,
  });
}
