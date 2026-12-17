-- manifest: **Fork Scalium. Ritmo por campanha (F3.1).** `campaigns.ritmo_por_minuto` (1 a 600; nulo = a rajada de sempre, 360/min — o interruptor para voltar atrás sem deploy), `campaigns.rajada_ate`/`rajada_dono` (a trava da rajada: uma rodada por vez dirige a campanha, por até 90 s, e só quem tomou devolve). `fn_tomar_rajada(p_campaign_id, p_dono, p_segundos)` toma a trava no relógio do BANCO, em compare-and-set; só `service_role`. Baseline INSTALL/UPDATE idempotente.
-- 9805 — ritmo por campanha e trava da rajada.
--
-- ═══ Por que o ritmo é da campanha ═══
--
-- A rápida mandava 360/min fixo (seis inícios por segundo). O dono decidiu
-- (14/12/2026) que a campanha diz o ritmo dela: 20/min por padrão no número
-- oficial, até 600/min. Nulo segue a rajada de sempre: é o interruptor para
-- voltar atrás sem deploy.
--
-- ═══ Por que a trava ═══
--
-- A rodada passa a durar até ~53 s mais o tempo limite do envio à Graph (15 s),
-- então duas rodadas podem se sobrepor. Sem trava, as duas dirigiriam a mesma
-- campanha e o ritmo dobraria. A trava é tomada no relógio do banco (um só
-- relógio para todas as rodadas), vence sozinha em 90 s se a rodada morrer, e é
-- devolvida só por quem a tomou.

alter table public.campaigns add column if not exists ritmo_por_minuto integer;
alter table public.campaigns add column if not exists rajada_ate timestamptz;
alter table public.campaigns add column if not exists rajada_dono uuid;

alter table public.campaigns drop constraint if exists campaigns_ritmo_por_minuto_check;
alter table public.campaigns
  add constraint campaigns_ritmo_por_minuto_check
  check (ritmo_por_minuto is null or ritmo_por_minuto between 1 and 600);

comment on column public.campaigns.ritmo_por_minuto is
  'F3.1: envios por minuto da campanha rápida (1 a 600). Nulo = rajada de sempre (360/min).';
comment on column public.campaigns.rajada_ate is
  'F3.1: até quando a rodada dona dirige a rajada desta campanha (trava de 90 s).';
comment on column public.campaigns.rajada_dono is
  'F3.1: a rodada que tomou a trava da rajada; só ela devolve.';

create or replace function public.fn_tomar_rajada(p_campaign_id uuid, p_dono uuid, p_segundos integer)
returns boolean
language sql
volatile
security invoker
set search_path = public
as $$
  with tomada as (
    update public.campaigns
       set rajada_ate = now() + make_interval(secs => greatest(1, least(p_segundos, 300))),
           rajada_dono = p_dono
     where id = p_campaign_id
       and (rajada_ate is null or rajada_ate < now() or rajada_dono = p_dono)
    returning 1
  )
  select exists (select 1 from tomada);
$$;

comment on function public.fn_tomar_rajada(uuid, uuid, integer) is
  'F3.1: toma a trava da rajada da campanha no relógio do banco (compare-and-set). true = tomou.';

-- Doutrina 9: as duas origens de EXECUTE; authenticated também, pelo default ACL.
revoke execute on function public.fn_tomar_rajada(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.fn_tomar_rajada(uuid, uuid, integer) to service_role;
