-- supabase/migrations/20261214160400_9722_isolamento_que_falta_em_banco_atualizado.sql
--
-- 9722 (fork Scalium) — isolamento por organização que falta num banco que veio ATUALIZANDO.
--
-- fn_proteger_tabelas_de_organizacao só age em tabela com RLS DESLIGADA. Num banco que veio
-- atualizando, a RLS destas tabelas foi ligada antes (varredura do suporte, 0274) e elas ficaram só
-- com as policies restritivas do suporte: o cliente do usuário lê vazio, sem erro (Memória da IA,
-- painel de retenção, avisos do quadro, uso de IA).
--
-- Lista EXATA, medida duas vezes: no ensaio de 01/12/2026 (1.129) e de novo em 15/12/2026 contra o
-- original de 14/12 — produção tinha 49 tabelas de organização sem policy permissiva; destas, 29 são
-- as que uma instalação nova protege só com tenant_isolation_<t>_all. As outras 20 são server-only
-- de propósito também na instalação nova (credencial, OAuth, anúncios, prospecção) e NÃO entram.
-- before_send_traces, flywheel_judge_verdicts e llm_calls ficam de fora: a atualização já lhes dá
-- uma policy de leitura (_select), e a instalação nova tem as duas.
--
-- Nunca generalizar. Idempotente: só age em tabela que existe, tem RLS e continua sem nenhuma
-- policy permissiva — numa instalação nova é no-op.
do $$
declare t text;
begin
  foreach t in array array[
    'agent_inbox_items', 'channel_knobs', 'channel_session_health', 'cron_jobs',
    'disclosure_template_pointers', 'disclosure_template_versions',
    'flywheel_distiller_proposals', 'job_queue', 'judge_alignment_pool', 'lead_checkpoints',
    'lead_notes', 'lead_state', 'lead_state_transitions', 'metrics', 'org_memory_entries',
    'org_memory_pointers', 'org_memory_versions', 'outbound_copies', 'pacing_ledger',
    'playbook_pointers', 'playbook_versions', 'promise_table_pointers',
    'promise_table_versions', 'reentry_knob_pointers', 'reentry_knob_versions',
    'reentry_template_pointers', 'reentry_template_versions', 'send_ledger',
    'skill_activations'
  ] loop
    if exists (select 1 from pg_class c
                where c.relnamespace = 'public'::regnamespace and c.relname = t
                  and c.relkind = 'r' and c.relrowsecurity)
       and not exists (select 1 from pg_policy p
                        join pg_class c on c.oid = p.polrelid
                       where c.relnamespace = 'public'::regnamespace and c.relname = t
                         and p.polpermissive) then
      execute format(
        'create policy tenant_isolation_%s_all on public.%I for all
           using (organization_id in (select * from public.fn_user_org_ids()))
           with check (organization_id in (select * from public.fn_user_org_ids()))',
        t, t);
    end if;
  end loop;
end $$;
