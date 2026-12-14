-- supabase/migrations/20261214160100_9719_titulo_e_descricao_do_evento_por_tipo.sql
--
-- 9719 (fork Scalium) — junta a 0660 e a 0661 do fork (título e descrição do evento por tipo,
-- e o modo do título), renumeradas na atualização para o original de 14/12/2026: os números
-- 0660/0661 colidem com migrations do original. Idempotente; o backfill do modo continua
-- guardado pelo 'if not exists' da coluna.


alter table public.calendar_event_types
  add column if not exists event_title_template text
  check (event_title_template is null or char_length(event_title_template) <= 200);

alter table public.calendar_event_types
  add column if not exists event_description_mode text not null default 'padrao'
  check (event_description_mode in ('padrao', 'modelo', 'ia'));

alter table public.calendar_event_types
  add column if not exists event_description_template text
  check (event_description_template is null or char_length(event_description_template) <= 2000);

comment on column public.calendar_event_types.event_title_template is
  'Modelo do título do evento, com {{tipo}}, {{nome}}, {{primeiro_nome}}, {{telefone}}. Nulo = título do sistema (Serviço - Cliente). Gravado no evento na hora de marcar; mudar o modelo não reescreve eventos existentes.';
comment on column public.calendar_event_types.event_description_mode is
  'Como a descrição do evento nasce: padrao (bloco do sistema), modelo (event_description_template) ou ia (a IA resume o pedido do cliente; sem resumo, vale o padrao).';
comment on column public.calendar_event_types.event_description_template is
  'Modelo da descrição do evento, usado quando event_description_mode = modelo. Mesmas variáveis do título; aceita várias linhas.';


do $$
begin
  if not exists (
    select 1
      from information_schema.columns
     where table_schema = 'public'
       and table_name = 'calendar_event_types'
       and column_name = 'event_title_mode'
  ) then
    alter table public.calendar_event_types
      add column event_title_mode text not null default 'padrao'
      check (event_title_mode in ('padrao', 'modelo', 'ia'));

    update public.calendar_event_types
       set event_title_mode = 'modelo'
     where event_title_template is not null;
  end if;
end
$$;

comment on column public.calendar_event_types.event_title_mode is
  'Como o título do evento nasce: padrao (Serviço - Cliente), modelo (event_title_template: texto fixo ou com variáveis) ou ia (a IA escreve o título ao marcar; sem título dela, vale o padrao).';
