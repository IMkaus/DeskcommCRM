-- manifest: **Fork Scalium. O nome do modelo como foi digitado.** `meta_templates.display_name text` (até 200 caracteres; nulo = modelo criado fora do CRM ou antes desta versão, e a tela mostra o nome técnico legível). A Meta só aceita minúsculas sem acento; "Confirmação de consulta" voltava como "Confirmacao de consulta". Só coluna nova, nula, com CHECK de tamanho: nenhum dado existente a corrigir. Baseline INSTALL/UPDATE idempotente.
-- 9807 — o nome do modelo como a pessoa digitou.
--
-- `name` é o identificador na Meta (minúsculas, sem acento, `_`). O que a pessoa
-- escreveu fica aqui, só para a tela: nenhum envio usa esta coluna.

alter table public.meta_templates add column if not exists display_name text;

alter table public.meta_templates drop constraint if exists meta_templates_display_name_check;
alter table public.meta_templates
  add constraint meta_templates_display_name_check
  check (display_name is null or char_length(display_name) between 1 and 200);

comment on column public.meta_templates.display_name is
  'O nome do modelo como foi digitado no CRM (até 200), só para a tela. Nulo = mostrar `name` em formato legível.';
