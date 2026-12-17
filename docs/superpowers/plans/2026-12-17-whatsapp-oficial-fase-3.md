# Plano — WhatsApp oficial, Fase 3 (campanha)

> Spec: `docs/specs/whatsapp-oficial-templates-campanhas.md` §4 (v6, aprovada pelo dono em 14/12).
> Critérios: `docs/superpowers/plans/2026-12-14-whatsapp-oficial.features.json` (F3.1–F3.7).
> Nível L3 (schema, fila, envio, dinheiro). TDD estrito; `pnpm test:db` nos arquivos tocados;
> reviewer + silent-failure-hunter no fim da fase; ui-reviewer nas telas (F3.4, F3.5, F3.6).
> Branch `feat/meta-oficial-dez`, worktree `C:/CRM-Scalium-meta-dez`.

## Estado de partida (medido em 17/12, HEAD 28c61a8192)

- **F3.7 feita** (50b1837d37): 80007 em `ehLimiteDeVelocidade` e na tabela de frases; teste ao lado do
  130429 em `lib/campanhas/pausa-na-recusa-do-modelo.test.ts`; sabotagem 2 falhas.
- Rajada: `lib/campanhas/rajada.ts` — lotes FECHADOS, 4 em voo, 167 ms entre inícios (360/min fixo),
  prazo 38 s; o agendador corta a rota em 45 s (`docker/scheduler/entrypoint.sh:75-77`).
  `aindaEmAndamento` relido a cada lote (`rodada.ts:537`). Reserva por destinatário em CAS
  (`rodada.ts:1051`). Nenhuma janela deslizante, nenhuma trava por campanha.
- Ack: última `fn_campanha_sincroniza_ack` em `baseline.sql:55053-55104`, casa só por
  `r.message_id = new.id`; gatilho `after update of status, delivered_at, read_at` em `messages`.
- Status da Meta: `lib/channels/meta/webhook.ts:618-640` não lê `pricing`;
  `lib/channels/meta/status-update.ts` aplica.
- Qualidade: `quality_rating` já é lido na validação de credencial (`validate-credentials.ts`), nunca
  `messaging_limit`.
- Venda: `crm_leads` (status won, `closed_at`, `value_cents`, `currency`, `contact_id`).
- Admin de plataforma: `requirePlatformAdmin` (`lib/auth/requirePlatformAdmin.ts:42`), menu em
  `lib/admin/navegacao.ts`, exemplo `app/admin/(protected)/meta/page.tsx`.
- Telas: criação `app/app/campaigns/new/_client.tsx` + `app/app/campaigns/_components/`
  (`VelocidadeDaCampanha.tsx`); detalhe `app/app/campaigns/[id]/_client.tsx` (progresso em %,
  `lib/campanhas/metricas.ts:91`). Não há estimativa de término.
- Migrations: maior número `9800`. Esta fase usa **9801–9805**, cada uma com arquivo em
  `supabase/migrations/`, apêndice idempotente no `baseline.sql` e linha no `MANIFEST.md`.

## Ordem e por quê

Do menor e independente ao maior: cada item fecha com teste visto antes do próximo.

| # | Item | Migration | Depende de |
|---|---|---|---|
| 1 | F3.3 ack antes do `message_id` | 9801 | — |
| 2 | F3.4 tempo estimado (função pura + telas) | — | — (recebe limite como entrada) |
| 3 | F3.5 vendas da campanha | 9802 | — |
| 4 | F3.6 custo da Meta para o super-admin | 9803 | — |
| 5 | F3.2 qualidade e limite do número | 9804 | — |
| 6 | F3.1 ritmo por campanha até 600/min | 9805 | 5 (freio do limite na fase sequencial) |

## 1. F3.3 — entregue e lida nunca se perdem (9801)

**Defeito:** a rodada grava `campaign_recipients.message_id` DEPOIS do envio; o ack da Meta pode
chegar antes (webhook rápido), o gatilho não acha o destinatário e o `delivered`/`read` se perde.

1. **Teste de banco vermelho** `tests/invariants/ack-antes-do-message-id.test.ts`, com o gatilho real:
   - mensagem `type='template'`, `external_id` preenchido, `metadata.campaign_recipient_id = r.id`,
     destinatário com `message_id` nulo → update `status='delivered'` → destinatário `delivered`;
   - depois a rodada grava `message_id` (com o status já adiantado) e não regride o status;
   - sem `external_id` (recusa síncrona, `failed`) → NÃO casa (o 130429/80007 devolve à fila);
   - `type='text'` → não casa; uuid malformado no metadata → gatilho não lança;
   - outra organização com o mesmo `campaign_recipient_id` → não casa (isolamento);
   - 130429 e 80007 devolvem à fila com o gatilho real (a rodada, não o gatilho).
2. **Migration 9801** `fn_campanha_sincroniza_ack`: `where r.message_id = new.id or (r.message_id is null
   and new.external_id is not null and new.type = 'template' and r.organization_id = new.organization_id
   and r.id = <uuid seguro de new.metadata->>'campaign_recipient_id'>)`. O cast seguro é por regex antes de
   `::uuid` (malformado vira nulo). Mantém `security definer`, `search_path`, revoke/grant.
3. **Rodada:** no sucesso, grava `message_id`, limpa `last_error_*` e não rebaixa status adiantado
   (`status = case when status in ('delivered','read','replied') then status else 'sent' end`).
   Teste unitário em `lib/campanhas/` com o banco dublado.
4. **Handler:** `metadata.campaign_recipient_id` descartado só quando o ator é `user`, `api_token` ou
   `ai_agent` (a campanha usa o mesmo campo). Teste: token que forja o campo não casa ninguém.
5. Baseline (apêndice, `create or replace`), MANIFEST, `pnpm test:db` no invariante + o existente
   `ack-da-api-oficial-alcanca-o-destinatario.test.ts`.

## 2. F3.4 — tempo estimado antes e durante

1. **Testes vermelhos** `lib/campanhas/estimativa.test.ts` para
   `estimarTermino({ restantes, ritmoPorMinuto, intervalo?, limite24h, usados24h, janela, fuso, agora })`:
   ritmo fixo; ritmo medido (últimos 10 min com ≥20 envios, senão o configurado); noite (fora da janela
   soma até a próxima abertura); limite de 24 h alcançado → `aguardando_limite`; QR com intervalo
   aleatório (usa a média de mín e máx); lista vazia → nada a estimar. Saída estruturada
   (`{ tipo, minutos, terminaEm }`), sem frase: a frase é da tela, por `t()`.
2. Função pura em `lib/campanhas/estimativa.ts`.
3. **Telas:** confirmação de disparo (texto da spec: "Vão sair N mensagens de Marketing. A Meta cobra
   cada mensagem direto no cartão cadastrado na conta do WhatsApp", link da tabela da Meta, sem valor)
   e card da campanha rodando ("Leva cerca de…", "Faltam X de Y", "Aguardando o limite diário da
   Meta", "Fora do horário de envio"). Teste de componente para cada frase; pt/es/en.
4. Prova pela tela (Playwright) na bancada, com campanha semeada.

## 3. F3.5 — vendas da campanha (9802)

1. **Teste de banco vermelho** `tests/invariants/vendas-da-campanha.test.ts`: dentro, fora e na borda
   da janela (`closed_at = sent_at + N×24h` conta; um segundo depois não); último toque (envio de outra
   campanha entre o envio e o fechamento tira a venda desta); sem valor (conta a venda, soma 0); duas
   moedas (linhas separadas); respondeu × não respondeu; o mesmo negócio nunca conta duas vezes; duas
   organizações (a função `security invoker` com o JWT de uma não vê a outra).
2. **Migration 9802:** `campaigns.atribuicao_dias integer not null default 7 check (between 1 and 30)`;
   `fn_vendas_da_campanha(p_campaign_id uuid)` `security invoker`, `stable`; revoke de `public, anon`,
   grant a `authenticated`.
3. API: `GET /api/v1/campaigns/[id]/vendas` (cookie; `ok()`/`fail()`; Zod no id). Campo
   `atribuicao_dias` na edição da campanha (1–30).
4. Tela "Vendas" no detalhe: as duas contagens separadas + a frase da janela. Teste de componente.

## 4. F3.6 — custo da Meta para o super-admin (9803)

1. **Testes vermelhos:** parser de status lê `pricing` (`{ billable, pricing_model, category, type }`)
   em `sent` e `delivered`; gravação **uma vez** (`pricing_type is null` no where); categoria sem preço
   aparece como "sem preço cadastrado", nunca 0; `fn_custo_meta_por_dia` só `service_role`;
   `platform_meta_precos` com RLS ligada sem policy e sem grant a `anon`/`authenticated` (teste de banco).
2. **Migration 9803:** `messages.pricing_type text`, `messages.pricing_category text`;
   `platform_meta_precos (id, categoria, pais, moeda, preco_micros bigint, vigente_desde date)`;
   `fn_custo_meta_por_dia(p_de date, p_ate date)` (dia de São Paulo; país `BR` pelo prefixo 55, resto `*`).
3. `/admin/meta/custos` com `requirePlatformAdmin` (admin de organização → 403/redirect, teste de rota),
   porta em `lib/admin/navegacao.ts`; total do período, por empresa, por categoria, tabela de preços
   editável (escrita com `requirePlatformAdminEscrita`, audit). Rótulo "estimativa".
4. Varredura: nenhuma tela de `/app` mostra dinheiro da Meta (teste que procura `preco_micros`/
   `pricing_` fora de `app/admin` e `lib/admin`).

## 5. F3.2 — qualidade e limite do número (9804)

1. **Testes vermelhos** `lib/campanhas/qualidade-do-numero.test.ts`: `conferirQualidade` com cache de
   1 h; RED sai do rodízio; todos RED → 409 `qualidade_do_numero_baixa` em iniciar/retomar e `paused`
   com aviso na agendada (`promoverAgendadas`); YELLOW envia e avisa; desconhecida/rede fora envia e diz
   "qualidade ainda não classificada"; leitor tolera campo ausente e valor novo sem lançar.
   Freio de 24 h: `usados24h` = contatos distintos com `type='template'` de saída não falhada pelos
   números `meta_cloud` da organização em 24 h; limite conhecido alcançado → `ritmo:limite_meta`
   (espera sem pausar); desconhecido → 250 e a tela diz que ainda não foi lido. Contador compartilhado
   pelas campanhas da organização na rodada.
2. **Migration 9804:** `channel_sessions.meta_quality_rating text`, `meta_messaging_limit text`,
   `meta_quality_checked_at timestamptz`.
3. Webhook `phone_number_quality_update` / `business_capability_update` zeram
   `meta_quality_checked_at` (teste no parser + aplicação, isolamento pelo token do caminho).
4. Tela: selo da qualidade e do limite na campanha e na conexão.

## 6. F3.1 — ritmo por campanha até 600/min (9805)

1. **Testes vermelhos** em `lib/campanhas/rajada.test.ts` (relógio dublado): janela deslizante —
   um início a cada `60/ritmo` s sem esperar o lote; `aindaEmAndamento` antes de cada início (pausar a
   20/min deixa sair no máximo 1 a mais); entre rodadas o primeiro início espera
   `max(sending_at) + 60/ritmo` lido do banco; a 20/min nenhuma janela móvel de 60 s passa de 20, com
   rodadas sobrepostas; semáforo global de 24 em voo dividido por campanhas; prazo absoluto de 50 s
   desde o início do cron.
2. **Trava com dono** (`campaigns.rajada_ate`, `campaigns.rajada_dono`): tomada em compare-and-set
   por 90 s, devolvida só por quem tomou; campanha com a trava de outra rodada ocupa o número
   (desfecho próprio, nunca `ritmo:`). Teste de banco com duas rodadas concorrentes.
3. **Migration 9805:** `campaigns.ritmo_por_minuto integer check (between 1 and 600)`, `rajada_ate`,
   `rajada_dono`. Campanha nova com modelo num número oficial nasce `rapida` com 20; parceiro limitado
   a 360.
4. Escolha do número segue sequencial, com o freio do limite (item 5) e reserva do principal + todos os
   vinculados até a rodada acabar; só o envio corre em paralelo. Duas campanhas em números diferentes
   andam juntas (teste).
5. **Agendador a 58 s** para esta rota: `docker/scheduler/entrypoint.sh` (corte 45 → 58). ⚠️ Mexe no
   kit (`pnpm test:shell`) e só chega à VPS com a imagem nova do `scheduler`. Não é cron novo (decisão
   do dono: nenhum cron novo no corte) — é o corte do mesmo.
6. **Aceite de carga na bancada:** receptor local da Graph a 100 ms por envio, devolvendo limite alto;
   1.200 destinatários a 600/min terminam em ≤ 2 min 30 s, sem repetição, contados no receptor; latência
   do banco local medida e anotada.

## Prova e fechamento da fase

- Por item: teste vermelho visto, verde visto, sabotagem quando couber; `tc` e lint nos arquivos;
  `pnpm test:db` nos invariantes tocados; baseline em install (`ON_ERROR_STOP=1`) e update.
- Fim da fase: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit` completos (exit code como autoridade);
  reviewer (opus) + silent-failure-hunter (sonnet) + ui-reviewer B/C nas três telas.
- `features.json`: `passes:true` só com a saída vista anotada em `evidence`.
- Fragmento em `.changes/` por item visível ao operador.

## Não verificável sem número real (vai ao relatório como "não verificado")

Formato real de `quality_rating`/`messaging_limit`, de `pricing` (sent × delivered), cotação e moeda da
conta, e o comportamento do 80007 em produção.
