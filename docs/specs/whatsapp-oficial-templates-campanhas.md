# Spec técnica: WhatsApp oficial — templates, campanha oficial, contexto do agente e qualidade

> **Versão 3**, 14/12/2026. A v2 respondeu à rodada 1 do `plan-critic` (9 bloqueantes, 25
> melhorias); a v3 responde à rodada 2 (2 bloqueantes novos, N1 e N2, e 14 melhorias, N3 a N16).
> Mapa objeção → seção no §13. As duas rodadas do contrato se esgotaram: **estado = para a
> aprovação do dono**, sem terceira rodada do crítico.
> Plano: `docs/superpowers/plans/2026-12-14-whatsapp-oficial-templates-campanhas.md`.
> Itens executáveis (reescritos junto com esta versão): `…/2026-12-14-whatsapp-oficial.features.json`.
> Pesquisa da Meta (fonte de toda afirmação sobre a Graph): `docs/research/meta-cloud-api-2026-12.md`.
> Nível **L3**.

## 0. Decisões fechadas com o dono (grilling de 14/12/2026)

| # | Decisão | Consequência técnica |
|---|---|---|
| D1 | **O portfólio (BM) é do cliente**, conectado pelo Embedded Signup; a Scalium é Tech Provider. | Nada de BM compartilhado. Na Fase 5, `meta_portfolios` é uma linha por portfólio do cliente. |
| D2 | **Ordem 0 → 1 → 2 → vídeos → 3 → 4 → 5 → 6.** Até a Fase 5, a campanha oficial confere a qualidade do número antes de enviar e não envia por número vermelho. | Item F3.0 (§5.3). |
| D3 | **Atribuição:** negócio ganho até N dias depois do envio (padrão 7, de 1 a 30), por **último toque**. "Respondeu e ganhou" e "ganhou sem responder" separados; o custo por venda usa só o primeiro. | Calculado na consulta (§5.6). |
| D4 | **O cliente nunca vê dinheiro da Meta.** Só o super-admin vê reais: tabela de preço por categoria e país, moeda da conta, PTAX diária com margem de 6% só para conta não BRL, conferência diária com o `pricing_analytics` (diferença acima de 10% vira aviso com sugestão, aplicada pelo admin). | O cliente vê quantidades. Painel em `/admin/meta/custos` (§5.7). |
| D5 | **Sem teto de gasto.** A lista é congelada no preparo (máximo de 5.000). A confirmação mostra quantas mensagens saem e que a Meta cobra direto no cartão. | F3.3 removido. |
| D6 | **Editor neutro** (decidido em 13/12). | Sem reescrita de marketing para utilidade e sem selo de "barato"; mostra a categoria da Meta e avisa quando ela muda. |
| D7 | **Vazão (14/12):** o sistema aguenta pelo menos **10 mensagens por segundo** por número oficial; cada campanha tem uma velocidade, que começa em **20 por minuto**. | Laço de envio dedicado no worker, fora do cron (§5.3). |
| D8 | **Tempo estimado (14/12):** toda campanha mostra quanto falta para acabar, antes de disparar e enquanto envia. | §5.3 e §5.5; vale para WAHA e oficial. |
| D9 | **Conexão do número (14/12):** o número oficial entra **pelo botão "Conectar com o Facebook"** (Embedded Signup), puxando a WABA e o número; o dono não quer colar token. | §10. |

**Decididas em 14/12 (§9):** P1 = só `admin` escreve modelo; P2 = PTAX só para conta não BRL; P3 = substituída pela D7.

## 1. Base de código e o que o código mostra

**Base.** O trabalho parte de `feat/meta-embedded-signup` **depois de integrar a
`integra/agenda-seguranca`**, a branch de onde a VPS é construída. São 5 commits: o intervalo
aleatório das campanhas (migration 0663), o resgate de destinatário órfão, a correção da reserva e
os dois de marca. Essa integração é o **item F1.0** e vem antes de qualquer código. Todo número de
linha citado daqui em diante deve ser reconferido depois dela. **Não** usar `origin/main`: ela
espelha o upstream.

| O plano dizia | O código mostra | Efeito nesta spec |
|---|---|---|
| `meta_templates` ganha motivo e qualidade | `rejected_reason`, `quality_score` e `category` já existem (baseline:9356-9375) | §3.1 acrescenta só o que falta. `category` = a categoria que a **Meta** atribuiu. |
| RBAC manager | A rota exige `admin` (`templates/route.ts:99-103`) | P1. |
| Auditoria `meta.template_*` | `AUDIT_ACTIONS` é união fechada (`lib/audit/actions.ts:31`) | As ações entram na lista. |
| Kind novo na Central | `channel_template_review` e `channel_number_alert` já estão no CHECK | Reusar os dois, sem mexer no CHECK. |
| Sync seguro para um nome | `planSync` desativa todo modelo que não veio na resposta (`template-sync.ts:195-200`); `FIELDS` não traz `id` (`:214-215`) | §3.2: upsert de um nome sem desativar nada; `id` entra em `FIELDS`. |
| Servidor acha o modelo no envio | `conferirDefinicao` filtra por `channel_session_id` (`conferir-definicao.ts:82`), que o sync da Meta não grava; linha não achada passa em silêncio (`:99-100`); o insert com `input.body` acontece antes (`_handler.ts:603-633`) | §4.1. |
| Funil de campanha no oficial | `statusUpdate` reduz entregue e lida a `status='sent'` (`status-update.ts:23-31`); o gatilho de campanha só reage a mudança de `status` (baseline:35786-35797) | §5.4: o funil hoje fica zerado no oficial. |
| Código da Meta no erro | `_handler.ts:940-942` grava um código genérico; `rodada.ts:456-458` grava `send_failed` | §5.5. |
| Ritmo da campanha | 1 envio por número por tique de 1 minuto (`rodada.ts:2-15`), com o intervalo aleatório da 0663 | §5.3. |

**Graph API:** continua em **v22.0** (`lib/graph-version.ts:33`). O F0.2 mede na v22.0 os campos
que esta spec usa (`whatsapp_business_manager_messaging_limit`, `quality_rating`, `pricing.type`,
`pricing_analytics`, moeda da WABA). Campo que não existir na v22.0 vira pergunta ao dono sobre
trocar de versão, porque a troca afeta o envio e o sync que já funcionam.

## 2. Convenções que valem para tudo

- **Migrations:** numeração do fork. A 0663 e a 0664 já estão tomadas (e a 0662, na branch dos
  prestadores). **Este trabalho começa na 0665 e sobe uma por item que tocar schema, na ordem de
  execução.** Cada migration vem em três partes: arquivo, apêndice idempotente no `baseline.sql` e
  linha no MANIFEST. Apêndice que cria função entra **antes** do bloco da varredura anon
  (baseline:36365-36371, vigiado por `tests/unit/varredura-anon-e-o-ultimo-bloco.test.ts`). Todas
  entram na lista de porte do plano 1.129 (linha F3a, já registrada). `pnpm checar:colisao-de-migration`
  mede contra o espelho do upstream e **não prova nada neste fork**; a prova é `git ls-tree` nas
  branches vivas do fork.
- **Função nova em `public`:** `revoke execute … from public, anon` mais `grant` só a quem precisa.
- **Organização:** sempre da sessão (`requireRole`) ou do token do webhook, nunca do corpo. Com o
  client de service role, filtrar `organization_id` à mão.
- **Escrita:** toda rota nova de escrita chama `requireSupportWrite()`, valida com Zod e audita.
- **Endereço da Graph:** evolui a função que **já existe**, `metaGraphBase()` em
  `lib/channels/meta/credentials.ts:68` (já devolve host + versão; fica dentro de `lib/channels/`,
  a pasta que o `lint:channels` permite citar `graph.facebook.com`). Passa a ler
  `META_GRAPH_BASE_URL`, que **só é aceita com host `localhost` ou `127.0.0.1`**; outro valor é
  ignorado com aviso no log e cai em `https://graph.facebook.com`. Assim o Bearer token nunca sai
  para host de terceiros. Entra em `.env.example` e `lib/env.ts`. **Todos** os fetch na Graph passam
  a usá-la: `template-sync.ts`, `send-template.ts`, `adapters/meta-cloud.ts`,
  `validate-credentials.ts`, `webhook-override.ts`, as duas rotas que já a usam
  (`app/api/v1/channels/official/embedded-signup/route.ts`, `…/official/route.ts`) e o `graphFetch`
  novo. É o que permite o e2e com um receptor local que responde como a Meta (item F1.2b).
- **Metadado reservado:** o `metadata` de envio é livre no schema (`lib/schemas/messaging.ts:79`).
  O handler **remove** as chaves `source` e `campaign_*` quando quem chama é usuário (sessão de
  cookie ou bearer), e só as aceita de chamador interno (rodada, IA). Sem isso, um `agent` poderia
  forjar o funil ou pausar campanha da própria organização.
- **Erro da Meta:** `traduzirErroDaMeta(code, subcode)` em `lib/channels/meta/erros.ts` devolve
  `{ codigo, frase, oQueFazer }` em pt-BR, com a tabela do §11 da pesquisa. O código cru vai só em
  `details`.
- **Código de erro gravado:** falha de envio pela Meta grava `messages.error_code = 'meta_<code>'`
  (ex.: `meta_132015`) nos dois caminhos, síncrono e webhook. `lib/channels/frases-de-falha.ts`
  passa a resolver `meta_<code>` por `traduzirErroDaMeta`, para a tela mostrar a frase.
- **Central:** helper `abrirAvisoNaCentral(admin, aviso)` em `lib/central/abrir-aviso.ts`.
  - Idempotência pelo **índice único parcial**
    `agent_inbox_meta_aberto_uniq on agent_inbox_items (organization_id, kind, ref_kind, ref_id) nulls not distinct where status in ('open','ack') and ref_kind like 'meta\_%'`.
    O `ref_kind` carrega o **motivo**, para um evento nunca resolver o aviso de outro:
    `meta_template_status` (recusa, pausa, desativação), `meta_template_categoria`,
    `meta_template_qualidade`, `meta_phone` e `meta_custo`. Todos são novos, então não há dado
    antigo a deduplicar. `ack` entra no predicado para a reentrega de um evento não abrir um
    segundo aviso enquanto o primeiro está só "visto".
  - O insert captura `23505` e, nesse caso, **atualiza título, corpo e severidade** do aviso aberto
    (o evento mais novo vence: recusado → pausado).
  - `resolverAvisoNaCentral(admin, { organizationId, kind, refKind, refId })` marca `resolved` e
    `resolved_at`. Cada aviso desta spec declara quem o resolve.
  - Kind e destino: `lib/ai/inbox-destino.ts` passa a escolher o destino de
    `channel_template_review` pelo `ref_kind` (`meta_template` → aba Oficial; sem `ref_kind` →
    destino atual do Parceiro). Rótulos em `lib/ai/agent-inbox-copy.ts`.
- **Crons novos:** rota em `app/api/v1/cron/<nome>/route.ts` com `autorizaCron`, linha em
  `docker/scheduler/entrypoint.sh` (lida por `tests/unit/cron-routes-scheduled.test.ts`) e em
  `scripts/dev-crons.ts`. Mudar o entrypoint muda a imagem do scheduler: rodar `pnpm test:shell`
  (DoD 15). Cron só audita quando houve efeito.

## 3. Fase 1 — templates da Meta dentro do CRM

### 3.1 Schema (item F1.1)
```sql
alter table public.meta_templates
  add column if not exists category_requested text,
  add column if not exists previous_category text,
  add column if not exists category_changed_at timestamptz,
  add column if not exists meta_template_id text,
  add column if not exists deleted_at timestamptz,
  add column if not exists status_event_at timestamptz;
-- unique (organization_id, id), alvo das FKs compostas das fases 2 e 3 (com guarda via pg_constraint)
alter table public.meta_templates add constraint meta_templates_org_id_uniq unique (organization_id, id);
create index if not exists meta_templates_meta_id_idx
  on public.meta_templates (organization_id, meta_template_id) where meta_template_id is not null;
create unique index if not exists agent_inbox_meta_aberto_uniq on public.agent_inbox_items
  (organization_id, kind, ref_kind, ref_id) nulls not distinct
  where status in ('open','ack') and ref_kind like 'meta\_%';
```
- Sem CHECK nas categorias: o vocabulário da Meta é aberto, mesmo padrão de `status`.
- **Excluir é lógico:** `deleted_at` preenchido e `status = 'DELETED'`. A linha nunca é apagada
  (mesma regra do sync, `template-sync.ts:170-174`). O GET padrão esconde excluídos.
  - O `planSync` **ignora** linhas com `deleted_at` (não as remarca como DISABLED).
  - O upsert que recebe o mesmo nome e língua de volta da Meta (nome recriado depois dos 30 dias)
    **zera** `deleted_at`.
- O sync passa a gravar `meta_template_id` (com `id` em `FIELDS`) e `channel_session_id` (a sessão
  ativa dona daquela `waba_id` na organização).
- O sync compara a categoria nova com a gravada. Se mudou, grava `previous_category` e
  `category_changed_at` e abre o aviso (§3.3). Assim, um webhook perdido não esconde a mudança.

### 3.2 API
| Método | Rota | Corpo | Graph |
|---|---|---|---|
| POST | `/channels/templates/new` | `templateRascunhoSchema` | `POST /{waba}/message_templates` |
| PUT | `/channels/templates/[id]` | `templateRascunhoSchema` sem `name`/`language` | `POST /{meta_template_id}` com **todos** os componentes |
| DELETE | `/channels/templates/[id]` | — | `DELETE /{waba}/message_templates?hsm_id=…&name=…` |

GET (lista), POST (sync) e PATCH (valores salvos) ficam como estão. O GET passa a devolver `id` e
os campos do §3.4.

**`templateRascunhoSchema`** (`lib/channels/meta/template-rascunho.ts`, puro):
- `name`: `^[a-z0-9_]{1,512}$`; `language`: código da Meta; `category`: `MARKETING | UTILITY`.
  **AUTHENTICATION é recusada** neste editor ("modelo de código de acesso ainda não é criado pelo
  CRM").
- `parameter_format` sempre `NAMED` em modelo novo.
- `header`: `null` ou `{ tipo: "TEXT", texto ≤ 60, ≤ 1 variável }`. **Cabeçalho de mídia é
  recusado** até existir o upload pela Resumable Upload API (fora do escopo).
- `body` ≤ 1.024 (obrigatório); `footer` ≤ 60, sem variável.
- `buttons` ≤ 10; resposta rápida ≤ 10 e agrupadas; URL ≤ 2 (texto ≤ 25, URL ≤ 2.000, variável só
  no fim); telefone ≤ 1.
- `variaveis`: `{ nome: ^[a-z][a-z0-9_]*$, rotulo, exemplo }[]`, com exemplo obrigatório. Recusa
  variável no texto sem exemplo e exemplo sem variável.
- `toGraphPayload(rascunho)` é pura e testada nos limites acima.

**Comportamento:**
- **Credencial pela linha, não pela organização.** PUT e DELETE carregam a linha por `id` **e**
  `organization_id` da sessão. A WABA vem de `row.waba_id` e a credencial vem da sessão ativa dona
  daquela WABA (`metaCredsForPhoneNumberId` da sessão). O POST recebe `channel_session_id` no
  corpo, validado contra a organização da sessão; sem ele, usa a única sessão oficial ativa, e com
  mais de uma devolve 422 `escolha_o_numero`.
- **POST:** chama a Graph. Com sucesso, **upsert** por (org, waba, nome, língua) com
  `status = 'PENDING'`, `category_requested`, `components` no formato da Graph, `parameter_format`,
  `contract_hash = hashContract(...)` e `channel_session_id`. Em seguida, `syncUmNome(waba, nome)`:
  uma função nova que busca **só aquele nome** e faz upsert **sem o passo de desativar**. É ela que
  traz o `meta_template_id`, porque a resposta da criação não está confirmada na doc. Filtro
  `name=` na listagem de modelos da Graph: **NÃO CONFIRMADO**. O implementador testa no receptor e,
  na primeira chamada real, confere; sem o filtro, `syncUmNome` pagina a listagem e filtra
  localmente, ainda sem o passo de desativar. O upsert,
  e não um insert, resolve a corrida com o webhook que chegar antes. Se a Meta criou e o upsert
  local falhou, o próximo sync completo corrige a linha.
- **PUT:** recusa antes de chamar a Meta:
  - 409 `edicao_bloqueada` se o status não for APPROVED, REJECTED ou PAUSED;
  - 409 `modelo_em_campanha_ativa` se alguma campanha `preparing`, `ready`, `scheduled`, `running`
    ou `paused` usa o modelo, porque a edição volta o modelo para análise e pode mudar as variáveis
    que o preparo já congelou.
  - O contador de edições ("restam N edições em 30 dias; próxima a partir de …") é **estimativa**
    calculada a partir de `api_audit_log` (`meta.template_updated`). Ele não vê edições feitas fora
    do CRM nem impede corrida. Quem manda é a Meta: o erro de limite dela é traduzido e devolvido
    como 429 `limite_de_edicoes`.
- **DELETE:** recusa antes de chamar a Meta com 409 `modelo_em_campanha_ativa` (mesma regra) e 409
  `modelo_desativado` se o status for DISABLED. Com o 200 da Meta, faz a exclusão lógica. Se o
  modelo era APPROVED, a resposta e a tela avisam que o nome fica bloqueado por 30 dias.
- **Auditoria:** `meta.template_created`, `meta.template_updated` e `meta.template_deleted`
  entram em `AUDIT_ACTIONS`, com `resourceType: "meta_template"` e
  `metadata: { name, language, category_requested }`, sem o texto do modelo.
- **Erros:** 400 `no_meta_channel`, 403 (papel), 404, 409 e 429 (acima), 422 `validation_failed`,
  502 `meta_recusou` com `{ frase, oQueFazer }` e o código da Meta em `details`.
- **Papel:** conforme a P1. A recomendação é `admin`, como hoje.

### 3.3 Webhook (item F1.3)
Toda regra abaixo é **idempotente**: reentregar o mesmo evento não muda nada nem abre um segundo
aviso. **Fora de ordem:** cada linha guarda `status_event_at` (o `timestamp` da entrega da Meta,
coluna nova no F1.1), e evento de status mais velho que o gravado é ignorado. O sync completo
continua sendo o árbitro final.
**Ordem dentro de um evento:** primeiro grava; depois resolve o aviso do motivo que acabou
(APPROVED resolve `meta_template_status`); por último abre o do motivo novo (categoria diferente
abre `meta_template_categoria`). Um evento nunca resolve aviso de outro motivo.
- **`message_template_status_update`** (a linha é localizada por `meta_template_id` e, sem ele, por
  org + waba + nome + língua):
  - grava `status`, e `category` ← `message_template_category` quando vier;
  - se a categoria gravada era outra, grava `previous_category` e `category_changed_at`. Na
    aprovação de um modelo que tem `category_requested` diferente da categoria recebida, o aviso
    explica "você pediu Utilidade; a Meta aprovou como Marketing";
  - grava `rejected_reason` ← `rejection_info.reason` + `recommendation` quando vierem, senão
    `reason`;
  - **abre aviso** (`channel_template_review`, `ref_kind = 'meta_template'`, `ref_id` = id da
    linha) em REJECTED, PAUSED, DISABLED e mudança de categoria;
  - **resolve o aviso** em APPROVED e UNPAUSE.
- **`template_category_update`** (novo no parser):
  - **aviso prévio** (traz `correct_category`): abre o aviso "a Meta vai mudar este modelo para
    Marketing" e **não grava** `category`;
  - **mudança efetivada** (traz `previous_category`): grava `category` ← `new_category`,
    `previous_category` e `category_changed_at` **só se** `new_category` for diferente da
    categoria atual, e abre ou atualiza o aviso.
  - O payload completo não está confirmado na doc: o parser usa `looseObject` e os campos
    documentados.
- **`message_template_quality_update`** (novo): grava `quality_score`. RED abre aviso; voltar a
  GREEN resolve.
- **Inscrição do app nos campos novos: NÃO VERIFICADO.** Sem `template_category_update` e
  `message_template_quality_update` marcados na configuração do webhook do app, o teste passa e o
  evento nunca chega. O dono confere no painel do app (lista do F1.3), e o sync (§3.1) é a
  rede de segurança para a categoria.

### 3.4 Tela (item F1.4)
- A lista continua em `/app/connections?aba=oficial&sub=templates`, que já tem porta no catálogo.
  O editor é `/app/connections/templates/[id]` (`id = novo` para criar). A porta dele é a lista; ele
  **não** entra no `NAV_CATALOG`, que aceita só rotas estáticas
  (`tests/unit/navegacao-completude.test.ts:57-59,96-98`).
- O GET devolve por linha: `id`, `category`, `category_requested`, `previous_category`,
  `category_changed_at`, `rejected_reason`, `quality_score`, `uso_30d` (mensagens com aquele
  `template_id` em 30 dias), `edicoes_restantes` (estimativa) e `em_campanha_ativa`.
- **Sem dinheiro na tela (D4).** A categoria aparece em linguagem simples ("Marketing: a Meta cobra
  cada envio"; "Utilidade: a Meta cobra o envio fora da conversa aberta pelo cliente"), com o link
  da tabela de preços da Meta.
- A prévia de bolha do WhatsApp é o componente puro `components/connections/meta/PreviaDoModelo.tsx`,
  reusado nas Fases 2 e 3.
- O resto do conteúdo segue o plano §4 Fase 1 e a §5 (UX) à risca.

## 4. Fase 2 — abrir conversa com template

### 4.1 O servidor compõe o texto (item F2.1)
```sql
alter table public.messages
  add column if not exists template_id uuid,
  add column if not exists template_category text;
alter table public.messages add constraint messages_template_org_fk
  foreign key (organization_id, template_id)
  references public.meta_templates (organization_id, id) on delete set null (template_id);
create index if not exists messages_org_template_idx
  on public.messages (organization_id, template_id, sent_at) where template_id is not null;
```
(`on delete set null (template_id)` existe desde o PG15, o piso do produto. Como a exclusão é
lógica, ele só atua em exclusão manual pelo banco.)

No `_handler.ts`, ramo `type === "template"`, **antes do insert**:
1. No oficial, carrega a linha do espelho por org + **`waba_id` da sessão** (`channel_sessions.meta_waba_id`)
   + nome + língua, com `deleted_at is null`. Essa chave é a do índice único
   (`baseline:9396`), então devolve no máximo uma linha, e vale para todos os números da mesma
   WABA. `conferirDefinicao` (`conferir-definicao.ts:82`) passa a usar a mesma chave no oficial e
   deixa de engolir o erro de leitura nesse ramo.
2. Sem linha: chama `syncUmNome` uma vez. Se continuar sem linha, recusa com 422
   `modelo_nao_encontrado`, com a frase "Este modelo não está no CRM. Atualize a lista de modelos".
   **O caminho silencioso deixa de existir para o oficial.**
3. Renderiza `renderTemplateBody(components, valores)` e grava esse texto em `body` no insert,
   junto com `template_id`, `template_category` (a categoria da Meta no momento), `template_name`
   e `template_language`.
4. O `body` que o cliente mandou é ignorado nesse ramo. `last_message_preview` (`_handler.ts:993-998`)
   usa o texto renderizado.

O envio manual, o da IA e o da campanha passam pelo mesmo handler. Há um teste para cada um.

### 4.2 Composer (item F2.2)
- **Estado da janela:** função pura `estadoDaJanela(ultimoInboundEm, agora)` → `{ aberta, fechaEm? }`,
  com 24h a partir da última mensagem recebida. O cabeçalho mostra "Janela aberta até 14h32" ou
  "Janela fechada: só modelo aprovado".
- **"Começar com modelo":** evolução do `JanelaFechadaAviso`, com busca, categoria em linguagem
  simples, pré-preenchimento e prévia final pela `PreviaDoModelo`. **Sem custo em reais.**
- **Pré-preenchimento:** mapa fixo em `lib/channels/meta/prefill.ts` (`primeiro_nome`/`nome` ←
  primeiro nome; `nome_completo` ← nome). O que não casa fica vazio e obrigatório.
- **Nova conversa sem histórico:** a partir da ficha do contato ou do negócio, usando o
  `ensureConversation` que já existe (`lib/automation/start-conversation.ts`, usado em
  `app/api/v1/contacts/_handler.ts:23`), e então o mesmo seletor.

## 5. Fase 3 — campanha com template

### 5.1 Schema
**Item F3.1 (preço por mensagem e status que chega antes da mensagem):**
```sql
alter table public.messages
  add column if not exists pricing_type text,
  add column if not exists pricing_category text,
  add column if not exists pricing_model text,
  add column if not exists pricing_at timestamptz;
create table if not exists public.meta_status_pendente (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  external_id text not null,
  payload jsonb not null,
  recebido_em timestamptz not null default now(),
  primary key (organization_id, external_id, recebido_em)
);  -- RLS ligada, sem policy: só service role
```
- **Mensagem cobrada** = `pricing_type = 'regular'`. O preço é gravado uma vez:
  `… where id = $1 and pricing_at is null`.
- **Status que chega antes do `external_id`:** o webhook não acha a mensagem e guarda o evento em
  `meta_status_pendente`. Quando o handler grava o `external_id` (`_handler.ts:918-922` **e** o ramo
  `approvedReply`, `:904-906`), ele aplica os pendentes daquele `external_id` (status, entregue,
  lida, preço) e os apaga.
  - Para não perder a intercalação "webhook não acha → handler grava o id e lê pendentes → webhook
    insere o pendente", o webhook, **depois** de inserir o pendente, repete a busca pelo
    `external_id`; se achar, aplica e apaga. Toda aplicação filtra por `organization_id`. Aplicar
    é idempotente (`pricing_at is null`, carimbos com `coalesce`), então aplicar duas vezes não
    faz mal.
  - Um cron `meta-status-pendente` (diário) apaga o que tiver mais de 7 dias, auditando só quando
    apagou.
  - `meta_status_pendente` tem RLS ligada, nenhuma policy e `revoke all … from anon, authenticated`,
    como `platform_meta_app` (`baseline:36576`).

**Item F3.0 (qualidade do número):**
```sql
alter table public.channel_sessions
  add column if not exists meta_quality_rating text,
  add column if not exists meta_messaging_limit text,
  add column if not exists meta_quality_checked_at timestamptz;
```

**Item F3.2 (campanha com modelo):**
```sql
alter table public.campaigns
  add column if not exists template_id uuid,
  add column if not exists template_mapping jsonb not null default '{}'::jsonb,
  add column if not exists objetivo_para_agente text,
  add column if not exists atribuicao_dias smallint not null default 7,
  add column if not exists ritmo_por_minuto integer;          -- D7; só no oficial
alter table public.campaigns add constraint campaigns_template_org_fk
  foreign key (organization_id, template_id)
  references public.meta_templates (organization_id, id) on delete restrict;
-- CHECKs (com guarda): atribuicao_dias between 1 and 30;
--   ritmo_por_minuto is null or ritmo_por_minuto between 1 and 600;
--   jsonb_typeof(template_mapping) = 'object';
--   objetivo_para_agente is null or char_length(objetivo_para_agente) <= 500
```
- `template_mapping`: `{ "<variavel>": { "fonte": "contato", "campo": <lista fechada> } | { "fonte": "fixo", "valor": "…" } }`,
  validado por Zod em `lib/campanhas/schemas.ts`. A lista de campos é fechada (sem caminho livre
  em jsonb).
- A FK composta impede apontar para modelo de outra organização. Há teste de isolamento entre 2
  organizações.

### 5.2 Preparo e envio (item F3.2)
- **Preparo** (`lib/campanhas/preparacao.ts`), quando o conjunto de números da campanha tem algum
  `meta_cloud`:
  - Sem `template_id`, ou com modelo não APPROVED, recusa com 422 `campanha_oficial_exige_modelo`.
    Variável sem mapeamento recusa com 422 `variavel_sem_mapeamento`.
  - **Congela por destinatário:** `variables` recebe os valores resolvidos do mapeamento e
    `rendered_body` recebe `renderTemplateBody(...)`. É o snapshot que a doutrina do preparo exige.
  - Contato com campo mapeado vazio vira `skipped` com o código que já existe,
    `variavel_ausente` (`lib/campanhas/tipos.ts:73,89`).
  - Conjunto misto (WAHA + oficial) é recusado com 422 `campanha_mistura_canais`: um disparo, um
    tipo de canal.
  - O `waba_id` do modelo tem de ser a WABA de **todos** os números oficiais da campanha; senão,
    422 `modelo_de_outra_conta`.
- **Envio** (`rodada.ts`): número `meta_cloud` chama o handler com `type: "template"`,
  `template_values = alvo.variables`, sem `body` e **sem passar pelo `renderizar`**. O texto vem do
  servidor (§4.1). Os outros provedores seguem com `type: "text"`, sem mudança.
- **Envio de teste** (`acoes.ts:446-462`): no oficial, manda o mesmo modelo com os valores do
  contato de teste.
- Template que fica PAUSED ou DISABLED durante a campanha:
  - **caminho síncrono:** a rodada lê `meta_132015` ou `meta_132016` em `messages.error_code`,
    pausa a campanha e abre aviso;
  - **caminho assíncrono:** o webhook de status, quando a mensagem falhada tem
    `metadata.source = 'campaign'` (metadado reservado, §2) e um desses códigos, pausa a campanha
    (`campaign_id` vem do `metadata`, filtrado pela organização da sessão) e abre aviso.
  - A pausa automática passa pela máquina de estados (`lib/campanhas/maquina-de-estados.ts`),
    grava `failure_code` com o motivo e audita (`campaign.paused`, ator de sistema).
  - `meta_131049` e `meta_131050` marcam o destinatário como `failed`, sem nova tentativa.
    `meta_131048` (restrição por spam) pausa a campanha.
  - O código chega a `campaign_recipients.last_error_code` pelos dois caminhos.

### 5.3 Ritmo, vazão e qualidade (itens F3.0, F3.2c e F3.2e)
- **Vazão de hoje:** 1 envio por número por tique (1 minuto), com o intervalo aleatório da 0663, o
  que dá no máximo 1.440 por número por dia. No oficial isso é lento demais e não protege nada,
  porque o oficial não tem risco de banimento por ritmo.
- **D7 — velocidade por campanha.** Coluna nova `campaigns.ritmo_por_minuto integer` (nula no
  WAHA; no oficial, padrão **20**, `check (ritmo_por_minuto between 1 and 600)`). 600 por minuto =
  10 por segundo, o mínimo que o dono pediu; o teto da Meta por número é maior (80/s padrão na
  doc, não medido), então 600 cabe com folga. A tela oferece 20, 60, 300 e 600 por minuto, com
  "20 por minuto" marcado. Mudar a velocidade com a campanha rodando vale no próximo envio e é
  auditado (`campaign.updated`).
- **Laço de envio do oficial, no worker, fora do cron.** O cron de 1 minuto não chega a 10/s.
  `workers/agent-worker` ganha o laço `envio-oficial` (mesmo padrão do laço do event-log: um laço
  por processo, ocioso quando não há campanha oficial em `running`):
  - a cada **1 segundo**, para cada número `meta_cloud` com campanha `running`, calcula quantos
    envios cabem pela velocidade (balde de fichas: `ritmo_por_minuto / 60` fichas por segundo, sem
    acumular mais que 1 segundo de folga);
  - reserva esse tanto de destinatários com o mesmo `claim` da rodada (`for update skip locked`,
    `status = 'sending'`), e envia com **no máximo 10 envios em paralelo por número**;
  - cada envio passa pela mesma função da rodada (`enviarAlvo`, extraída de `rodada.ts` sem mudar o
    comportamento do WAHA), nesta ordem: janela de horário e `decidePacing`, **freio do portfólio**
    (abaixo), envio, e **para o número** se vier `meta_132015`, `meta_132016` ou `meta_131048`;
  - o cron `campaign-worker` segue dono do WAHA e de `promoverAgendadas`; para número `meta_cloud`
    ele não envia mais nada (o laço é o único remetente, senão os dois disputam o mesmo número);
  - destinatário preso em `sending` por queda do worker volta pelo resgate que já existe
    (`0a200b039c`/`0d9a0cb9fc`).
  - **Prova de vazão (aceite do F3.2e):** contra o receptor local da Graph com 100 ms de latência
    por envio, 6.000 destinatários com velocidade 600 terminam em **≤ 11 minutos**, sem envio em
    dobro (contagem por `campaign_recipient_id` no receptor) e sem passar do freio.
- **Não confirmado:** o tempo real de resposta da Graph e o ritmo que a Meta aceita num número novo.
  O freio do portfólio e a parada nos códigos acima são a proteção; a velocidade alta é opção, não
  padrão.
- **Freio pelo limite do portfólio (obrigatório).** O limite da Meta é de
  destinatários únicos em 24h, por portfólio, somando campanha, IA e envio manual. Até a Fase 5,
  o portfólio é aproximado pela organização (D1: um portfólio por cliente).
  - `limiteDoPortfolio(sessao)`: `TIER_250` → 250, `TIER_2K` → 2.000, `TIER_10K` → 10.000,
    `TIER_100K` → 100.000, `TIER_UNLIMITED` → sem freio; ausente ou desconhecido → **250**, o
    piso conservador.
  - `usadosEm24h(org)`: contatos distintos que receberam mensagem outbound com `template_id` não
    nulo pelos números `meta_cloud` da organização nas últimas 24h.
  - Antes de cada envio de campanha no oficial, se `usadosEm24h >= limite`, o envio daquele número para e o
    destinatário fica na fila. A campanha **não** pausa; ela continua quando a janela de 24h
    liberar. A tela da campanha mostra "aguardando o limite diário da Meta".
  - Qual erro da Meta sinaliza o limite estourado é **NÃO CONFIRMADO**. O freio do CRM é a
    proteção; o código, quando for visto, entra na tabela de erros e pausa a campanha.
- **D8 — tempo estimado.** Função pura `estimarTermino({ restantes, ritmoPorMinuto, limite24h,
  usadosEm24h, janela, agora })` em `lib/campanhas/estimativa.ts`, para os dois canais:
  - ritmo do **oficial** = `ritmo_por_minuto`; ritmo do **WAHA** = 60 ÷ média de
    `intervalo_segundos` e `intervalo_max_segundos` por número, somado pelos números da campanha;
  - respeita a **janela de horário** (pula a noite e os dias fora da janela) e, no oficial, o
    **limite de 24h** (o que passa do limite vai para a janela seguinte);
  - **enquanto envia**, o ritmo usado é o **medido** nos últimos 10 minutos (`sent_at` dos
    destinatários), quando houver pelo menos 20 envios; antes disso, o configurado;
  - devolve `{ terminaEm: Date, motivoDaEspera: null | 'janela' | 'limite_meta' }`.
  - **Na confirmação:** "Leva cerca de 50 min (termina por volta de 15h40)". Se passar de um dia:
    "Leva cerca de 4 dias: seu WhatsApp pode falar com até 250 pessoas novas por dia."
  - **Na tela da campanha rodando:** "Faltam 620 de 1.000 · termina por volta de 15h40", atualizado
    pelo realtime que a tela já usa. Com o limite batido: "Aguardando o limite diário da Meta —
    volta às 09h12" (hora em que o envio mais antigo da janela de 24h sai da conta). Fora da janela
    de horário: "Pausada pela janela de horário — volta às 08h00".
  - Testes da função: ritmo fixo, ritmo medido, travessia de noite, limite de 24h, WAHA com
    intervalo aleatório, lista vazia.
- **Qualidade:** `conferirQualidade(admin, sessao)` faz
  `GET /{phone_id}?fields=quality_rating,whatsapp_business_manager_messaging_limit` e grava as
  colunas do §5.1, com cache de 1 hora (`meta_quality_checked_at`). É chamada:
  - na rota de iniciar e retomar, para cada número do conjunto: se **todos** estiverem `RED`,
    recusa com 409 `qualidade_do_numero_baixa`;
  - em `promoverAgendadas` (`rodada.ts:161-180`), a mesma regra: campanha agendada com todos os
    números vermelhos vai para `paused` com aviso (`channel_number_alert`, `ref_kind = 'meta_phone'`);
  - na escolha do número a cada tique: número `RED` é pulado.
  - `YELLOW` envia e mostra aviso na confirmação. `NA`, `UNKNOWN` ou falha de rede enviam e
    mostram "qualidade ainda não classificada pela Meta". A Fase 5 fecha isso com o cron.
- O limite lido aparece na confirmação: "Seu WhatsApp pode falar com até 250 pessoas novas por
  dia. Esta campanha tem 1.000: vai levar pelo menos 4 dias."

### 5.4 Entregue e lida chegam à campanha (item F3.2b)
- O gatilho `fn_campanha_sincroniza_ack` (baseline:35786-35797) passa a reagir também a mudança de
  `delivered_at` e `read_at`, e não só de `status`. Ele carimba entregue e lida no destinatário
  quando as colunas da mensagem são preenchidas.
- **Ack que chega antes do `message_id`:** a rodada grava `message_id` no destinatário só depois do
  envio, porque a FK exige a mensagem (`rodada.ts:453-466`). O gatilho passa a localizar o
  destinatário por `message_id` **ou** por `new.metadata->>'campaign_recipient_id'`, com
  `organization_id = new.organization_id` **e** `r.conversation_id = new.conversation_id`. A rodada
  já manda esse metadado (`rodada.ts:~418-445`), e ele é reservado (§2).
- **O vínculo nunca se perde:** quando o gatilho acha o destinatário pelo metadado, ele grava
  `message_id = coalesce(r.message_id, new.id)`. Além disso, a gravação do `message_id` pela rodada
  sai da atualização guardada por `status = 'sending'` e vira uma atualização própria, sem guarda
  de status (`… set message_id = $1 where id = $2 and message_id is null`). Sem isso, o gatilho
  move o destinatário para `sent` antes de a rodada gravar, e o `message_id` fica nulo em toda
  campanha, derrubando o F4.2 e a contagem de `cobradas`.
- Teste de ponta a ponta **na ordem real**: o handler marca a mensagem `sent`, o gatilho move o
  destinatário, e só então a rodada grava; o `message_id` tem de estar preenchido. Mais os casos
  entregue, lida, lida antes da entregue e ack antes do `message_id`.

### 5.5 Confirmação do disparo (item F3.4)
"Vão sair N mensagens de **<categoria do modelo>** pelo número X. A Meta cobra cada mensagem direto
no cartão cadastrado na conta do WhatsApp — [tabela de preços da Meta]." Sem valor em reais.

### 5.6 Métricas e atribuição (item F3.5)
- `metricas.ts` ganha, só para campanha oficial: `cobradas` (destinatários cuja mensagem tem
  `pricing_type = 'regular'`), `mensagensPorResposta` e `mensagensPorVenda`. Sem reais.
- **`fn_vendas_da_campanha(p_campaign_id uuid)`**, `security invoker`, `returns table (moeda text, vendas_respondeu int, vendas_sem_resposta int, valor_respondeu_cents bigint, valor_sem_resposta_cents bigint)`,
  com `revoke` de `public, anon` e `grant` a `authenticated`. Dentro dela, `organization_id` é
  filtrado de forma explícita pela organização da própria campanha, além da RLS.
  ```
  venda de C = negócio L (status='won') com L.organization_id = C.organization_id e
    existe destinatário r de C com r.contact_id = L.contact_id, r.sent_at não nulo e
      r.sent_at <= L.closed_at <= r.sent_at + make_interval(days => C.atribuicao_dias)
    e não existe destinatário r2 de outra campanha da mesma organização, com o mesmo contato e
      r.sent_at < r2.sent_at <= L.closed_at                          -- último toque
  respondeu = r.replied_at não nulo e r.replied_at <= L.closed_at
  moeda     = coalesce(L.currency, 'BRL')
  valor     = coalesce(L.value_cents, 0); negócio sem valor conta na quantidade e soma zero
  ```
  - A janela é de 24h × N a partir do envio, não um dia de calendário.
  - Moedas diferentes viram linhas diferentes, sem conversão.
- Erros da Meta agrupados por `last_error_code`, com a frase de `traduzirErroDaMeta`.
- Testes: dentro, fora e na borda exata da janela; último toque com duas campanhas; negócio
  perdido; negócio de outro contato; negócio sem valor; isolamento entre 2 organizações.

### 5.7 Painel de custo do super-admin (itens F3.6a, F3.6b e F3.6c; F3.7 condicional)
- **F3.6a — dados:** tabelas de **plataforma**, sem `organization_id` (padrão de
  `platform_meta_app`: RLS ligada, sem policy, só service role):
  - `platform_meta_precos (categoria, pais, moeda, preco_micros bigint, vigente_desde date, conferido_em date)`,
    PK (categoria, pais, moeda, vigente_desde);
  - `platform_cotacoes (moeda, data, valor_brl numeric(12,6), fonte)`, PK (moeda, data);
  - `channel_sessions.meta_currency text`, gravada por `validateMetaCredentials` na conexão e
    preenchida pelo cron de conferência para quem já está conectado;
  - `platform_meta_app.margem_cambio numeric(5,4) not null default 0.06`.
  - O nome do campo de moeda na Graph **não está confirmado**: o F0.2 mede.
- **F3.6b — crons:**
  - `meta-conferencia-de-custo` (diário, 06h de São Paulo): para cada WABA ativa,
    `pricing_analytics` do **dia UTC anterior** (`granularity=DAILY`,
    `dimensions=PHONE,PRICING_CATEGORY,COUNTRY`, `metric_types=COST,VOLUME`), comparado com a
    estimativa do mesmo dia UTC. A estimativa é a soma de mensagens cobradas × preço vigente do
    país; o país vem do prefixo do telefone do destinatário (`55` → BR; o resto, pelo código E.164
    em `libphonenumber`, se o repo já tiver, senão "outros" com o preço de `pais = '*'`). Na conta
    não BRL, multiplica pela cotação × (1 + margem).
  - **Aviso só quando** a diferença passa de 10% **e** de um piso absoluto de R$ 20 no dia. É aviso
    de plataforma (`organization_id null`, kind `other`, `ref_kind = 'meta_custo'`,
    `ref_id` = id da sessão), com o preço praticado.
  - O parser depende do formato da resposta, que o F0.2 mede. Sem essa medição, o F3.6b não começa.
  - **F3.7** `meta-cotacao` (diário, só se alguma conta não for BRL; condicional à P2): PTAX de
    venda do Banco Central. Fim de semana e feriado usam o último dia útil, e isso **não** é falha.
    Falha de rede mantém a última cotação e registra.
- **F3.6c — tela** `/admin/meta/custos` (`requirePlatformAdmin`), com porta no menu do admin:
  - custo real por dia e número (da Meta) e estimativa por campanha (rotulada "estimativa");
  - tabela de preços editável, com "conferido em";
  - cotações;
  - **os avisos de plataforma `meta_custo`, com "aplicar o preço sugerido" e "resolver"**. É o
    leitor desses avisos: a Central das organizações os exclui de propósito
    (`app/api/v1/ai/inbox/route.ts:4-5,47`).

## 6. Fase 4 — agente lê o que foi enviado
- **F4.1:** teste em `tests/invariants/` que importa `getLeadContext` e roda contra o Postgres do
  `test:db` (padrão de `tests/invariants/service-boundary.test.ts`):
  - cria a conversa, chama `fn_service_begin` e insere uma outbound com
    `sent_at = clock_timestamp() - interval '2 seconds'`, que é o que um app com relógio atrasado
    grava hoje (`_handler.ts:621` usa o relógio do Node);
  - espera-se que **falhe** antes da correção.
  - **Correção:** todo insert de mensagem outbound deixa de mandar `sent_at` e usa o padrão da
    coluna (`DEFAULT now()`, `baseline:1656`), o mesmo relógio do `service_started_at`. Sem mudança
    no contrato de `ServiceBoundary` nem no filtro.
  - Lugares conhecidos: `app/api/v1/messages/_handler.ts:621` e
    `workers/ai-response-worker.ts:1075-1093`. O implementador **lista todos** com
    `grep` por insert em `messages` com `direction: "outbound"` antes de corrigir, e confere quem lê
    `sent_at` do retorno.
  - O teste cobre os dois sentidos: a abertura entra, e a mensagem do atendimento anterior
    continua fora.
  - Se `lib/conversa-do-caso/leitura.ts` usa o mesmo filtro (medir), entra no mesmo teste.
- **F4.2:** a linha de contexto é acrescentada quando o atendimento corrente é o que a campanha
  abriu, ou seja, quando `messages.service_revision` da mensagem de abertura (`campaign_recipients.message_id`)
  é igual a `conversations.service_revision`:
  `Esta conversa começou pela campanha "<nome>". Objetivo: <objetivo_para_agente>.`
  - Teste unitário para a presença, a ausência (campanha sem objetivo) e o atendimento seguinte.

## 7. Fase 5 — portfólio, contas e números (contrato de alto nível)
Detalhada numa revisão desta spec **antes** da fase começar. O que fica fixado:
- `meta_portfolios` e `meta_messaging_accounts`, com `organization_id` e RLS `tenant_isolation_*`.
- `channel_sessions` ganha `messaging_account_id`. As colunas de qualidade já nasceram no F3.0.
- Vários números por organização: sai o `maybeSingle` de `gravar-canal-oficial.ts`;
  `metaSessionForOrg` recebe o `channel_session_id`.
- A fonte principal da qualidade é o cron de reconciliação, que reusa `conferirQualidade`. Os
  webhooks só aceleram. Número vermelho pausa as campanhas dele.

## 8. Fase 6 — token
Só se o F0.2 medir expiração. Contrato mínimo: `meta_token_expires_at`, renovação 7 dias antes e
aviso mais e-mail ao admin se a renovação falhar.

## 9. Decisões do dono (fechadas em 14/12)
- **P1:** só `admin` cria, edita e exclui modelo (como hoje).
- **P2:** PTAX só para conta não BRL; o F3.7 só é feito se o F0.2 mostrar uma conta não BRL.
- **P3:** substituída pela D7 (vazão ≥ 10/s, velocidade por campanha começando em 20/min) e D8
  (tempo estimado).

## 10. Pré-requisito externo: o número oficial conectado (F0.2)
Medido em 14/12: **o banco não tem nenhuma sessão `meta_cloud`** (4 sessões, todas WAHA).
- **D9:** o número entra pelo botão "Conectar com o Facebook" (Embedded Signup), que já existe
  (`feat/meta-embedded-signup`) e grava WABA, número e token cifrado. O dono não cola token.
- **Bloqueio conhecido:** em 13/12 a janela da Meta respondeu "Scalium não pode integrar clientes
  no momento". A doc da Meta liga essa mensagem a solução que não está ativa e a App Review não
  aprovado para `whatsapp_business_management` e `whatsapp_business_messaging`. Se o Embedded
  Signup só abre depois da App Review, os 2 vídeos da revisão precisam de outro caminho (§10.1).
- O F0.2 mede, com o número conectado: qualidade e limite na v22.0, moeda da WABA, `debug_token`,
  uma chamada real de `pricing_analytics` e um payload real de status com `pricing`.
- **Bloqueia:** F3.0 (limite na v22.0), F3.1 (`pricing.type` no payload real), F3.6b, F3.7 e a
  decisão da Fase 6.
- **Exige o número conectado, sem depender da medição:** F2.3 (vídeos) e a prova real do F4.2.
- **Não bloqueia:** o código das Fases 1 e 2 e o laço de vazão (F3.2e), provados com o receptor local.

### 10.1 Caminho até o botão funcionar (decisão do dono pendente)
- **(a)** Gravar os vídeos com o **número de teste da própria Meta** (o que vem no painel do app),
  ligado uma única vez pelo token temporário de 24 h que o painel mostra. O número real nunca passa
  por token; ele entra pelo botão depois da aprovação.
- **(b)** Antes de gravar, tentar de novo o botão com o app em modo de desenvolvimento e a conta do
  dono (que tem papel no app). Se a Meta liberar a integração para quem tem papel no app, (a) não é
  necessário. Não confirmado na doc.

## 11. Testes e gates (por item)
- TDD: o teste nasce vermelho antes do código em schema, rotas, webhook, gatilho, atribuição e F4.1.
- `pnpm typecheck`, `pnpm lint`, `pnpm test:unit` (o exit code é a autoridade) e `pnpm test:db`
  quando o item toca schema; install (`ON_ERROR_STOP=1`) e update do baseline em
  `pgvector/pgvector:pg15`.
- Isolamento entre 2 organizações em toda tabela, FK e função tenant-aware nova.
- Tela: spec Playwright em `tests/e2e/` dirigindo o front, com banco fresco, envs opcionais
  ausentes e a Graph substituída por um receptor local (`META_GRAPH_BASE_URL=http://127.0.0.1:<porta>`).
  Os vídeos do App Review são a prova com a Meta de verdade.

## 12. Fora do escopo
Modelo de autenticação (OTP); cabeçalho de mídia; Instagram; disfarçar promoção (D6).

## 13. Mapa da rodada 1 do plan-critic
B1 → features.json reescrito · B2 → §3.1, §3.2 (exclusão lógica e 409 antes da Meta) ·
B3 → §2 `metaGraphBase` · B4 → §3.2 `syncUmNome`, `id` em `FIELDS` · B5 → §4.1 ·
B6 → §5.4 · B7 → §2 e §5.2 · B8 → §5.3 · B9 → §2 (índice e captura do 23505) e §5.7 (leitor) ·
M1 → §5.1 `meta_status_pendente` · M2 → SQL das FKs compostas · M3 → §1 (F1.0) e §5.3 ·
M4 → §3.2 · M5 → §5.2 · M6 → §5.2 · M7 → `variavel_ausente` · M8 → §6 (default do banco) ·
M9 → §6 · M10 → §3.3 · M11 → §3.1 · M12 → §2 e §3.3 (resolver) · M13 → §3.2 ·
M14 → §3.2 (409) · M15 → §3.2 (upsert e hash) · M16 → §3.2 (mídia recusada) · M17 → §5.6 ·
M18 → §5.7 · M19 → §2 e §5 · M20 → §2 (crons) · M21 → §1 e §10 · M22 → features.json
(F1.2a/b/c, F3.6a/b/c) · M23 → §3.4 · M24 → §5.5 · M25 → §4.2.

## 14. Mapa da rodada 2 do plan-critic
N1 → §5.4 (`coalesce` no gatilho e gravação do `message_id` sem guarda de status) ·
N2 → §5.3 (freio pelo limite do portfólio) · N3 → §2 (evolui o `metaGraphBase` existente em
`lib/channels/meta/`) · N4 → §5.1 (webhook busca de novo depois de inserir o pendente;
`approvedReply`) · N5 → §2 e §3.3 (`ref_kind` por motivo, `ack` no índice, ordem dentro do evento) ·
N6 → §3.1 (sync ignora excluídos; upsert zera `deleted_at`) · N7 → §4.1 e §5.2 (chave por
`waba_id`) · N8 → §5.3 (teto de 30s, ordem por envio, parada no erro; lote do F3.2c condicionado à P3) ·
N9 → §6 (todos os inserts outbound) · N10 → §3.2 (`preparing` e `ready`) · N11 → §2 (metadado
reservado, frases de falha) e §5.4 (`conversation_id`) · N12 → §3.2 (filtro `name=` NÃO
CONFIRMADO, alternativa) · N13 → §10 · N14 → features.json (F3.2 dividido em três) · N15 → §3.3
(`status_event_at`) · N16 → §5.1 (revoke).
