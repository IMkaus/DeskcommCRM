-- manifest: **Fork Scalium. Objetivo da campanha para o agente (F4.2).** `campaigns.objetivo_para_agente text` (até 500 caracteres; nulo = sem objetivo). Quando o atendimento corrente foi aberto pela mensagem da campanha, o contexto do agente ganha `Esta conversa começou pela campanha "<nome>". Objetivo: <objetivo>.` Só coluna nova, nula, com CHECK de tamanho: nenhum dado existente a corrigir. Baseline INSTALL/UPDATE idempotente.
-- 9806 — objetivo da campanha, lido pelo agente.
--
-- A campanha sabe por que abordou a pessoa ("agendar a avaliação", "recuperar
-- o carrinho"); o agente que atende a resposta não sabia. O texto é da empresa
-- e entra no contexto como DADO, nunca como instrução de sistema.

alter table public.campaigns add column if not exists objetivo_para_agente text;

alter table public.campaigns drop constraint if exists campaigns_objetivo_para_agente_check;
alter table public.campaigns
  add constraint campaigns_objetivo_para_agente_check
  check (objetivo_para_agente is null or char_length(objetivo_para_agente) <= 500);

comment on column public.campaigns.objetivo_para_agente is
  'F4.2: o que a campanha quer da conversa, para o agente que atende a resposta (até 500). Nulo = sem objetivo.';
