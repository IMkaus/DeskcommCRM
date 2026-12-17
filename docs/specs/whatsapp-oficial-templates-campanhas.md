# Spec técnica: WhatsApp oficial — modelos, conversa, campanha e agente (v6)

> v6, 17/12/2026. Substitui a v5. O fork foi atualizado com o upstream e grande parte da v5 já
> existe lá. Esta versão descreve **só o que falta**, como acréscimo em arquivos que existem.
> Base: branch `feat/meta-oficial-dez`. Histórico da v5: `git log -- <este arquivo>`.
> Fontes da Meta: `docs/research/meta-cloud-api-2026-12.md` e `docs/research/meta-midia-e-coexistencia-2026-12.md`.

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
| D10 | **Mídia no modelo (14/12, v5):** o modelo criado no CRM leva imagem, vídeo ou documento no cabeçalho, junto do texto. O sync traz texto, botões **e a mídia de exemplo** dos modelos que já existem na conta. | §3.5. Áudio não aparece como formato de cabeçalho na doc da Meta: a tela não oferece e explica por quê. |
| D11 | **Modelo e janela na conversa (14/12, v5):** a bolha de mensagem enviada como modelo é diferente da comum; conversa de número oficial mostra se a janela de 24h está aberta; fechada, a escrita livre fica bloqueada e só o envio de modelo fica liberado. | §4.2. |
| D12 | **Coexistência desde o começo (14/12, v5):** o mesmo número no app WhatsApp Business e na API oficial tem de funcionar bem. | §4.3 (itens F2.4–F2.6). |
| D13 | **Quem vê os modelos (Q1, 14/12):** gerente e atendente veem e usam os modelos (conversa e campanha), sem alterar nada. Só `admin` cria, edita e exclui. | §3.4: lista somente leitura fora da área de Conexões. |
| D14 | **Tela do modelo (14/12):** passo a passo para leigo é a entrada padrão, com link "editar tudo numa página" para a versão da equipe. Cinco modelos prontos fixos no código. [Data] e [Horário] só no envio individual (Q2). A Central avisa também a aprovação (Q3). A categoria aparece com os nomes da Meta, Marketing e Utilidade, cada um com uma linha de explicação (Q4). | §3.4. Protótipo: https://claude.ai/artifact/3BnPUtgAykHLktXS2KJc9K |

**Ajustes aprovados pelo dono em 17/12** ("pode seguir aproveitando a tela do original"):
- D15: as variáveis continuam `{{1}}`, `{{2}}` por baixo; o passo a passo mostra o nome do campo.
- D16: até 3 botões. D17: a categoria Autenticação fica fora do passo a passo (a versão da equipe mantém).
- D7 revista na técnica, não no resultado: 10 mensagens/s por número continua sendo o aceite, mas na
  rajada que já existe (`lib/campanhas/rajada.ts`), sem laço novo no worker (§4.1).

## 1. O que já existe e não se refaz
| Assunto | Onde |
|---|---|
| Criar, editar, apagar, sincronizar modelo | `app/api/v1/channels/templates/route.ts`, `lib/channels/gestao-de-modelos.ts`, `lib/channels/meta/template-sync.ts` |
| Limites, leitura e montagem do conteúdo | `lib/channels/limites-do-modelo.ts`, `lib/channels/template-conteudo.ts` |
| Upload da imagem de exemplo (Resumable Upload) | `lib/channels/meta/midia-do-modelo.ts`, `lib/channels/templates-midia.ts` |
| Texto do modelo renderizado | `lib/channels/meta/render-template.ts` (`renderTemplateBody`) |
| Selo e régua da janela de 24h, composer travado, modelo com a janela fechada | `lib/channels/janela.ts`, `JanelaSelo.tsx`, `JanelaFechadaAviso.tsx` |
| Eco do celular, que pausa a IA; contatos do celular | `lib/channels/meta/ingest.ts`, `lib/contacts/agenda-do-celular.ts` |
| Campanha com modelo, rajada, rodízio, resgate, funil, erros da Meta | `lib/campanhas/*` |
| Base da Graph trocável para teste | `lib/channels/meta/graph-base.ts` (`META_GRAPH_BASE_URL`) |

**Regra do espelho, que não se quebra:** linha de modelo do canal oficial direto tem
`channel_session_id IS NULL` e `waba_id = channel_sessions.meta_waba_id` (`linha-do-espelho.ts`).
O sync não passa a gravar `channel_session_id`. Não há `template_id` em `messages` nem em `campaigns`:
o vínculo continua sendo nome + idioma + conexão.

**Vale para tudo:** TDD; migration + apêndice idempotente no `baseline.sql` (antes do bloco final da
9651) + linha de manifesto, com número próprio do fork a partir de `9800` (o upstream está em 9741 e
andando); `organization_id` filtrado em toda consulta com service role; nenhuma frase em dinheiro da
Meta fora de `/admin`; erro de banco nunca vira "está tudo bem" (loga e falha, ou degrada dizendo).

## 2. Fase 1 — modelos

### 2.1 Colunas (F1.1) — migration `9800_modelo_categoria_campos_e_midia`
`meta_templates` ganha, tudo anulável e `add column if not exists`:
`category_requested text`, `previous_category text`, `category_changed_at timestamptz`,
`status_event_at timestamptz`, `field_map jsonb`, `header_media_path text`, `header_media_mime text`.
- `field_map` = `{ "corpo": "<texto do BODY>", "campos": { "1": "primeiro_nome", "2": "data" } }`. Só
  vale enquanto `corpo` for igual ao BODY atual: modelo alterado no painel da Meta perde o mapa na
  leitura, sem job de limpeza. Função pura `camposDoModelo(linha)`.
- O upsert do sync **não** inclui nenhuma das sete colunas no objeto gravado, exceto
  `previous_category`/`category_changed_at`, e só quando a categoria lida difere da gravada.
- Criar e editar pela tela gravam `category_requested`, `field_map` e a mídia depois do `ok` da Meta.

### 2.2 Webhook (F1.2)
Em `lib/channels/meta/webhook.ts` + `app/api/v1/webhooks/meta/[token]/route.ts`:
- `message_template_status_update` grava `status_event_at` = `entry.time`; evento mais antigo que o
  gravado é ignorado (comparação no `WHERE` do update, não em leitura prévia). Evento sem
  `entry.time` aplica e não mexe na coluna. `rejection_info.recommendation` entra no motivo.
- `template_category_update`: com `previous_category` = mudança feita → grava `category`,
  `previous_category`, `category_changed_at`. Com `correct_category` e sem `previous_category` =
  aviso prévio → só abre aviso na Central, sem trocar a categoria.
- `message_template_quality_update` → `quality_score`.
- Aviso na Central reusa `lib/channels/meta/aviso-do-modelo.ts`: mudança de categoria (frase "A Meta
  mudou a categoria do modelo X de Utilidade para Marketing; a cobrança muda"), e fechamento
  automático dos avisos abertos daquele modelo quando ele volta a `APPROVED`.
- Todo update casa por `waba_id + name + language` nas linhas do canal oficial, por organização da
  sessão resolvida pelo token do caminho, como hoje.

### 2.3 Modelo em uso por campanha (F1.3)
Função nova `campanhasQueUsamOModelo({org, conexão ou waba, nome, idioma})`: campanhas em `preparing,
ready, scheduled, running, paused`. `executarGestao` a chama **antes** dos dois ramos, editar e apagar, e
`confirmado: true` não a fura → 409 com código próprio, `template_in_use_by_campaign`, e o nome da
campanha. A tela mostra "A campanha X usa este modelo. Cancele ou conclua a campanha antes" sem botão de
confirmar (o `template_in_use` confirmável viraria um laço).
Rascunho não bloqueia. Erro na leitura recusa a operação. `usosDoModelo` (confirmável) fica como está.

### 2.4 Mídia (F1.4)
- `templates-midia.ts` e `midia-do-modelo.ts` aceitam também **MP4 até 16 MB** e **PDF até 16 MB**,
  com conferência dos primeiros bytes como já é feito para imagem. Áudio não entra: a tela diz "A Meta
  não aceita áudio em modelo".
- `montarComponents`/`lerConteudo` tratam HEADER `VIDEO` e `DOCUMENT` além de `IMAGE`.
- O caminho do arquivo (`{org}/templates/{uuid}.{ext}`) e o tipo ficam em `header_media_*`.
- **Sync traz a mídia de exemplo (D10):** depois do upsert, até 20 modelos por rodada com HEADER de
  mídia e `header_media_path` nulo são baixados de `example.header_handle[0]`: só `https`, host
  terminando em `.whatsapp.net`, `.fbcdn.net` ou `.fbsbx.com`, sem redirecionar para outro host, 16 MB
  de teto lido em fluxo, bytes conferidos. Falha loga e deixa nulo, e a próxima sincronização tenta de
  novo; nunca derruba o sync.

### 2.5 Telas (F1.5 e F1.6)
- **`/app/modelos`** ("Modelos de mensagem"), no `NAV_CATALOG` com `minRole: "agent"`, grupo crm, seção "Preparar a venda". *(Decidido na implementação, 17/12: o grupo Canais é só de quem administra, e o atendente também precisa ver os modelos.)*
  Lista legível: nome em português a partir do slug, estado em frase com o próximo passo, categoria com
  nome da Meta e uma linha de explicação, busca e filtro por estado, "Conferir agora" (admin).
  Quem não é admin vê "Só quem administra a conta cria e altera modelos" e nenhuma ação de escrita.
  Sem canal oficial conectado: estado vazio que explica e, para admin, leva a Conexões.
- **`/app/modelos/novo`** e **`/app/modelos/editar?name=&language=`** (admin): o passo a passo.
  1. Ponto de partida: 5 modelos prontos (`lib/channels/meta/modelos-prontos.ts`) + começar do zero
     com a categoria explicada. 2. Mensagem, com botões de campo. 3. Mídia opcional. 4. Botões (até 3
     respostas rápidas). 5. Revisar: nome legível (gera o slug), categoria, enviar para análise.
- **Campos** (`lib/channels/meta/campos-do-modelo.ts`), tabela única usada na tela, no exemplo exigido
  pela Meta, no preenchimento da conversa e no mapa da campanha:
  `primeiro_nome` (Nome do cliente, "Maria"), `nome_completo` (Nome completo, "Maria Souza"), `data`
  (Data, "18/12"), `horario` (Horário, "14h30"). Os dois últimos marcam o modelo como **só envio
  individual**: a campanha o mostra desabilitado com o motivo.
  A tela edita texto com `[Nome do cliente]`; `paraPosicional(texto)` troca por `{{1}}`… na ordem em
  que aparecem (campo repetido reusa o número) e devolve o `field_map`. `[...]` desconhecido é erro no campo.
- O passo a passo produz os mesmos dados do formulário atual e chama a mesma rota. O link **"Editar tudo
  numa página"** abre o formulário do original com o que já foi digitado. Modelo com `field_map` válido
  reabre no passo a passo; os outros, no formulário. Modelo com partes que o CRM não edita mostra "Edite
  no Gerenciador do WhatsApp".
- Rascunho no `localStorage` por organização. Prévia ao lado no computador
  e recolhível no celular. Texto preservado em qualquer erro; rede sem resposta orienta
  "Conferir agora" em vez de reenviar.
- A aba Conexões › Oficial › Modelos continua existindo para o admin e ganha o link para `/app/modelos`.
- **Editar (Fase A das telas, 17/12).** Modelo em análise não mostra Editar. Nos demais, salvar pede
  confirmação: "Ao salvar, a Meta analisa de novo. Até aprovar, este modelo não pode ser enviado", e diz o
  limite da Meta para modelo aprovado (1 edição em 24 h, 10 em 30 dias). Apagar diz que o nome fica
  bloqueado por 30 dias.
- **Formulário de uma página:** ao abrir um modelo com `field_map`, avisa "Nesta página os campos aparecem
  como números"; o mapa é preservado se os `{{n}}` do corpo continuarem os mesmos, senão é descartado.
- **Carregando, falha e vazio são três estados** na lista e no seletor; falha tem "Tentar de novo".
- `[Data]`/`[Horário]` avisam ao inserir: "Este modelo não poderá ser usado em campanha".
- Só existe uma prévia na tela nova: o balão de WhatsApp de `PreviaDaDefinicao`, com os campos como
  etiquetas de nome, nunca `{{1}}`. No celular, vem antes do botão de enviar.
- Campos com rótulo visível, 44 px de toque e 16 px de texto no celular; envio de arquivo alcançável pelo
  teclado; erro ligado ao campo (`aria-describedby`, `aria-invalid`).
- Depois de enviar: tela final "Enviado para análise; avisamos na Central quando a Meta responder".

## 3. Fase 2 — conversa

- **F2.1 O servidor escreve o texto.** No ramo `template` de `_handler.ts`, quando a chamada vem de
  usuário ou `api_token` e o modelo está no espelho, `body` e a prévia da conversa = `renderTemplateBody(...)`, e o
  `body` do cliente é ignorado (`sendMessageSchema` deixa de exigir `body` em `type: "template"`). IA,
  campanha, follow-up e lembrete já mandam renderizado e seguem iguais. `template_name` e
  `template_language` passam a ser gravados no insert, para a bolha dizer qual modelo mesmo na falha.
- **F2.2 Mídia do cabeçalho sem colar link.** Uma função, `completarMidiaDoCabecalho(linha, values)`:
  slot de mídia do cabeçalho sem valor + `header_media_path` que começa com `{org}/templates/` → valor =
  URL curta assinada na hora. Chamada onde os valores viram payload de envio, e "mídia guardada" passa a ser aceita
  pelos validadores que hoje recusam antes disso: `conferir-definicao.ts`, `campanhas/modelo.ts`,
  `lembrete-por-modelo.ts`, `followup-turn.ts`. Um teste por caminho (conversa, campanha, IA, follow-up, lembrete).
  **A mensagem não guarda o arquivo em `media_storage_path`:** anonimizar um contato e a retenção apagam todo
  caminho dessa coluna, e o arquivo é compartilhado. Ela guarda `metadata.template_media = { path, mime }`,
  escrito só pelo servidor (o do cliente é descartado), e a rota que assina a mídia da mensagem aceita esse
  caminho apenas com o prefixo `{org}/templates/` **e** `isMediaPathInOrganization` (o prefixo sozinho
  deixa passar `..`), na rota e em `completarMidiaDoCabecalho`. Teste: anonimizar o contato não enfileira o arquivo do modelo.
- **F2.3 Janela fechada também barra a pessoa no servidor.** O 422 `janela_fechada` passa a valer para
  `user` e para a mensagem agendada (`lib/agendamento-mensagem/envio.ts`, cujo cabeçalho já promete isso;
  ela termina com motivo legível). A regra de automação e o envio institucional seguem como estão.
- **F2.4 Modelo fora do espelho.** Só para `user` e `api_token`, e só no canal oficial direto: uma
  sincronização e, se continuar ausente, 422 `modelo_nao_encontrado` antes do insert. Erro de rede na
  sincronização não barra (segue como hoje). Depois de uma sincronização, a CONEXÃO fica 60 s sem outra
  (não o nome: o espelho daquela conta está fresco para todos, e um token com nomes inventados não faz uma
  chamada à Meta por nome); sincronização ou releitura que falhou também espera, e nunca vira recusa.
  Campanha, IA e follow-up seguem como hoje; na campanha, `template_missing` entra em `CODIGO_DO_PRE_VOO`
  e `DO_ENVIO_INTEIRO`, para pausar o envio em vez de falhar destinatário por destinatário.
- **F2.5 Nova conversa no número oficial.** Um painel só, nesta ordem: para quem → por qual número (só
  aparece com 2 ou mais) → mensagem ou modelo. Número oficial sem janela aberta troca a caixa de texto
  pelo seletor. O estado da janela vem de `last_inbound_at` da conversa existente daquele contato naquele
  número; contato sem conversa = janela fechada. Se a conversa for criada e o modelo não sair, a tela abre
  a conversa e diz que o modelo não foi enviado. As respostas rápidas deixam de se chamar "Modelo de
  mensagem" e viram "Usar resposta rápida".
- **F2.6 Seletor.** Um componente só, usado na janela fechada e na nova conversa (embutido, sem outro
  diálogo): folha inferior no celular, diálogo no computador. Busca; cada item mostra nome legível, começo
  do texto e categoria em linguagem simples. Campos já preenchidos pelo `field_map` e editáveis; contato
  sem nome = campo vazio e obrigatório; sem `field_map` = "Campo 1", com o exemplo aprovado como dica.
  Com `header_media_path`: miniatura, sem campo de link. Prévia com os valores. Estados: carregando;
  falha com "Tentar de novo"; nenhum aprovado mas N em análise; nenhum modelo (admin: leva a
  `/app/modelos`; atendente: "Peça a quem administra a conta"); busca sem resultado; envio aceito com
  `failed` (já tratado hoje, preservar). Também abre com a janela aberta, pelo menu do composer
  ("Enviar modelo").
- **F2.7 Histórico do celular (C2).** Depois de um onboarding em coexistência, dois pedidos a
  `POST /{phone_id}/smb_app_data` (`smb_app_state_sync` e `history`), uma vez cada, com o estado em
  `channel_sessions.metadata.meta_sync = { tipo: { pedido_em, estado, erro } }`. Nova tentativa pelo
  cron que já roda de 5 em 5 minutos na família dos canais, até 24 h do onboarding; vencido o prazo, aviso na
  Central. Webhook `history`: reaproveita o importador que já existe (`lib/channels/historico/*`,
  `fn_upsert_wa_conversation_importada`), com a marca que o banco já respeita,
  `metadata.historico_importado = "true"`, que corta evento, demanda, revisão, rodízio e notificação;
  `sent_at` original; dedup pelo mesmo caminho do importador (a unicidade é por sessão e adiável, não
  serve de árbitro de `ON CONFLICT`). Não abre janela. Mídia antiga vira "mídia anterior não disponível".
  Grupo é ignorado. Erro 2593109 = o dono recusou: aviso informativo. Payload grande é processado em lotes
  fora da resposta do webhook, pelo `event_log`. Teste no banco: importar não gera `event_log` de mensagem.
- **F2.8 Saída da coexistência.** `account_update`: `PARTNER_REMOVED` e `ACCOUNT_OFFBOARDED` põem a
  sessão fora do ar com motivo e aviso; `ACCOUNT_RECONNECTED` religa e fecha o aviso. Idempotente.
- **F2.10 Assinatura dos eventos novos.** A orientação de conexão (`official/route.ts`) passa a listar todos
  os campos que o CRM lê: `messages`, `message_template_status_update`, `template_category_update`,
  `message_template_quality_update`, `smb_message_echoes`, `smb_app_state_sync`, `history`,
  `account_update`, `phone_number_quality_update`, `business_capability_update`. Uma constante só, usada
  na tela e no runbook.

## 4. Fase 3 — campanha

### 4.1 Velocidade por campanha (F3.1) — migration `98xx_campanha_ritmo`
- `campaigns.ritmo_por_minuto integer` (CHECK `between 1 and 600`), usado quando `velocidade = 'rapida'`;
  nulo = o comportamento atual da rajada. Campanha nova com modelo num número oficial nasce `rapida` com
  **20**. Parceiro limitado a 360 pelo teto dele.
- **Janela deslizante no lugar de lotes fechados:** `rajadaDaCampanha(ritmo)` inicia um envio a cada
  `60/ritmo` s, sem esperar o lote; `aindaEmAndamento` é conferido **antes de cada início**, então pausar
  para em no máximo um envio.
- **Teto global de 24 envios em voo no processo**, um semáforo único dividido por todas as campanhas (o
  `pool` do banco tem 10 conexões).
- **"No máximo N por minuto" vem do espaçamento**, e entre rodadas o primeiro início espera
  `max(sending_at) da campanha + 60/ritmo`, lido do banco. Sem orçamento por minuto: ele faria as rodadas
  alternarem cheia e vazia. Aceite mede a janela móvel de 60 s, não o minuto do relógio.
- **Prazo absoluto da rodada** (53 s desde o início da rota, não da rajada) e agendador desta rota a 58 s.
  Média resultante ~9 msg/s por número, pico 10/s — aceita pelo dono em 17/12.
- **Trava com dono:** `campaigns.rajada_ate timestamptz` + `campaigns.rajada_dono uuid`, tomada em
  compare-and-set por 90 s e devolvida no fim só por quem a tomou. O tique seguinte não perde um minuto.
- **Escolha do número continua sequencial; só o envio corre em paralelo.** Na fase sequencial já se
  confere ritmo do dia e limite da Meta: campanha que pararia em `ritmo:` não reserva número e a próxima é
  avaliada na mesma rodada. Quem passa reserva o principal **e todos os vinculados**, até a rodada acabar.
  Campanha com a trava tomada por outra rodada ocupa o número (desfecho próprio, nunca `ritmo:`).
- Coexistência (`metadata.meta_coexistencia`): teto de 20 por segundo, acima do máximo de 600/min; nada a fazer.
- **Aceite:** com o receptor local da Graph a 100 ms por envio, devolvendo limite de 24 h alto, e o banco
  local (latência medida e anotada), 1.200 destinatários a 600/min terminam em até 2 min 30 s contados do
primeiro tique, sem
  repetição, contados no receptor; a 20/min nenhuma janela móvel de 60 s passa de 20; pausar a 20/min
  deixa sair no máximo 1 envio a mais; duas campanhas em números diferentes andam juntas.

### 4.2 Qualidade e limite do número (F3.2) — migration `98xx_qualidade_do_numero`
- `channel_sessions`: `meta_quality_rating text`, `meta_messaging_limit text`, `meta_quality_checked_at timestamptz`.
- `conferirQualidade(sessao)` lê `quality_rating,whatsapp_business_manager_messaging_limit`, com cache
  de 1 h. Chamada em iniciar, retomar, `promoverAgendadas` e na escolha do número. `RED`: número sai do
  rodízio; todos vermelhos → 409 `qualidade_do_numero_baixa` na rota e `paused` com aviso na agendada.
  `YELLOW` envia e avisa. Desconhecida ou rede fora: envia e diz "qualidade ainda não classificada".
- **Freio do limite de 24 h:** `usados24h` = contatos distintos com mensagem `type = 'template'` de saída
  não falhada, pelos números `meta_cloud` da organização, nas últimas 24 h. Limite conhecido e
  alcançado → `ritmo:limite_meta`, a campanha espera sem pausar. **Limite desconhecido não freia em
  silêncio:** assume 250 e a tela diz que o limite ainda não foi lido. Na rajada, `usados24h` é lido uma
  vez por organização e rodada e vive num contador **compartilhado** por todas as campanhas da organização,
  somado antes de cada envio.
- `phone_number_quality_update` e `business_capability_update` só zeram `meta_quality_checked_at`, para a
  próxima conferência ler da fonte.
- Falta confirmar com número real os nomes e valores devolvidos (F0.2): os leitores aceitam ausência e
  valor novo sem lançar.

### 4.3 Entregue e lida (F3.3) — migration `98xx_ack_da_campanha`
`fn_campanha_sincroniza_ack` (a última definição do baseline) casa por `message_id` **ou**, quando o
destinatário ainda tem `message_id` nulo, por `metadata->>'campaign_recipient_id'` com a mesma organização,
**só se** a mensagem tem `external_id` (a Meta aceitou) e é `type = 'template'` (nunca se divide em balões; em texto,
o 2º balão que falhasse sumiria);
uuid malformado não derruba o trigger. Recusa síncrona (sem `external_id`) não casa, senão o `failed` do
handler tiraria da campanha quem devia voltar à fila no 130429/80007. O ramo por metadata também exige
`campaign_id` igual ao do destinatário e o destinatário em `queued`/`sending`; ao casar, o próprio trigger
grava `message_id` (coalesce) e limpa o erro anterior. A rodada grava em dois passos (`message_id` onde
ainda é nulo; status onde ainda é `sending` com o `sending_at` da reserva). O `campaign_recipient_id` só
sobrevive no metadata quando o ator é `webhook_source` com id `campaign:<campaign_id>` (lista de
permissão); de qualquer outro ator é descartado. Testes com o trigger real: ack antes da gravação do `message_id`;
130429 devolve à fila; 80007 idem (F3.7 só depois deste).

### 4.4 Tempo estimado (F3.4)
`estimarTermino({ restantes, ritmoPorMinuto, limite24h, usados24h, janela, fuso, agora })` em
`lib/campanhas/estimativa.ts`, pura, para QR e oficial. Antes de disparar usa o ritmo configurado;
durante, o medido nos últimos 10 min com pelo menos 20 envios. Frases: "Leva cerca de 50 min (termina por
volta de 15h40)", "Faltam 620 de 1.000", "Aguardando o limite diário da Meta", "Fora do horário de envio".
Confirmação: "Vão sair N mensagens de Marketing. A Meta cobra cada mensagem direto no cartão cadastrado
na conta do WhatsApp", com link da tabela da Meta, sem valor.

### 4.5 Vendas (F3.5) — migration `98xx_vendas_da_campanha`
`campaigns.atribuicao_dias integer not null default 7` (1–30) e `fn_vendas_da_campanha(p_campaign_id)`,
`security invoker` (cada papel soma só os negócios que enxerga), com a regra de último toque: negócio `won` do mesmo contato, `closed_at` entre
`sent_at` e `sent_at + N × 24 h`, sem envio de outra campanha depois e antes do fechamento. Devolve por
moeda: vendas e valor de quem respondeu antes de fechar e de quem não respondeu. Duas linhas do mesmo
negócio nunca contam duas vezes. Vale para QR e oficial. Tela: "Vendas" na página da campanha, com as
duas contagens separadas e a explicação da janela.

### 4.6 Custo para o super-admin (F3.6) — migration `98xx_custo_da_meta`
- `messages`: `pricing_type text`, `pricing_category text`, gravadas **uma vez** a partir de
  `statuses[].pricing` (pode vir em `sent` ou em `delivered`). Cobrada = `pricing_type = 'regular'`.
- `platform_meta_precos (categoria, pais, moeda, preco_micros, vigente_desde)`, de plataforma: RLS
  ligada, sem policy, sem grant a `anon`/`authenticated`. Nasce vazia; o super-admin digita os preços.
- `fn_custo_meta_por_dia(p_de date, p_ate date)`, só `service_role`: contagem por organização, número, dia de
  São Paulo, categoria e país (`BR` pelo prefixo 55; o resto `*`).
- `/admin/meta/custos` (`requirePlatformAdmin`, porta no menu do admin): total do período, por empresa e
  por categoria, tabela de preços editável. Categoria sem preço aparece como "sem preço cadastrado", nunca
  como zero. Rótulo "estimativa".
- A conferência com `pricing_analytics`, a moeda da conta e a cotação ficam para depois do número real (F0.2).

### 4.7 Código 80007 (F3.7)
Entra em `ehLimiteDeVelocidade` ao lado do 130429 (volta para a fila por 60 s) e na tabela de frases.

## 5. Fase 4 — agente
- **F4.1 Relógio.** A mensagem de saída nova nasce com o relógio do banco: `_handler.ts` e
  `workers/ai-response-worker.ts` deixam de mandar `sent_at` no insert (o `DEFAULT now()` assume). Teste em
  `tests/invariants/` com `getLeadContext`, vermelho antes: abertura gravada por um app 2 s atrasado tem de
  entrar no contexto; mensagem do atendimento anterior continua fora.
- **F4.2 Objetivo da campanha** — migration `98xx_objetivo_da_campanha`. `campaigns.objetivo_para_agente text`
  (até 500). Quando o atendimento corrente é o que a mensagem da campanha abriu, o contexto ganha:
  `Esta conversa começou pela campanha "<nome>". Objetivo: <objetivo>.` Texto da empresa, tratado como dado
  e com as quebras de linha normalizadas. Sem objetivo: só a primeira frase. Campo na criação da campanha.

## 6. Depois (não nesta entrega)
Fase 5 (portfólio → contas → vários números oficiais por empresa) e Fase 6 (renovação de token) dependem
do primeiro número real conectado. F0.2 (medição com número real), vídeos da App Review e configuração do
app da Meta são atos do dono: `docs/runbooks/meta-app-review.md` diz como.

## 7. Prova
- Por item: teste unitário vermelho antes; `pnpm test:db` nos arquivos tocados quando há schema, com
  isolamento entre 2 organizações; baseline em install e update.
- **Jornada pela tela**, com banco fresco e a Graph trocada por um receptor local
  (`META_GRAPH_BASE_URL`): criar modelo pelo passo a passo → webhook aprova → enviar na conversa com a
  janela fechada → cliente responde → IA ou atendente conversa → campanha com o modelo → entregue, lida e
  venda atribuída. Evidência em `.superpowers/evidence/`, jornada em `docs/testing/user-journey-map.md`.
- O que só o número real prova fica escrito como **não verificado** no relatório final: formato real de
  qualidade, limite, `pricing`, `history`, download da mídia de exemplo e aceitação de vídeo e PDF na revisão.
