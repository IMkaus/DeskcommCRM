-- manifest: **Fork Scalium. O entregue e o lido da campanha não se perdem quando o ack chega antes do vínculo (F3.3).** `fn_campanha_sincroniza_ack` passa a casar também pelo `metadata.campaign_recipient_id` da mensagem — só para `type='template'` com `external_id` (a Meta aceitou), mesma organização, mesmo `campaign_id` e destinatário ainda `queued`/`sending` sem `message_id` — e, ao casar assim, grava ela mesma o `message_id` (coalesce) e limpa o erro anterior. Compatível com o código antigo da rodada: a gravação dela (guardada por `sending`) só deixa de achar a linha que o gatilho já resolveu. Sem dado novo nem coluna nova. Baseline INSTALL/UPDATE idempotente.
-- 9801 — ack da campanha antes do vínculo.
--
-- ═══ ROLLBACK ═══
-- Reaplicar a definição anterior: é o bloco "o ack pelos carimbos" do baseline
-- (a `create or replace function public.fn_campanha_sincroniza_ack` imediatamente
-- antes de "histórico do grupo no atendimento (migration 0764)"). Ela difere desta
-- só em três pontos: não declara `v_destinatario`, não tem o ramo `or (...)` no
-- `where` (casa apenas `r.message_id = new.id`) e não toca `message_id` nem limpa
-- `last_error_*` no sucesso. Mesma assinatura e mesmos grants — trocar de volta não
-- exige parar nada.

create or replace function public.fn_campanha_sincroniza_ack() returns trigger
  language plpgsql
  security definer
  set search_path to 'public'
as $$
declare
  -- O canal oficial mantém `status = 'sent'` e só preenche os carimbos: o
  -- "status efetivo" sai deles quando existem. `failed` vem primeiro porque uma
  -- falha não é desfeita por entrega anterior.
  v_status text := case
    when new.status = 'failed' then 'failed'
    when new.read_at is not null or new.status = 'read' then 'read'
    when new.delivered_at is not null or new.status = 'delivered' then 'delivered'
    else new.status end;
  -- O destinatário pelo metadata, só quando ele pode valer: modelo (nunca se
  -- divide em balões) e aceito pela Meta (sem `external_id` é recusa síncrona,
  -- que a rodada devolve à fila no 130429/80007). Regex antes do cast: metadata
  -- torto não derruba o UPDATE da mensagem.
  v_destinatario uuid := case
    when new.type = 'template'
     and new.external_id is not null
     and coalesce(new.metadata->>'campaign_recipient_id', '')
         ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then (new.metadata->>'campaign_recipient_id')::uuid
    end;
begin
  if new.status is not distinct from old.status
     and new.delivered_at is not distinct from old.delivered_at
     and new.read_at is not distinct from old.read_at then
    return new;
  end if;

  update public.campaign_recipients r
     -- `r.message_id` nulo aqui só acontece pelo ramo do metadata: é ele que
     -- liga a mensagem, porque a rodada, guardada por `sending`, não acharia
     -- mais a linha que este UPDATE adianta.
     set message_id = coalesce(r.message_id, new.id),
         delivered_at = case
           when v_status in ('delivered', 'read')
             then coalesce(r.delivered_at, new.delivered_at, now())
           else r.delivered_at end,
         read_at = case
           when v_status = 'read' then coalesce(r.read_at, new.read_at, now())
           else r.read_at end,
         sent_at = case
           when v_status in ('sent', 'delivered', 'read')
             then coalesce(r.sent_at, new.sent_at, now())
           else r.sent_at end,
         status = case
           when r.status in ('replied', 'opted_out', 'cancelled') then r.status
           when v_status = 'read' then 'read'
           when v_status = 'delivered' and r.status in ('queued', 'sending', 'sent') then 'delivered'
           when v_status = 'sent' and r.status in ('queued', 'sending') then 'sent'
           when v_status = 'failed' and r.status in ('queued', 'sending', 'sent') then 'failed'
           else r.status end,
         last_error_code = case
           when v_status = 'failed' then coalesce(new.error_code, r.last_error_code)
           when r.message_id is null then null
           else r.last_error_code end,
         last_error_detail = case
           when v_status = 'failed' then coalesce(new.error_message, r.last_error_detail)
           when r.message_id is null then null
           else r.last_error_detail end,
         updated_at = now()
   where r.message_id = new.id
      or (v_destinatario is not null
          and r.id = v_destinatario
          and r.message_id is null
          and r.organization_id = new.organization_id
          and r.campaign_id::text = new.metadata->>'campaign_id'
          -- Quem o resgate já devolveu à fila (ou falhou) não recebe o vínculo de
          -- um `marcarEnviada` tardio: o envio seguinte precisa ligar o seu.
          and r.status in ('queued', 'sending'));

  return new;
end
$$;

comment on function public.fn_campanha_sincroniza_ack() is
  'Trigger de messages: leva o ack do canal (sent/delivered/read/failed) ao campaign_recipients daquela mensagem. Casa por message_id ou, antes do vínculo, pelo metadata.campaign_recipient_id de modelo aceito pela Meta (9801), gravando o vínculo. Status analítico nunca retrocede.';

-- Doutrina 9: as duas origens de EXECUTE, com os mesmos grants da definição anterior.
revoke execute on function public.fn_campanha_sincroniza_ack() from public, anon, authenticated;
grant execute on function public.fn_campanha_sincroniza_ack() to service_role;
