-- manifest: **Fork Scalium. Vendas da campanha (F3.5).** `campaigns.atribuicao_dias` (1–30, padrão 7) e `fn_vendas_da_campanha(p_organization_id, p_campaign_id)`, `security invoker`: negócio `won` do mesmo contato fechado em `[sent_at, sent_at + atribuicao_dias)`, sem envio não falhado de outra campanha ao contato entre o envio e o fechamento (último toque). Devolve por moeda as vendas e o valor de quem respondeu antes de fechar e de quem não respondeu. Invoker de propósito: cada papel soma só os negócios que a RLS de `crm_leads` lhe mostra. Baseline INSTALL/UPDATE idempotente.
-- 9802 — vendas da campanha.
--
-- ═══ ROLLBACK ═══
-- `drop function if exists public.fn_vendas_da_campanha(uuid, uuid);` e
-- `alter table public.campaigns drop column if exists atribuicao_dias;` (a
-- constraint cai com a coluna). Nada mais depende delas no banco; o app que as
-- lê precisa voltar junto.

alter table public.campaigns add column if not exists atribuicao_dias integer not null default 7;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'campaigns_atribuicao_dias_check'
       and conrelid = 'public.campaigns'::regclass
  ) then
    alter table public.campaigns
      add constraint campaigns_atribuicao_dias_check check (atribuicao_dias between 1 and 30);
  end if;
end $$;

comment on column public.campaigns.atribuicao_dias is
  'Por quantos dias depois do envio um negócio ganho do mesmo contato conta como venda desta campanha (F3.5). Diferente de settings.campanhas.atribuicao_horas, que é a janela de RESPOSTA.';

-- A organização entra como parâmetro porque o Bearer chega com o client de
-- serviço (rolbypassrls): sem ela, um id de campanha de outra organização seria
-- somado. Com cookie, a RLS de cada tabela lida corta o resto.
create or replace function public.fn_vendas_da_campanha(p_organization_id uuid, p_campaign_id uuid)
returns table (
  currency text,
  vendas_com_resposta bigint,
  valor_com_resposta_cents bigint,
  vendas_sem_resposta bigint,
  valor_sem_resposta_cents bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  with campanha as (
    select c.id, c.organization_id, c.atribuicao_dias
      from public.campaigns c
     where c.id = p_campaign_id
       and c.organization_id = p_organization_id
  ),
  -- Um destinatário por contato e campanha (`campaign_recipients_contato_unico`):
  -- cada negócio casa no máximo com UM envio desta campanha, e o último toque é
  -- um `not exists` — nenhum dos dois multiplica linha.
  atribuidas as (
    select l.currency,
           coalesce(l.value_cents, 0) as valor,
           (r.replied_at is not null and r.replied_at < l.closed_at) as respondeu
      from campanha c
      join public.campaign_recipients r
        on r.campaign_id = c.id
       and r.organization_id = c.organization_id
      join public.crm_leads l
        on l.organization_id = c.organization_id
       and l.contact_id = r.contact_id
       and l.status = 'won'
       and l.closed_at >= r.sent_at
       and l.closed_at < r.sent_at + make_interval(days => c.atribuicao_dias)
     where r.sent_at is not null
       and r.status <> 'failed'
       and not exists (
             select 1
               from public.campaign_recipients o
              where o.organization_id = c.organization_id
                and o.contact_id = r.contact_id
                and o.campaign_id <> c.id
                and o.sent_at is not null
                and o.status <> 'failed'
                and o.sent_at > r.sent_at
                and o.sent_at < l.closed_at
           )
  )
  select a.currency,
         count(*) filter (where a.respondeu),
         coalesce(sum(a.valor) filter (where a.respondeu), 0)::bigint,
         count(*) filter (where not a.respondeu),
         coalesce(sum(a.valor) filter (where not a.respondeu), 0)::bigint
    from atribuidas a
   group by a.currency
$$;

comment on function public.fn_vendas_da_campanha(uuid, uuid) is
  'F3.5: vendas atribuídas à campanha por último toque, por moeda, separadas entre quem respondeu antes de fechar e quem não respondeu. security invoker: cada papel soma só os negócios que enxerga.';

-- Doutrina 9: as duas origens de EXECUTE.
revoke execute on function public.fn_vendas_da_campanha(uuid, uuid) from public, anon;
grant execute on function public.fn_vendas_da_campanha(uuid, uuid) to authenticated, service_role;
