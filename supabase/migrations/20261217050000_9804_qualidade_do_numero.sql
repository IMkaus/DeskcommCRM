-- manifest: **Fork Scalium. Qualidade e limite do número oficial (F3.2).** `channel_sessions.meta_quality_rating`/`meta_messaging_limit`/`meta_quality_checked_at`: o que a Graph devolveu na última leitura (cache de 1 h; o webhook `phone_number_quality_update`/`business_capability_update` zera a hora para a próxima leitura ir à fonte). `fn_meta_contatos_abordados_24h(p_organization_id, p_desde)`, só `service_role`: contatos distintos com modelo de saída não falhado pelos números oficiais da organização desde `p_desde` — o freio do limite de 24 h da campanha. Baseline INSTALL/UPDATE idempotente.
-- 9804 — qualidade e limite do número oficial.
--
-- ═══ ROLLBACK ═══
-- `drop function if exists public.fn_meta_contatos_abordados_24h(uuid, timestamptz);` e
-- `alter table public.channel_sessions drop column if exists meta_quality_rating,
--   drop column if exists meta_messaging_limit, drop column if exists meta_quality_checked_at;`.
-- O app que lê as colunas (campanha e webhook da Meta) precisa voltar ANTES.

alter table public.channel_sessions add column if not exists meta_quality_rating text;
alter table public.channel_sessions add column if not exists meta_messaging_limit text;
alter table public.channel_sessions add column if not exists meta_quality_checked_at timestamptz;

comment on column public.channel_sessions.meta_quality_rating is
  'F3.2: quality_rating da Graph na última leitura (GREEN, YELLOW, RED…). Texto livre: valor novo não quebra.';
comment on column public.channel_sessions.meta_messaging_limit is
  'F3.2: whatsapp_business_manager_messaging_limit da Graph (TIER_250, TIER_1K…). Texto livre.';
comment on column public.channel_sessions.meta_quality_checked_at is
  'F3.2: quando a qualidade foi lida da Graph. Cache de 1 h; o webhook de qualidade zera para forçar nova leitura.';

create or replace function public.fn_meta_contatos_abordados_24h(p_organization_id uuid, p_desde timestamptz)
returns bigint
language sql
stable
security invoker
set search_path = public
as $$
  select count(distinct m.contact_id)
    from public.messages m
    join public.channel_sessions s
      on s.id = m.channel_session_id
     and s.organization_id = m.organization_id
   where m.organization_id = p_organization_id
     and m.direction = 'outbound'
     and m.sent_at >= p_desde
     and m.type = 'template'
     and m.status <> 'failed'
     and s.provider = 'meta_cloud'
$$;

comment on function public.fn_meta_contatos_abordados_24h(uuid, timestamptz) is
  'F3.2: contatos distintos abordados com modelo pelos números oficiais da organização desde p_desde. Freio do limite de 24 h da Meta.';

-- Doutrina 9: as duas origens de EXECUTE; authenticated também, pelo default ACL.
revoke execute on function public.fn_meta_contatos_abordados_24h(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.fn_meta_contatos_abordados_24h(uuid, timestamptz) to service_role;
