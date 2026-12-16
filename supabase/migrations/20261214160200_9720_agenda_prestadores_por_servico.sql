-- supabase/migrations/20261214160200_9720_agenda_prestadores_por_servico.sql
--
-- 9720 (fork Scalium) — era a 0662 do fork, renumerada na atualização para o original de
-- 14/12/2026. Decisão do dono (14/12): a tabela nossa FICA. O original tem
-- calendar_service_professionals, mas só a lê para tipo de SERVIÇO; o agendamento da IA em tipo
-- comum (André/Scalium, barbearia) depende desta. Idempotente.
-- Um serviço (tipo de agendamento) pode ser feito por VÁRIOS prestadores, e cada prestador faz um
-- subconjunto configurável de serviços. Antes: um único `default_owner_user_id` por tipo.
-- Aditiva: o código antigo ignora a tabela; `default_owner_user_id` segue sendo o padrão da marcação.

-- Alvo da chave composta: o tipo só pode ser vinculado dentro da PRÓPRIA organização.
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'calendar_event_types_id_organization_id_key'
       and conrelid = 'public.calendar_event_types'::regclass
  ) then
    alter table public.calendar_event_types
      add constraint calendar_event_types_id_organization_id_key unique (id, organization_id);
  end if;
end
$$;

create table if not exists public.calendar_event_type_owners (
  organization_id uuid not null,
  event_type_id uuid not null,
  user_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (event_type_id, user_id),
  constraint calendar_event_type_owners_tipo_fk
    foreign key (event_type_id, organization_id)
    references public.calendar_event_types (id, organization_id) on delete cascade,
  constraint calendar_event_type_owners_membro_fk
    foreign key (user_id, organization_id)
    references public.user_organizations (user_id, organization_id) on delete cascade
);

create index if not exists calendar_event_type_owners_org_user_idx
  on public.calendar_event_type_owners (organization_id, user_id);

alter table public.calendar_event_type_owners enable row level security;
drop policy if exists calendar_event_type_owners_select on public.calendar_event_type_owners;
create policy calendar_event_type_owners_select on public.calendar_event_type_owners
  for select using (
    (organization_id in (select public.fn_user_org_ids())) or public.fn_is_platform_admin()
  );
drop policy if exists calendar_event_type_owners_write on public.calendar_event_type_owners;
create policy calendar_event_type_owners_write on public.calendar_event_type_owners
  using (
    public.fn_is_platform_admin_full()
    or ((organization_id in (select public.fn_user_org_ids()))
        and public.fn_role_at_least(organization_id, 'manager'))
  )
  with check (
    public.fn_is_platform_admin_full()
    or ((organization_id in (select public.fn_user_org_ids()))
        and public.fn_role_at_least(organization_id, 'manager'))
  );
revoke all on public.calendar_event_type_owners from public, anon;
-- Privilégio explícito, do tamanho do uso (a RLS pede ler a todo membro e escrever a manager+):
-- depois do corte da Supabase de 30/10/2026 a tabela nasce sem nenhum, e a Data API responde 42501.
grant select, insert, update, delete on public.calendar_event_type_owners to authenticated;
grant all on public.calendar_event_type_owners to service_role;

-- Travas do modo somente leitura do suporte: o bloco da 0274 só cobre as tabelas que existiam
-- ANTES dele; toda tabela criada depois chama a função, senão uma aplicação do baseline
-- difere de duas.
do $f$ begin perform public.fn_aplicar_travas_de_suporte(); end $f$;

-- Backfill só quando a função NASCE neste banco (tabela vazia): o responsável que já existia vira o
-- primeiro prestador. Com vínculos gravados, tipo sem lista quer dizer "qualquer um da equipe", e
-- reaplicar o baseline não pode fechá-lo nem ressuscitar quem alguém tirou.
do $backfill_prestadores$ begin
  if not exists (select 1 from public.calendar_event_type_owners) then
    insert into public.calendar_event_type_owners (organization_id, event_type_id, user_id)
    select t.organization_id, t.id, t.default_owner_user_id
      from public.calendar_event_types t
     where t.default_owner_user_id is not null
       and exists (select 1 from public.user_organizations m
                    where m.user_id = t.default_owner_user_id and m.organization_id = t.organization_id)
    on conflict do nothing;
  end if;
end $backfill_prestadores$;

comment on table public.calendar_event_type_owners is
  'Quem faz cada serviço (tipo de agendamento). Elegíveis = esta tabela; default_owner_user_id é o padrão da marcação sem escolha e pertence sempre ao conjunto.';
