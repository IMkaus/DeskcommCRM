-- supabase/migrations/20261214160300_9721_intervalo_aleatorio_da_campanha.sql
--
-- 9721 (fork Scalium) — era a 0663 do fork, renumerada na atualização para o original de
-- 14/12/2026 (0663 colide no original). Idempotente.
-- 0663 — intervalo ALEATÓRIO entre envios da campanha.
--
-- `intervalo_segundos` passa a ser o MÍNIMO quando `intervalo_max_segundos`
-- está preenchido: a espera de cada lacuna é sorteada em [mínimo, máximo]
-- (`lib/campanhas/ritmo.ts`, `intervaloDaVez`). Ritmo irregular é o que o
-- WhatsApp menos associa a disparo automático. Nulo = intervalo fixo, como antes.
--
-- Aditiva: o código antigo ignora a coluna. Idempotente: add column if not
-- exists + drop/add da constraint (add constraint não é idempotente).

alter table public.campaigns
  add column if not exists intervalo_max_segundos integer;

alter table public.campaigns
  drop constraint if exists campaigns_intervalo_max_check;
alter table public.campaigns
  add constraint campaigns_intervalo_max_check check (
    intervalo_max_segundos is null
    or (intervalo_segundos is not null
        and intervalo_max_segundos between intervalo_segundos and 86400)
  );

comment on column public.campaigns.intervalo_max_segundos is
  'Teto da faixa aleatória do intervalo entre envios; com ele, intervalo_segundos é o mínimo. Nulo = intervalo fixo.';
