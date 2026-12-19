import type { Queryable } from "../../queue/queue";

/**
 * F4.2 — a frase que conta ao agente que o atendimento corrente nasceu de uma
 * campanha, e para quê. Nome e objetivo são texto da EMPRESA: entram como dado
 * (entre aspas / depois do rótulo), numa linha só — quebra de linha no meio
 * viraria estrutura no prompt.
 */
export function fraseDaOrigemDaCampanha(nome: string, objetivo: string | null): string {
  const umaLinha = (s: string) => s.replace(/\s+/g, " ").trim();
  const primeira = `Esta conversa começou pela campanha "${umaLinha(nome)}".`;
  const obj = objetivo == null ? "" : umaLinha(objetivo);
  if (!obj) return primeira;
  return `${primeira} Objetivo: ${obj}${/[.!?]$/.test(obj) ? "" : "."}`;
}

/**
 * A campanha cuja mensagem está no atendimento CORRENTE desta conversa (o mesmo
 * critério do histórico para saída: `sent_at >= service_started_at`, que o F4.1
 * fez valer com o relógio do banco). As duas rotas de envio carimbam
 * `metadata.source='campaign'` e `campaign_id`. A que falhou não chegou à pessoa:
 * não conta. Sem campanha, `undefined`.
 */
export async function origemDaCampanha(
  db: Queryable,
  organizationId: string,
  conversationId: string,
): Promise<string | undefined> {
  const { rows } = await db.query<{ name: string; objetivo_para_agente: string | null }>(
    `select c.name, c.objetivo_para_agente
       from messages m
       join conversations cv on cv.organization_id = m.organization_id and cv.id = m.conversation_id
       join campaigns c on c.organization_id = m.organization_id and c.id::text = m.metadata->>'campaign_id'
      where m.organization_id = $1 and m.conversation_id = $2
        and m.direction = 'outbound' and m.metadata->>'source' = 'campaign'
        and m.status is distinct from 'failed'
        and m.sent_at >= cv.service_started_at
      order by m.sent_at desc, m.id desc
      limit 1`,
    [organizationId, conversationId],
  );
  const r = rows[0];
  return r ? fraseDaOrigemDaCampanha(r.name, r.objetivo_para_agente) : undefined;
}
