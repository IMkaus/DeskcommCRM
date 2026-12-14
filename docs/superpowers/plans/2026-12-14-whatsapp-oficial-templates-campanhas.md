# WhatsApp oficial: templates, campanha oficial, contexto do agente e contas/qualidade

> Plano combinado com o dono em 13/12/2026 e escrito em 14/12/2026.
> Branch base: `feat/meta-embedded-signup` (worktree `C:\CRM-Scalium-meta`).
> Lista de entregas executável: `2026-12-14-whatsapp-oficial.features.json` (mesma pasta).
> Nível: **L3** (credencial, schema, cobrança de mensagens). Valem o `CLAUDE.md` do repo e o global.

## 1. Objetivo

Quem usa o CRM Scalium com a API oficial do WhatsApp consegue, **sem sair do CRM e sem ajuda**:

1. Criar, editar, acompanhar e excluir templates da Meta, vendo a categoria que a Meta atribuiu
   (utilidade, marketing ou autenticação), o status (em análise, aprovado, recusado com motivo,
   pausado) e quanto custa cada envio.
2. Abrir conversa com um contato fora da janela de 24h escolhendo um template no próprio campo de
   mensagem.
3. Disparar campanha para centenas ou milhares de leads com template, com teto de gasto e métricas
   de gasto, entregues, lidas, respostas e vendas atribuídas.
4. Ter o agente de IA lendo exatamente o texto que o lead recebeu (template renderizado), sabendo
   que a conversa nasceu da campanha X, além da base de conhecimento e do system prompt.
5. Ver a hierarquia portfólio (BM) → conta de mensagens (WABA) → números, com a qualidade de cada
   número ao vivo e o limite de mensagens do portfólio, com aviso e pausa automática quando a
   qualidade cai.

Depois das fases 1 e 2 dá para gravar os **2 vídeos do App Review** (enviar e receber mensagem;
criar template) e publicar o app em modo Live. É isso que destrava o botão "Conectar com o Facebook"
para clientes.

## 2. O que já existe (lido no código em 14/12; o que não foi lido está marcado)

| Peça | Onde | Estado |
|---|---|---|
| Espelho de templates (só leitura) | `lib/channels/meta/template-sync.ts`, `GET/POST/PATCH app/api/v1/channels/templates` | Funciona. Não cria, não edita e não exclui na Meta. |
| Envio de template | `send-template.ts`, `send-template-for-session.ts`, `build-components.ts`, `template-contract.ts` | Funciona com template aprovado. |
| Texto final do template | `lib/channels/meta/render-template.ts` (`renderTemplateBody`) | Existe, mas **só o caminho da IA** usa (`inbound-turn.ts:2753`). O envio manual grava `body = input.body`, que o front pode mandar vazio. Fase 4 fecha isso. |
| Colunas de template na mensagem | `messages.template_name`, `template_language` (`_handler.ts:~926`) | Gravadas no envio. Não há `template_id`, categoria nem campanha. |
| Status da Meta → mensagem | `lib/channels/meta/status-update.ts` | Grava `delivered_at` e `read_at` na mensagem. |
| Mensagem → destinatário da campanha | gatilho em `campaign_recipients` (baseline ~l.35823) | Leva entregue/lida/falha ao destinatário. **Não verificado no canal oficial com campanha real.** |
| Funil da campanha | `lib/campanhas/metricas.ts`, `app/api/v1/campaigns/[id]/metrics` | Conta por carimbo (enviada → entregue → lida → respondida). Sem gasto e sem venda. |
| Campanha | `lib/campanhas/rodada.ts` (~l.433), `acoes.ts` (~l.447) | Envia `type:"text"`. **No canal oficial, fora das 24h, a Meta recusa.** |
| Janela fechada no inbox | `components/inbox/JanelaFechadaAviso.tsx` | Já oferece templates aprovados. A Fase 2 transforma isso em fluxo de verdade. |
| Histórico do agente | `lib/agent-engine/edge/crm/get-lead-context.ts:230-247` | Lê inbound e outbound sem filtro de remetente, então lê o que um humano escreveu. Outbound só entra se `sent_at >= conversations.service_started_at`. |
| Risco do `service_started_at` | baseline ~l.19357-19361 (`clock_timestamp()` do banco) × `sent_at` do app (`_handler.ts:621`, relógio do Node) | Se o relógio do app estiver atrás do banco, a mensagem de abertura fica **fora** do histórico do agente. **Provar com teste na Fase 4.** |
| Webhook Meta | `lib/channels/meta/webhook.ts` | Trata `messages` (com `statuses[]`) e `message_template_status_update`. Não trata `phone_number_quality_update`, `business_capability_update`, `account_alerts` nem `template_category_update`. Não lê `pricing`. |
| Canal oficial por organização | `gravar-canal-oficial.ts` (`maybeSingle`) | **Um só.** A Fase 5 abre para vários números. |
| Qualidade do número | `validate-credentials.ts` | Lida só na conexão, não guardada. |
| Telas | `/app/connections` (Canais; os templates Meta moram aqui), `/app/campaigns`, `/app/templates` (= "Respostas rápidas", **não** são os da Meta) | O nome "Templates" fica para os da Meta (comentário em `lib/navigation/catalogo.ts:172`). |

## 3. Decisões que a sessão de amanhã fecha ANTES da spec (usar `grilling`)

1. **Dono do portfólio.** Cada cliente conecta o próprio BM (Embedded Signup, padrão de Tech
   Provider) ou os números ficam no BM da Scalium? Recomendação: o BM é do cliente e a Scalium é
   Tech Provider. O limite de mensagens e a qualidade são do portfólio, então misturar clientes no
   mesmo BM faz um cliente ruim derrubar os outros.
2. **Ordem.** Recomendação: 0 → 1 → 2 → **gravar vídeos** → 3 → 4 → 5 → 6. Os vídeos só precisam de
   1 e 2, e quanto antes o app ficar Live, antes o botão funciona.
3. **Regra de atribuição de venda.** Proposta: o contato recebeu o disparo e o negócio dele foi
   ganho em até N dias (padrão 7, ajustável por campanha). Conta como "respondeu e ganhou" e como
   "ganhou sem responder", separados.
4. **Teto de gasto.** Em reais por campanha. Ao atingir, a campanha pausa e abre aviso na Central.
5. **Template de utilidade** (decidido em 13/12; não reabrir): o editor é **neutro**. Quem cria
   escreve o que quiser e o CRM envia. O CRM mostra a categoria que a Meta atribuiu, avisa quando
   ela muda e mostra o custo. **Não** há assistente que reescreve marketing para parecer utilidade,
   nem selo de "template barato". O dono assumiu o risco de recategorização na redação dele.

## 4. Fases

Cada fase vira itens em `…features.json`, cada um com critério de aceite que se mede (comando ou
prova pela tela). Nada fica "pronto" sem a prova anexada.

### Fase 0. Provas e verificação na doc (sem código de produto)
- Ler na doc da Meta (devtools_docs; o MCP meta-devtools é de outra conta e só a leitura de doc
  pública é permitida): criar, editar e excluir template (`POST /{waba}/message_templates`,
  `POST /{template_id}`, `DELETE`), limites de edição, `template_category_update`, campo `pricing`
  em `statuses[]` (modelo por mensagem), endpoint de análise de preço da WABA, `quality_rating`,
  `whatsapp_business_manager_messaging_limit`, webhooks `phone_number_quality_update`,
  `business_capability_update` e `account_alerts`. Registrar em `docs/research/meta-cloud-api-2026-12.md`
  com link e data. O que não estiver na doc fica "não confirmado".
- Medir com o número conectado por token manual: `GET /{phone_id}?fields=quality_rating,…` e
  `debug_token` (`expires_at`) do token. Esse resultado decide a Fase 6.

### Fase 1. Templates da Meta dentro do CRM (necessária para o vídeo 2)
Backend:
- `POST/PATCH/DELETE app/api/v1/channels/templates` → Graph. Zod no corpo. RBAC: manager ou acima.
  Auditoria `meta.template_created|updated|deleted`. Erro da Meta traduzido para pt-BR.
- `meta_templates` ganha (migration + apêndice do baseline + MANIFEST): `category_meta` (a que a
  Meta atribuiu), `category_requested`, `rejected_reason`, `quality_score`, `previous_category`,
  `category_changed_at`.
- Webhook: `message_template_status_update` grava o motivo; `template_category_update` grava a
  mudança e abre aviso na Central (`agent_inbox_items`).
UX (tela em Canais › Templates; porta no `NAV_CATALOG`):
- Lista com filtro por status e categoria, selo de categoria **da Meta**, contagem de uso e custo
  estimado por envio.
- Editor em duas colunas: formulário à esquerda e **prévia de bolha do WhatsApp ao vivo** à
  direita, com as variáveis preenchidas pelos exemplos.
- Variáveis por botão "+ variável", com nome legível ("primeiro nome") e exemplo obrigatório (a
  Meta exige exemplo).
- Cabeçalho de texto ou mídia, rodapé e botões (resposta rápida, link, ligação), dentro dos limites
  da Meta e com contador de caracteres.
- Categoria pedida explicada em uma linha cada. Depois do envio, a tela mostra o que a Meta
  decidiu, e se foi diferente do pedido, explica em linguagem simples.
- Linha do tempo do status: enviado para análise, aprovado ou recusado (com motivo e "como
  corrigir"), pausado ou desativado.
- Estado vazio que ensina, com 3 modelos de partida de utilidade genuína (confirmação de
  agendamento, lembrete, pós-atendimento).

### Fase 2. Abrir conversa com template pelo campo de mensagem (necessária para o vídeo 1)
- No composer, com janela fechada ou contato novo: botão **"Começar com template"**, que abre um
  seletor com busca, categoria e custo. O formulário de variáveis vem **pré-preenchido com campos do
  contato** (nome, etc.) e editável, com prévia final antes de enviar.
- "Nova conversa" a partir do contato ou do lead, sem conversa anterior, também passa por template.
- A mensagem grava `body` = `renderTemplateBody(...)` (o texto exato que o lead lê), `template_id`,
  categoria e língua.
- Janela de 24h visível no cabeçalho da conversa ("janela aberta até 14h32" ou "fechada: só
  template").

### ▶ Gravar os vídeos do App Review (depois de 1 e 2)
- Roteiro, em `docs/runbooks/meta-app-review.md`: vídeo 1 conecta o número (token manual), envia
  template, recebe a resposta e responde dentro da janela; vídeo 2 cria template, mostra a análise
  e o aprovado. Em inglês na interface? Confirmar na doc se a Meta exige legenda ou idioma.
- Usar a skill `reels-scalium` só se houver narração. Prioridade é a clareza do fluxo, gravado na
  tela real em produção (`crm.scaliumhub.app.br`).
- Enviar pela Análise do app e publicar Live. **Quem envia e aceita os termos é o dono.**

### Fase 3. Campanha com template, gasto e vendas
- Assistente de campanha, passo "Mensagem": no canal oficial, escolher template aprovado (texto
  livre bloqueado, com a explicação), mapear cada variável para campo do contato ou valor fixo, e
  prévia com 3 contatos reais da lista.
- Passo "Custo": estimativa (destinatários elegíveis × preço da categoria para o país), teto de
  gasto obrigatório e aviso se a qualidade do número estiver amarela ou vermelha.
- `rodada.ts` e `acoes.ts` enviam `type:"template"` no canal oficial, com variáveis por contato,
  respeitando o limite de mensagens do portfólio (substitui o ritmo anti-banimento do WAHA nesse
  canal).
- Gasto: gravar `pricing` de `statuses[]` (categoria, se é cobrado e modelo) por mensagem e somar
  com o preço. Pausar ao atingir o teto e abrir aviso na Central.
- Métricas na tela da campanha: funil enviadas → entregues → lidas → respondidas → vendas
  (atribuição da decisão 3), gasto total, custo por resposta e custo por venda. Erros da Meta
  agrupados por motivo (131026, 131049…), em português. Usar a skill `dataviz` nos gráficos.

### Fase 4. Agente lê o que foi enviado
- Teste que **prova ou derruba** o risco do `service_started_at`: abertura outbound de campanha e
  template manual precisam aparecer em `get-lead-context` e `conversa-do-caso/leitura.ts`. Se
  falhar, corrigir na causa (por exemplo, `sent_at` com o mesmo relógio do banco, ou o limite
  comparando com tolerância) e cobrir os dois lados.
- Toda mensagem de template e de campanha grava o `body` renderizado (já feito na Fase 2 e na 3; aqui
  se prova pelo agente).
- Contexto: quando a conversa nasceu de campanha, o turno do agente recebe uma linha "Esta conversa
  começou pela campanha <nome>: <objetivo>". A campanha ganha o campo **"Objetivo para o agente"**
  (texto curto).
- Prova: conversa real no número de teste, com a resposta do agente citando o que foi disparado.

### Fase 5. Portfólio → contas de mensagens → números, qualidade ao vivo
- Modelo (migration tripla): `meta_portfolios`, `meta_messaging_accounts` (antigo WABA, com o token
  da conta), `channel_sessions` aponta para a conta e guarda `quality_rating`,
  `quality_updated_at`, `messaging_limit_tier` e `name_status`. Tudo com `organization_id` e RLS.
  Teste de isolamento entre 2 organizações.
- Vários números por organização: tirar o `maybeSingle` de `gravar-canal-oficial.ts`, com o
  número único por `meta_phone_number_id` (o índice já existe).
- Webhooks `phone_number_quality_update`, `business_capability_update` e `account_alerts`, mais um
  cron de reconciliação que faz GET de qualidade e limite a cada X horas (o webhook pode falhar).
- Vermelho: pausa as campanhas daquele número e abre aviso na Central. Amarelo: aviso. Templates
  aparecem **por conta de mensagens** (compartilhados entre os números dela).
- Tela "Números e contas" em Canais: árvore portfólio → conta → números, com selo de qualidade
  (verde, amarelo ou vermelho), limite de mensagens/24h e uso, contagem de templates (x/250 ou
  x/6.000) e "o que fazer" em cada alerta.

### Fase 6. Token (só se a Fase 0 mostrar que expira)
- Guardar `expires_at`. Cron de renovação antes do vencimento. Se a renovação falhar: aviso na
  Central e e-mail para o admin. Nunca token em log ou query string. Cifrado como já é.

## 5. UX: como garantir que fique muito bem feita e fácil

Ordem obrigatória por tela (Fases 1, 2, 3 e 5):

1. **`superpowers:brainstorming`** com o dono para fluxo e textos (curto; as decisões da §3 já
   saem fechadas).
2. **Agente `ui-reviewer` Fase A** (opus, L3) ataca o briefing da tela **antes** de codar.
3. **`frontend-design`** para a direção. Seguir a direção oficial da Scalium (memória: monocromática,
   WhatsApp na conversa) e os tokens de `app/globals.css`. Nada de shadcn genérico. Usar
   `mcp__plugin_21st_21st__find` só para estrutura de componente (editor com prévia, wizard,
   seletor), nunca para o visual de outro produto.
4. Implementar com os componentes que o CRM já tem (composer, Central, EstadoDaCampanha).
5. **`impeccable`** no polimento: hierarquia, estados vazio, carregando, erro e sucesso, foco e
   teclado, mobile, microcopy.
6. **`mcp__plugin_21st_21st__check`** nos arquivos de tela alterados. Corrigir o que se aplica.
7. **Agente `ui-reviewer` Fase B** (tela renderizada) e **Fase C** (percorre como usuário novo).
8. **QA visual com recurso real** (doutrina do `CLAUDE.md`): spec Playwright em `tests/e2e/`
   dirigindo o front, medidas por `getBoundingClientRect`/`getComputedStyle`, screenshot em
   `.superpowers/evidence/`, com banco fresco do `baseline.sql` e envs opcionais ausentes. A
   jornada entra em `docs/testing/user-journey-map.md`.
9. Microcopy em pt-BR revisada com `humanizer` (sem jargão: "conta do WhatsApp", não "WABA";
   "análise da Meta", não "PENDING").

Regras de UX que valem para todas as telas:
- Toda ação da Meta que demora (análise de template) mostra o **estado e o próximo passo**, nunca
  um spinner sem fim.
- Todo erro da Meta vira frase em português com "o que fazer", sem código cru, que fica num
  "detalhes" recolhido.
- Custo aparece **antes** de enviar, nunca só depois.
- O que não pode ser feito (texto livre fora da janela, template não aprovado) aparece desabilitado
  com o motivo, e não escondido.
- Nenhuma tela sem porta: `lib/navigation/catalogo.ts` (DoD 14).
- Living System Checklist (`sistema-vivo`, DoD 13) respondido por feature.

## 6. Processo de engenharia (L3)

- Início: agente `repo-steward` cria worktree e branch a partir da `feat/meta-embedded-signup`
  atualizada com a `main` do fork (regra de higiene de branches).
- Spec técnica em `docs/specs/` (contratos de API, schema, eventos, erros), atacada pelo
  **`plan-critic`** (no máximo 2 rodadas; depois escala para o dono).
- **TDD estrito** (`superpowers:test-driven-development`) em backend, webhook, migrations e regras
  de custo e atribuição.
- Migrations: arquivo em `supabase/migrations/` (número via
  `ls … | grep -oE '_[0-9]{4}_' | sort -n | tail -1`, mais `pnpm checar:colisao-de-migration`),
  apêndice idempotente no `baseline.sql` e linha no MANIFEST. Função nova revoga `public` e `anon`.
  Provar install e update em `pgvector/pgvector:pg15` e rodar `pnpm test:db`.
- Execução: `superpowers:subagent-driven-development` só para itens independentes. **Revisão por
  fase** pelo agente `reviewer` (opus high; mexe em dinheiro e isolamento entre clientes), no máximo
  2 rodadas de correção.
- Gate por item: `pnpm typecheck`, `pnpm lint`, `pnpm test:unit` com **exit code** como autoridade
  (ver o `CLAUDE.md`), `pnpm test:db` quando tocar schema e `pnpm test:e2e` da spec da tela.
- Commits Conventional, pequenos. Sem `--no-verify`. Fragmento em `.changes/` quando muda
  comportamento visível.
- Deploy: VPS (`crm.scaliumhub.app.br`). O dono autorizou deploy em 28/11, mas aplicar migration
  em produção segue o ritual (prova em banco descartável antes). Confirmar com o dono na hora.
- Segredos: chave do app e tokens o dono digita no CRM, nunca no chat nem em arquivo.

## 7. Loop de entrega (maker ≠ checker)

Para cada item de `…features.json`, em ordem, sem pular:

1. **Implementar** (thread principal ou subagente implementador, com o briefing do contrato de
   delegação: objetivo, escopo de arquivos, critério de pronto, evidência e o que é desconhecido;
   skill `ponytail` full).
2. **Verificar** com um agente separado, de contexto limpo, que **só lê e roda** (sem Edit/Write):
   executa os `acceptance` do item ao pé da letra e tenta quebrar. Responde PASS ou FAIL com a saída.
3. FAIL: volta ao 1 com o achado (no máximo 3 voltas; depois para e escala ao dono).
4. PASS: marcar `"passes": true` e `"evidence"` no JSON, e fazer commit.
5. Fim de fase: `reviewer` sobre o diff da fase e, se tiver tela, `ui-reviewer` B e C. Depois,
   checkpoint para o dono aprovar antes da próxima fase (as fases 3 e 5 mexem em dinheiro e
   isolamento).

O loop pode rodar como **Workflow** (quando o dono pedir com essas palavras) com uma fase por
execução: implementar, verificar e revisar, até ~8 agentes. Ou como execução direta na sessão com
`superpowers:executing-plans`.

## 8. Fora do escopo

- Disfarçar conteúdo promocional para mudar de categoria (§3, decisão 5).
- Instagram e agendamento de posts (outro plano).
- Coexistência (app WhatsApp Business no mesmo número) além do que já existe.
