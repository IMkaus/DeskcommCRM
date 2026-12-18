/**
 * F2.8 — o número saiu (ou voltou) da coexistência, pelo evento `account_update`.
 *
 * `PARTNER_REMOVED` e `ACCOUNT_OFFBOARDED` põem a sessão em `FAILED` com o
 * motivo `meta_conta:<EVENTO>` e abrem o aviso na Central pelo vigia de saúde,
 * como empurrão do provedor. `ACCOUNT_RECONNECTED` desfaz só o que este módulo
 * fez, e só a troca de aparelho (`ACCOUNT_OFFBOARDED`): sessão que caiu por
 * outro motivo (credencial, varredura, parceiro removido) não é religada por um
 * evento que fala de outra coisa.
 *
 * Idempotente: a reentrega do mesmo evento não escreve a sessão de novo, mas
 * confere o aviso outra vez (dedup por episódio em `sincronizarSaudeDaConexao`):
 * é o que repara um aviso que não abriu ou não fechou na primeira entrega.
 *
 * Isolamento: a organização vem da sessão do TOKEN do caminho; o corpo só diz
 * QUAL número, nunca de quem. A busca filtra organização, provedor e conta.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { nomeDoCanal } from "@/lib/channels/estado";
import { PREFIXO_DA_SAIDA_DA_CONTA, sincronizarSaudeDaConexao } from "@/lib/channels/health";
import { samePhone } from "@/lib/channels/phone-variants";
import { logger } from "@/lib/logger";

import { ARCHIVED_AT, queryTolerantToMissingArchived } from "../archived";
import { CHANNEL_PROVIDER_META } from "../capabilities";
import type { EventoDaConta } from "./webhook";

export const CONTA_REENTREGAR = "conta_reentregar";

export type DesfechoDaConta =
  | "conta_fora_do_ar"
  | "conta_religada"
  | "conta_sem_mudanca"
  | "conta_sem_sessao"
  | typeof CONTA_REENTREGAR;

/**
 * A sessão está fora do ar por evento da conta? Enquanto estiver, a varredura
 * não mexe nela: o `GET /{phone_number_id}` continua respondendo com o número
 * fora da Cloud API, e seguir adiante religaria a sessão em até 5 minutos.
 */
export const foraDoArPelaConta = (motivo: string | null | undefined): boolean =>
  typeof motivo === "string" && motivo.startsWith(PREFIXO_DA_SAIDA_DA_CONTA);

interface LinhaDaSessao {
  id: string;
  organization_id: string;
  phone_number: string | null;
  display_name: string | null;
  status: string | null;
  status_reason: string | null;
}

export async function aplicarSaidaDaCoexistencia(
  admin: SupabaseClient,
  alvo: { organizationId: string; wabaId: string | null; sessaoDoToken: string },
  evento: { evento: EventoDaConta; phoneNumber: string | null },
): Promise<DesfechoDaConta> {
  const colunas = "id, organization_id, phone_number, display_name, status, status_reason";
  const base = () => {
    const q = admin
      .from("channel_sessions")
      .select(colunas)
      .eq("organization_id", alvo.organizationId)
      .eq("provider", CHANNEL_PROVIDER_META);
    // Sem conta conhecida, só a sessão do token responde pelo evento.
    return alvo.wabaId ? q.eq("meta_waba_id", alvo.wabaId) : q.eq("id", alvo.sessaoDoToken);
  };
  const { data, error } = await queryTolerantToMissingArchived(
    () => base().is(ARCHIVED_AT, null),
    () => base(),
  );
  if (error) {
    logger.warn("meta.account_update.leitura_falhou", { organizationId: alvo.organizationId, error: error.message });
    return CONTA_REENTREGAR;
  }

  const sessoes = (data ?? []) as unknown as LinhaDaSessao[];
  const candidatas = evento.phoneNumber
    ? sessoes.filter((s) => s.phone_number && samePhone(s.phone_number, evento.phoneNumber as string))
    : sessoes;
  if (candidatas.length !== 1) {
    // Nenhuma ou mais de uma: derrubar a sessão errada é pior que não derrubar.
    logger.warn("meta.account_update.sem_sessao", {
      organizationId: alvo.organizationId,
      evento: evento.evento,
      candidatas: candidatas.length,
    });
    return "conta_sem_sessao";
  }
  const s = candidatas[0]!;
  const apelido = nomeDoCanal(s);
  const agora = new Date().toISOString();

  if (evento.evento === "ACCOUNT_RECONNECTED") {
    // Só desfaz a troca de aparelho (OFFBOARDED). PARTNER_REMOVED é o cliente
    // desligando a conexão no app: voltar é conectar de novo pelo botão, e um
    // RECONNECTED solto não prova que o parceiro foi readicionado.
    const fecharAviso = () =>
      sincronizarSaudeDaConexao(
        admin,
        { id: s.id, organization_id: alvo.organizationId, status: "WORKING", status_reason: null },
        { reachable: true, status: "WORKING", detail: null },
        apelido,
        "empurrao",
      );
    const motivoDaTroca = `${PREFIXO_DA_SAIDA_DA_CONTA}ACCOUNT_OFFBOARDED`;
    if (s.status_reason !== motivoDaTroca) {
      // Já de pé: é a reentrega de um RECONNECTED cujo aviso pode não ter
      // fechado (a escrita da sessão passou, a da Central não). A varredura não
      // fecha episódio aberto pelo empurrão, então só esta conferência repara.
      // Sem episódio aberto, ela não faz nada.
      if (s.status === "WORKING" && s.status_reason === null) await fecharAviso();
      return "conta_sem_mudanca";
    }
    const { error: erro } = await admin
      .from("channel_sessions")
      .update({ status: "WORKING", status_reason: null, last_status_change_at: agora })
      .eq("id", s.id)
      .eq("organization_id", alvo.organizationId)
      // Outra causa que derrubou a sessão depois da leitura não vira WORKING.
      .eq("status_reason", motivoDaTroca);
    if (erro) {
      logger.warn("meta.account_update.escrita_falhou", {
        organizationId: alvo.organizationId,
        evento: evento.evento,
        error: erro.message,
      });
      return CONTA_REENTREGAR;
    }
    await fecharAviso();
    return "conta_religada";
  }

  const motivo = `${PREFIXO_DA_SAIDA_DA_CONTA}${evento.evento}`;
  if (s.status !== "FAILED" || s.status_reason !== motivo) {
    const { error: erro } = await admin
      .from("channel_sessions")
      .update({ status: "FAILED", status_reason: motivo, last_status_change_at: agora })
      .eq("id", s.id)
      .eq("organization_id", alvo.organizationId);
    if (erro) {
      logger.warn("meta.account_update.escrita_falhou", {
        organizationId: alvo.organizationId,
        evento: evento.evento,
        error: erro.message,
      });
      return CONTA_REENTREGAR;
    }
  }
  await sincronizarSaudeDaConexao(
    admin,
    { id: s.id, organization_id: alvo.organizationId, status: "FAILED", status_reason: motivo },
    { reachable: true, status: "FAILED", detail: motivo },
    apelido,
    "empurrao",
  );
  return "conta_fora_do_ar";
}
