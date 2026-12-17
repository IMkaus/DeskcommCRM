-- manifest: **Fork Scalium. Custo da Meta para o super-admin (F3.6).** `messages.pricing_type`/`pricing_category`, gravadas uma vez a partir de `statuses[].pricing` (a guarda é a leitura prévia da rota, não um `where`). `platform_meta_precos` (preço por categoria, país e vigência, em micros), de plataforma: RLS ligada, sem policy, `revoke all` de public/anon/authenticated. `fn_custo_meta_por_dia(p_de, p_ate)`, só `service_role`: mensagens com pricing por organização, número, dia de São Paulo, categoria e país (`BR` pelo prefixo 55, o resto `*`), com o preço vigente naquele dia — nulo quando não há preço cadastrado, nunca zero. Baseline INSTALL/UPDATE idempotente.
-- 9803 — custo da Meta para o super-admin.
--
-- ═══ ROLLBACK ═══
-- `drop function if exists public.fn_custo_meta_por_dia(date, date);`,
-- `drop table if exists public.platform_meta_precos;`,
-- `drop index if exists public.idx_messages_meta_cobranca;` e
-- `alter table public.messages drop column if exists pricing_type, drop column if exists pricing_category;`.
-- O app que lê `pricing_type` (rota do webhook da Meta) precisa voltar ANTES das colunas.
--
-- O cliente nunca vê dinheiro da Meta: nada aqui é alcançável por anon nem por
-- authenticated, e a tela é `/admin/meta/custos`, atrás de `requirePlatformAdmin`.

alter table public.messages add column if not exists pricing_type text;
alter table public.messages add column if not exists pricing_category text;

comment on column public.messages.pricing_type is
  'F3.6: statuses[].pricing.type da Meta, gravado uma vez (regular = cobrada). Só o super-admin lê custo.';
comment on column public.messages.pricing_category is
  'F3.6: statuses[].pricing.category da Meta (marketing, utility, authentication, service…), gravado uma vez.';

-- A pergunta da tela de custos: mensagens com pricing num intervalo de envio.
create index if not exists idx_messages_meta_cobranca
  on public.messages (sent_at)
  where pricing_type is not null;

create table if not exists public.platform_meta_precos (
  id uuid primary key default gen_random_uuid(),
  categoria text not null,
  pais text not null default '*',
  moeda text not null default 'USD',
  preco_micros bigint not null,
  vigente_desde date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint platform_meta_precos_categoria_check check (btrim(categoria) <> ''),
  constraint platform_meta_precos_pais_check check (pais = '*' or pais ~ '^[A-Z]{2}$'),
  constraint platform_meta_precos_moeda_check check (moeda ~ '^[A-Z]{3}$'),
  constraint platform_meta_precos_preco_check check (preco_micros >= 0),
  constraint platform_meta_precos_unico unique (categoria, pais, vigente_desde)
);

comment on table public.platform_meta_precos is
  'F3.6: preço da Meta por mensagem, por categoria, país (* = demais) e vigência, digitado pelo super-admin. Nasce vazia. De plataforma: sem organization_id, sem policy, só service_role.';

alter table public.platform_meta_precos enable row level security;
revoke all on table public.platform_meta_precos from public, anon, authenticated;
grant select, insert, update, delete on table public.platform_meta_precos to service_role;

create or replace function public.fn_custo_meta_por_dia(p_de date, p_ate date)
returns table (
  organization_id uuid,
  channel_session_id uuid,
  dia date,
  categoria text,
  pais text,
  mensagens bigint,
  cobradas bigint,
  preco_micros bigint,
  moeda text
)
language sql
stable
security invoker
set search_path = public
as $$
  with mensagens as (
    select m.organization_id,
           m.channel_session_id,
           (m.sent_at at time zone 'America/Sao_Paulo')::date as dia,
           m.pricing_category as categoria,
           case when regexp_replace(coalesce(c.phone_number, ''), '\D', '', 'g') like '55%'
                then 'BR' else '*' end as pais,
           m.pricing_type = 'regular' as cobrada
      from public.messages m
      left join public.contacts c
        on c.id = m.contact_id
       and c.organization_id = m.organization_id
     where m.pricing_type is not null
       and m.sent_at >= (p_de::timestamp at time zone 'America/Sao_Paulo')
       and m.sent_at < ((p_ate + 1)::timestamp at time zone 'America/Sao_Paulo')
  ),
  agrupadas as (
    select x.organization_id, x.channel_session_id, x.dia, x.categoria, x.pais,
           count(*) as mensagens,
           count(*) filter (where x.cobrada) as cobradas
      from mensagens x
     group by x.organization_id, x.channel_session_id, x.dia, x.categoria, x.pais
  )
  select a.organization_id, a.channel_session_id, a.dia, a.categoria, a.pais,
         a.mensagens, a.cobradas, p.preco_micros, p.moeda
    from agrupadas a
    left join lateral (
      select pr.preco_micros, pr.moeda
        from public.platform_meta_precos pr
       where pr.categoria = a.categoria
         and pr.pais in (a.pais, '*')
         and pr.vigente_desde <= a.dia
       order by (pr.pais = a.pais) desc, pr.vigente_desde desc
       limit 1
    ) p on true
$$;

comment on function public.fn_custo_meta_por_dia(date, date) is
  'F3.6: mensagens com pricing da Meta por organização, número, dia de São Paulo, categoria e país, com o preço vigente no dia (nulo = sem preço cadastrado). Só service_role: o cliente nunca vê dinheiro da Meta.';

-- Doutrina 9: as duas origens de EXECUTE; authenticated também, pelo default ACL.
revoke execute on function public.fn_custo_meta_por_dia(date, date) from public, anon, authenticated;
grant execute on function public.fn_custo_meta_por_dia(date, date) to service_role;
