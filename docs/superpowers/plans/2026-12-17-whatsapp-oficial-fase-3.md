# Plano — WhatsApp oficial, Fase 3 (campanha) — v2

> Spec: `docs/specs/whatsapp-oficial-templates-campanhas.md` §4 (v6, aprovada pelo dono em 14/12).
> Critérios: `docs/superpowers/plans/2026-12-14-whatsapp-oficial.features.json` (F3.1–F3.7).
> Nível L3 (schema, fila, envio, dinheiro). TDD estrito; `pnpm test:db` nos arquivos tocados;
> reviewer + silent-failure-hunter no fim da fase; ui-reviewer nas telas (F3.4, F3.5, F3.6).
> Branch `feat/meta-oficial-dez`, worktree `C:/CRM-Scalium-meta-dez`.
>
> **v2 (17/12):** responde ao plan-critic da v1 (BLOQUEADO: B1, H1–H10, M1–M9, N1–N4). Cada correção
> está marcada com o código do achado entre colchetes.
> **v2.1 (17/12):** rodada 2 do plan-critic APROVOU COM MUDANÇAS; os itens dela entram marcados
> `[r2-A1]`…`[r2-N5]`. Spec §4 e `features.json` alinhados no mesmo commit [r2-M6].

## Decisões do dono que este plano assume

- **Velocidade [H7]:** decidido em 17/12 — **média de ~9 msg/s por número** (pico de 10/s), com o
  agendador de minuto em minuto. Não se cria laço novo no worker nem cron novo.
- **Vendas da campanha [r2-A2]:** fica `security invoker`, como a spec aprovada: cada papel vê a soma
  só dos negócios que enxerga (o agent no modo `own_and_unassigned` vê menos). Um definer que mostrasse
  tudo revelaria o valor de negócio que a regra de visibilidade esconde. Vai ao relatório como escolha
  feita, reversível se o dono preferir números da organização inteira para manager+.
- **Custo por venda (D3)** fica fora desta fase: a F3.6 é só do super-admin e não cruza com venda.
  Vai ao relatório como pendente.
- **Numeração de migration [H6]:** 9801–9805 são provisórias. Antes de cada commit de schema,
  `pnpm checar:colisao-de-migration` contra `origin/main` **e** contra `upstream/main`; colidiu,
  renumera antes de commitar. O upstream sobe ~9/dia; a política definitiva vai ao relatório.

## Estado de partida (medido em 17/12, HEAD 78655fc287)

- **F3.7 feita** (50b1837d37): 80007 em `ehLimiteDeVelocidade` e na tabela de frases; sabotagem 2 falhas.
- Rajada: `lib/campanhas/rajada.ts` — lotes FECHADOS, 4 em voo, 167 ms entre inícios (360/min fixo),
  prazo 38 s; agendador `-m 45` (`docker/scheduler/entrypoint.sh:75-77`); rota `maxDuration=120`.
  Laço de campanhas sequencial (`rodada.ts:336-368`).
- Envio de campanha: ator `{ type: "webhook_source", id: "campaign:<id>" }` (`rodada.ts:889`);
  metadata da mensagem leva `campaign_id` e `campaign_recipient_id` (`rodada.ts:899-900`).
- Sucesso da rodada: UPDATE único com `.eq("status","sending")` que grava status, `sent_at`,
  `last_error_*` e `message_id` (`rodada.ts:954-970`), sem ler o erro.
- Ack: última `fn_campanha_sincroniza_ack` em `baseline.sql:55053-55104`, casa só por
  `r.message_id = new.id`; gatilho `after update of status, delivered_at, read_at` quando `outbound`.
- Handler: `marcarEnviada` grava `sent` + `external_id` num UPDATE (`_handler.ts:2143-2160`) — **é ele
  que dispara o gatilho no envio**, antes de a rodada gravar `message_id`.
- Meta: `status-update.ts` mantém `status='sent'` e só grava `delivered_at`/`read_at`; o webhook
  aplica por `external_id` com leitura prévia e um UPDATE (`route.ts:538-551`); `pricing` não é lido.
- Venda: `crm_leads` (status won, `closed_at`, `value_cents`, `currency`, `contact_id`).

## Ordem e por quê

| # | Item | Migration | Depende de |
|---|---|---|---|
| 1 | F3.3 ack antes do `message_id` | 9801 | — |
| 2 | F3.4a estimativa (só a função pura) | — | — |
| 3 | F3.5 vendas da campanha | 9802 | 1 (usa `message_id`/`sent_at` confiáveis) |
| 4 | F3.6 custo da Meta para o super-admin | 9803 | — |
| 5 | F3.2 qualidade e limite do número | 9804 | — |
| 6 | F3.1 ritmo por campanha | 9805 | 5 |
| 7 | F3.4b telas da estimativa | — | 2, 5, 6 [M7] |

## 1. F3.3 — entregue e lida nunca se perdem (9801)

**Defeito:** o ack (do handler ou da Meta) pode chegar antes de a rodada gravar `message_id`.
**Armadilha que a v1 tinha [B1]:** casar só pelo metadata faz o `queued→sent` do próprio handler mover o
destinatário de `sending` para `sent`; a gravação da rodada (`.eq("status","sending")`) casa 0 linhas e
`message_id` nunca é gravado. Isso valeria para a produção assim que a 9801 entrasse (banco único).
Por isso as duas metades abaixo vão juntas, e a 9801 sozinha já é segura para o código antigo.

1. **Invariante vermelho** `tests/invariants/ack-antes-do-message-id.test.ts`, com o gatilho real e a
   **ordem real da Meta** [H1]:
   1. insere `messages` `queued`, `type='template'`, metadata `{campaign_id, campaign_recipient_id}`;
      destinatário `sending` com `sending_at = T`;
   2. update `status='sent'`, `external_id='wamid.x'` (o `marcarEnviada`);
   3. update só `delivered_at` (status continua `sent`, como `status-update.ts`);
   4. a gravação real da rodada (função exportada do passo 3, chamada contra o banco) →
      destinatário `delivered`, `message_id` preenchido, `last_error_*` nulos.
   O passo 3 monta o patch com `statusUpdate()` de verdade, não à mão [r2-M5]; a gravação da rodada
   roda contra o banco pelo adaptador `tests/pg-como-supabase.ts` (conferir que `.eq("sending_at", iso)`
   compara `timestamptz`).
   Variantes: destinatário já em `pending` ou `failed` quando o `marcarEnviada` chega → não casa
   [r2-M1]; entregue antes do passo 2 terminar; leitura antes da gravação da rodada; eco de
   transmissão via `ligarEcoAoDestinatario`; `failed` síncrono sem `external_id` não casa (130429/80007
   seguem voltando à fila pela rodada) [N2]; `failed` assíncrono com `external_id` casa e vira `failed`;
   `type='text'` não casa; uuid malformado no metadata não lança; `campaign_id` do metadata diferente
   do destinatário não casa [H3]; outra organização não casa.
2. **Migration 9801** — `fn_campanha_sincroniza_ack` (mesma assinatura, `security definer`,
   `search_path`, revoke de `public, anon, authenticated`, grant a `service_role`):
   - `where r.message_id = new.id or (r.message_id is null and new.external_id is not null and
     new.type = 'template' and r.organization_id = new.organization_id and
     r.campaign_id::text = new.metadata->>'campaign_id' and r.id = <uuid seguro>)`; uuid seguro =
     regex antes do cast (malformado vira nulo);
   - o ramo por metadata exige também `r.status in ('queued','sending')` [r2-M1]: um `marcarEnviada`
     tardio (fetch lento) não liga a mensagem velha a quem o resgate já devolveu à fila ou falhou;
     o uuid seguro só é calculado quando `type='template'` e há `external_id` [r2-N1] (conferir com
     EXPLAIN que o `or` vira BitmapOr sobre `idx_campaign_recipients_message` e a PK);
   - quando casa por metadata: `message_id = coalesce(r.message_id, new.id)` [B1a] e, em
     `sent/delivered/read`, `last_error_code/detail = null`;
   - a definição anterior fica copiada, comentada, no cabeçalho da migration, para rollback [H10].
3. **Rodada em dois passos** [B1b], extraída para `gravarDesfechoDoEnvio()` exportada (testável no
   `test:db`), no padrão de `ligarEcoAoDestinatario` (`transmissao.ts:1408-1422`):
   - passo A: `message_id` (e `conversation_id`) onde `id = alvo` e `message_id is null`;
   - passo B: status/`sent_at`/`last_error_*` onde `id = alvo`, `status = 'sending'` e
     `sending_at = <o da reserva>` (reserva nova do resgate não é sobrescrita);
   - erro de qualquer passo é logado (`campanha.desfecho.escrita_falhou`), nunca engolido;
   - a mesma guarda de `sending_at` entra na volta à fila do limite (`rodada.ts:937-948`) e em
     `registrarExcecaoDoEnvio` (`:1026-1034`) [r2-M1].
4. **Handler — allowlist** [H3]: `metadata.campaign_recipient_id` só sobrevive quando
   `actor.type === "webhook_source" && actor.id === "campaign:" + metadata.campaign_id`; em qualquer
   outro caso (user, api_token, ai_agent, module) o campo é descartado. Antes, conferir que nenhum
   caminho externo constrói `webhook_source` com id `campaign:`. Testes com `module` e `api_token`.
5. **Status sem dono** [H2][r2-M4]: status da Meta que chega antes de existir `external_id` hoje some
   com 200. Mínimo desta fase: log `meta.status.sem_mensagem` quando a leitura prévia
   (`route.ts:538-544`) volta `null` e quando `linha` é nulo no ramo de falha (`:501`); sempre 200
   (coexistência reentrega em laço). Guardar e reaplicar fica no relatório como pendente aceito.
6. Baseline: apêndice **antes** do bloco final da 9651 (`baseline.sql:101967`) [N1]; MANIFEST;
   `pnpm test:db` no invariante novo + `ack-da-api-oficial-alcanca-o-destinatario.test.ts`.

## 2. F3.4a — estimativa (função pura)

`lib/campanhas/estimativa.ts`, `estimarTermino({ restantes, ritmoPorMinuto, intervalo?, limite24h,
usados24h, janela, horarioPorDia, fuso, agora, tetos, aquecimento, numeros })` [M7] → `{ tipo,
minutos, terminaEm }`, sem frase (a frase é da tela). Testes: ritmo fixo; ritmo medido (últimos 10 min
com ≥20 envios); noite e `channel_knobs.horario_por_dia`; limite de 24 h alcançado →
`aguardando_limite`; QR com intervalo aleatório (média); teto diário e aquecimento; rodízio com N
números; lista vazia.

## 3. F3.5 — vendas da campanha (9802)

1. **Invariante vermelho** `tests/invariants/vendas-da-campanha.test.ts`: dentro, fora e borda da
   janela; último toque (envio **não falhado** de outra campanha entre o envio e o fechamento tira a
   venda; um falhado não tira) [M5]; "respondeu" = `replied_at < closed_at`; sem valor (conta, soma 0);
   duas moedas; mesmo negócio nunca conta duas vezes; papéis conforme o item 2.
2. **Migration 9802:** `campaigns.atribuicao_dias integer not null default 7 check (between 1 and 30)`;
   `fn_vendas_da_campanha(p_campaign_id uuid)` **`security invoker`** [r2-A2], `stable`,
   `set search_path = public`, filtro explícito de `organization_id` em toda tabela lida, devolve só
   agregados por moeda; revoke de `public, anon`, grant a `authenticated`. Teste: o agent em
   `own_and_unassigned` soma só os negócios que enxerga; manager soma todos; outra organização vê zero.
3. API `GET /api/v1/campaigns/[id]/vendas` (cookie; `ok()`/`fail()`; Zod no id); `atribuicao_dias`
   editável (1–30) por manager+, como `campaigns_write` [r2-N4].
4. Tela "Vendas" no detalhe; teste de componente; pt/es/en.

## 4. F3.6 — custo da Meta para o super-admin (9803)

1. **Testes vermelhos:** parser lê `pricing` em `sent` e `delivered`; **gravação uma vez pela leitura
   prévia da rota** (`route.ts:538-544`): `pricing` só entra no UPDATE quando a linha lida tem
   `pricing_type` nulo — nunca como `where pricing_type is null`, que derrubaria `delivered_at`/`read_at`
   [H4]. Teste: `sent`+pricing e depois `delivered`+pricing → `delivered_at` gravado, pricing intacto.
   Categoria sem preço → "sem preço cadastrado", nunca 0. `pricing_type` entra no `select` da leitura
   prévia (`route.ts:540`); `sent` e `delivered` simultâneos podem gravar duas vezes o mesmo valor —
   aceito e registrado [r2-N2]. Parser feito em 25da974eae.
2. **Migration 9803:** `messages.pricing_type`, `messages.pricing_category`;
   `platform_meta_precos (id, categoria, pais, moeda, preco_micros bigint, vigente_desde date)` com RLS
   ligada sem policy e **`revoke all ... from public, anon, authenticated`** explícito [H5];
   `fn_custo_meta_por_dia(p_de, p_ate)` (dia por `messages.sent_at at time zone 'America/Sao_Paulo'`,
   teste na virada da meia-noite [r2-N3]) com revoke de `public, anon, authenticated` e grant só a
   `service_role` [H5]. Teste de banco sob o prelude com o default ACL do Supabase.
3. `/admin/meta/custos` com `requirePlatformAdmin`, porta em `lib/admin/navegacao.ts`, escrita da tabela
   de preços com audit. Rótulo "estimativa".
4. **Varredura** [M6][r2-M7]: teste que procura `preco_micros`, `pricing_` e `custo_meta` em `app/app`,
   `components`, `lib/campanhas` e `app/api/v1/**` exceto `admin/**` e `webhooks/meta/**`; mais um teste
   de que `GET /api/v1/messages` não devolve chave `pricing_*`.

## 5. F3.2 — qualidade e limite do número (9804)

1. **Testes vermelhos** `lib/campanhas/qualidade-do-numero.test.ts`: `conferirQualidade` com cache de
   1 h e **timeout de 3 s, falhando aberto** [H8]; RED sai do rodízio; todos RED → 409
   `qualidade_do_numero_baixa` (código novo em `lib/api/errors.ts`) [N3]; YELLOW envia e avisa pelo
   `channel_number_alert` já existente [M4]; desconhecida envia e diz "ainda não classificada"; leitor
   tolera campo ausente e valor novo.
   Freio de 24 h [M3][r2-A1]: `usados24h` lido uma vez por organização e rodada e guardado num
   **contador em memória compartilhado** pelas rajadas da organização, somado **antes de cada início**;
   com vários números vale o **menor** limite; alcançado → `ritmo:limite_meta` (espera, não pausa);
   desconhecido → 250 **com aviso na tela** [r2-M3]. Teste: limite 250, usados 240, ritmo 600 → no
   máximo 10 envios na rodada.
   `conferirQualidade` nos **quatro** pontos [r2-M3]: iniciar, retomar, `promoverAgendadas` (todos RED →
   `paused` com aviso, teste próprio) e escolha do número. A semântica do limite
   (portfólio × número) não é verificável sem número real e vai ao relatório.
2. **Migration 9804:** `channel_sessions.meta_quality_rating`, `meta_messaging_limit`,
   `meta_quality_checked_at`.
3. Webhook `phone_number_quality_update` (identifica o número por `display_phone_number`) [N4] e
   `business_capability_update` zeram `meta_quality_checked_at`; isolamento pelo token do caminho.
4. Selo na campanha e na conexão. `lib/database.types.ts` regenerado [N3].

## 6. F3.1 — ritmo por campanha (9805)

**Alvo:** média de ~9 msg/s por número (pico 10/s), decisão do dono [H7].

1. **Relógio e prazo** [H8][M1]: o prazo conta do **início da rota**, não do primeiro envio; a fase
   sequencial (escolha de número, qualidade, reserva) é medida e descontada. O agendador passa de
   `-m 45` para `-m 58` nesta rota e o prazo de envio fica em `-m − 5 s` (53 s); um teste lê
   `docker/scheduler/entrypoint.sh` e reprova se `-m` ≤ prazo + margem. Mexe no kit: `pnpm test:shell`,
   e chega à VPS só com a imagem nova do `scheduler`. Os comentários velhos de
   `entrypoint.sh:74-77` e do cabeçalho de `rajada.ts` ("45 s", "uma mensagem por número") mudam junto
   [r2-N5].
   **Tempo limite no envio à Graph** [r2-M2]: `send-template.ts:119` ganha `AbortSignal.timeout(15 s)`;
   prazo (53) + tempo limite (15) + margem < trava (90). Tempo limite estourado = desfecho
   desconhecido: a linha fica para o resgate, nunca `failed` (não reenvia em dobro).
2. **Testes vermelhos** em `lib/campanhas/rajada.test.ts` (relógio dublado): janela deslizante — um
   início a cada `60/ritmo` s sem esperar lote; `aindaEmAndamento` antes de cada início; entre rodadas o
   primeiro início espera `max(last_attempt_at) + 60/ritmo` [M2]; "≤ ritmo por 60 s" medido em
   `last_attempt_at` de destinatários da campanha, em qualquer janela móvel, com rodadas sobrepostas;
   semáforo global de 24 em voo.
3. **Reestruturação de `rodarUmaRodadaDeCampanha`** [H9]: (a) fase sequencial decide a ocupação — cada
   campanha reserva número principal + vinculados antes de qualquer envio; (b) a rota dispara as rajadas
   de todas as campanhas e aguarda todas; (c) gradual e transmissão no mesmo tick; (d) a fila local de
   cada rajada só é reabastecida quando esvazia, para `ja_reservado` não gastar vaga.
4. **Trava com dono** (`campaigns.rajada_ate`, `rajada_dono`): CAS por 90 s, devolvida só por quem
   tomou; campanha travada por outra rodada ocupa o número (desfecho próprio, nunca `ritmo:`). Teste de
   banco com duas rodadas concorrentes.
5. **Migration 9805:** `campaigns.ritmo_por_minuto integer null check (between 1 and 600)`,
   `rajada_ate`, `rajada_dono`. **`ritmo_por_minuto` nulo = rajada atual** (360/min em lotes): é o
   interruptor para voltar atrás sem deploy [H10]. Campanha nova com modelo em número oficial nasce
   com 20/min. Parceiro: **teto global de 360/min por instalação** somando todas as campanhas [M8].
6. **Carga na bancada** [M9][H10]: receptor local da Graph a 100 ms; 1.200 destinatários a 600/min,
   contados no receptor, sem repetição; medidos a contenção do pool e o tempo por gravação. O script de
   carga **recusa rodar** se a URL do banco não for local. RTT VPS→Supabase não é medível daqui: vai ao
   relatório como desconhecido.

## 7. F3.4b — telas da estimativa

Confirmação de disparo ("Vão sair N mensagens de Marketing. A Meta cobra cada mensagem direto no
cartão cadastrado na conta do WhatsApp", link da tabela da Meta, **sem valor**) e card da campanha
rodando ("Leva cerca de…", "Faltam X de Y", "Aguardando o limite diário da Meta", "Fora do horário de
envio"). Teste de componente por frase; pt/es/en; prova pela tela na bancada.

## Corte para produção [H10]

- A 9801 é compatível com o código antigo (o gatilho grava `message_id` sozinho); pode entrar antes da
  imagem nova. As demais só acrescentam colunas e funções.
- **Ordem** [r2-A3]: 9801 → imagem nova do `scheduler` (`-m 58`) → imagem nova do **app** (prazo 53 s;
  é no app que vivem a rodada, o handler e o webhook da Meta). Na ordem inversa o `curl -m 45` corta a
  rota todo minuto e o log enche de "FALHOU".
- Rollback do gatilho: a definição anterior está no cabeçalho da 9801. Rollback do ritmo:
  `ritmo_por_minuto = null`. Rollback do **app**: a imagem em produção antes do corte (a memória diz
  a40acb2c0 — conferir na VPS no dia). O worker (43b38133e) não muda nesta fase.
- Aplicação em produção só depois de prova em banco descartável e com o dono (D7: avisar antes de
  qualquer passo que tire o André do ar).

## Prova e fechamento da fase

- Por item: teste vermelho visto, verde visto, sabotagem; `tc` e lint nos arquivos; `pnpm test:db` nos
  invariantes tocados; baseline em install (`ON_ERROR_STOP=1`) e update.
- Fim da fase: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit` completos (exit code como autoridade);
  reviewer (opus) + silent-failure-hunter (sonnet) + ui-reviewer B/C nas três telas.
- `features.json`: `passes:true` só com a saída vista anotada em `evidence`.
- Fragmento em `.changes/` por item visível ao operador.

## Não verificável sem número real (vai ao relatório)

Formato real de `quality_rating`/`messaging_limit`, de `pricing` (sent × delivered), semântica do limite
(portfólio × número), cotação e moeda da conta, comportamento do 80007 em produção e RTT VPS→Supabase.
Também não verificado: se `next start` aplica `maxDuration`, se a rota percebe a desconexão do `curl`,
e se a Vercel ainda chama o `campaign-worker` (desligar até 08/01).
