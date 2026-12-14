-- supabase/migrations/20261214160000_9718_agenda_sem_sobreposicao_v2.sql
--
-- 9718 (fork Scalium) — era a 9594 da branch integra/upstream-1.129; renumerada na
-- atualização do fork para o original de 14/12/2026 (o original já passou de 9717).
--
-- A agenda não aceita dois compromissos INDIVIDUAIS ao mesmo tempo para o mesmo
-- atendente, e deixa de fora a turma e o bloqueio da agenda por serviço.
--
-- Origem: a 0659 do fork Scalium (13/10/2026) criou `calendar_appointments_sem_sobreposicao`
-- cobrindo TODO compromisso com dono. A agenda por serviço do principal trouxe depois duas
-- linhas que, por desenho, dividem o horário do mesmo profissional:
--   - a turma (`service_booking_mode` = `collective_limited`/`collective_unlimited`): cada
--     participante é uma linha, todas no mesmo horário e com o mesmo dono;
--   - o bloqueio (`service_block = true`): a projeção do bloqueio na agenda.
-- Com a regra antiga, o segundo participante de uma turma recebia 23P01.
--
-- O que muda: a regra passa a valer só para a linha individual que não é bloqueio. Individual
-- contra turma do mesmo profissional continua recusado, mas por quem já cuida disso no
-- principal: `fn_calendar_service_appointment_guard` (erro `professional_unavailable`).
--
-- Por que a regra continua existindo: a guarda do principal só recusa sobreposição quando uma
-- das duas linhas é de serviço. Dois compromissos comuns do mesmo atendente no mesmo intervalo
-- entram — e o fork decidiu em 13/10/2026 que nenhum atendente tem dois compromissos ao mesmo
-- tempo.
--
-- Recria a regra só quando a definição em vigor é diferente da esperada (não cita
-- `service_booking_mode`). A troca (drop + add) acontece dentro do mesmo bloco, atômica.
--
-- AUTO-CURATIVA, como a 0659: com sobreposição já gravada, ou sem `btree_gist`, sai um aviso e
-- a regra não é criada; o `update.sh` de um clone não quebra. Sem as colunas da agenda por
-- serviço (banco anterior a ela), também só avisa.
--
-- Idempotente e portável em psql puro: sem BEGIN/COMMIT, sem tabela temporária.

do $$
declare
  def_atual text;
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'calendar_appointments'
                    and column_name = 'service_block')
     or not exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'calendar_appointments'
                       and column_name = 'service_booking_mode') then
    raise warning 'calendar_appointments_sem_sobreposicao (v2) NAO foi aplicada: faltam as colunas service_block/service_booking_mode da agenda por servico.';
    return;
  end if;

  select pg_get_constraintdef(c.oid) into def_atual
    from pg_constraint c
   where c.conname = 'calendar_appointments_sem_sobreposicao'
     and c.conrelid = 'public.calendar_appointments'::regclass;

  if def_atual is not null and def_atual like '%service_booking_mode%' then
    return;
  end if;

  if exists (
    select 1
      from public.calendar_appointments a
      join public.calendar_appointments b
        on a.organization_id = b.organization_id
       and a.owner_user_id   = b.owner_user_id
       and a.id < b.id
     where a.owner_user_id is not null
       and a.status not in ('cancelled', 'no_show')
       and b.status not in ('cancelled', 'no_show')
       and not a.service_block and not b.service_block
       and coalesce(a.service_booking_mode, 'individual') = 'individual'
       and coalesce(b.service_booking_mode, 'individual') = 'individual'
       and tstzrange(a.starts_at, a.ends_at, '[)') && tstzrange(b.starts_at, b.ends_at, '[)')
  ) then
    raise warning 'calendar_appointments_sem_sobreposicao NAO foi criada: ja existem compromissos individuais sobrepostos do mesmo atendente. Cancele ou remarque um de cada par e rode a atualizacao de novo.';
    return;
  end if;

  begin
    create schema if not exists extensions;
    create extension if not exists btree_gist with schema extensions;
  exception when others then
    raise warning 'calendar_appointments_sem_sobreposicao NAO foi criada: a extensao btree_gist nao pode ser criada (%). A agenda segue protegida pela conferencia da aplicacao, pelo indice de mesmo inicio (calendar_appointments_sem_duplicata_idx) e pela guarda da agenda por servico.', sqlerrm;
    return;
  end;

  if def_atual is not null then
    alter table public.calendar_appointments drop constraint calendar_appointments_sem_sobreposicao;
  end if;

  -- Duas aplicações simultâneas: quem chega segundo ao `add constraint` já criado segue. A
  -- restrição de exclusão é sustentada por um índice, então repetir dá 42P07 (duplicate_table),
  -- não 42710 (duplicate_object); pegamos os dois (medido na 0659).
  begin
    alter table public.calendar_appointments
      add constraint calendar_appointments_sem_sobreposicao
      exclude using gist (
        organization_id with =,
        owner_user_id with =,
        tstzrange(starts_at, ends_at, '[)') with &&
      )
      where (owner_user_id is not null
             and status not in ('cancelled', 'no_show')
             and not service_block
             and coalesce(service_booking_mode, 'individual') = 'individual');
  exception when duplicate_object or duplicate_table then
    null;
  end;
end
$$;
