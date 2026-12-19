-- manifest: **Índice parcial para a entrada aceita e ainda não processada.** `webhook_events_log_aceita_pendente_idx` em (`received_at`) `where status = 'received' and valid_signature`. Sem ele, o retrato do piso ocioso lia o arquivo de webhooks inteiro a cada minuto. Só índice: nenhum dado muda. Baseline INSTALL/UPDATE idempotente.
-- 9808 — a entrada aceita e não processada é achada sem varrer o arquivo.
--
-- O canal por QR arquiva cada entrega como `received` sem assinatura válida, e a
-- linha fica assim para sempre. O portão do cron (`lib/cron/piso-ocioso.ts`) e as
-- duas filas do `webhook-replay` procuram `received` COM assinatura válida, que é
-- quase sempre zero linha: sem este índice, cada batida lia o arquivo inteiro.
-- Medido em 19/12/2026: 12.936 linhas, 3,1 s de CPU por minuto, banco esgotado.

create index if not exists webhook_events_log_aceita_pendente_idx
  on public.webhook_events_log (received_at)
  where status = 'received' and valid_signature;
