# Estado da sessão — WhatsApp oficial (17/12/2026, noite)

## 19/12/2026, 14h17: VERSÃO NOVA NO AR (vale sobre o resto)

- Produção roda `scalium-app:62e002cbcf` e `scalium-worker:62e002cbcf`.
  O índice 9808 foi criado antes, com `create index concurrently` (válido);
  o `SQL_DO_RETRATO` caiu de 3.193 ms para 48 ms. Voltar atrás:
  `bash ~/scalium/ensaio-20261219/troca2.sh volta`.
- Banco por minuto: 0,4 s antes, 0,65 s depois com o CRM fechado, 2,2 s com a
  caixa de entrada aberta.
- F3.1 e E2E provadas: 1.200 em 141,1 s, três casos na mesma rodada. 25/26.
  Falta só F0.2 (número real, do dono), com o app da Meta e os 2 vídeos.
- Uso pesado medido (telas recarregadas sem parar por ~2 min, 1 usuário):
  ~1.000 chamadas/min, banco ~50% ocupado, picos de 1 a 1,6 s, volta a ~250 ms
  em segundos. Próximo ganho: `user_organizations` (241 leituras e 8,6 s em
  1 min; cada rota relê o vínculo do usuário). Mexe em autenticação: L3.
- Melhorias apontadas pelas revisões, sem urgência (código herdado):
  1. `piso-ocioso.ts`: o teto de 2 s não cancela a consulta no banco
     (falta `statement_timeout`) e o estouro só vira `console.warn`.
  2. O sinal `campanhas` ignora destinatário preso em `sending` de campanha
     pausada ou encerrada: o resgate espera outra campanha rodar.
  3. `fecharArquivoDoWebhook` não confere o `error` do `update`.
  4. Índice 9808 sem `provider` na chave: só importa em instalação com muita
     captação `generic` ou loja (aqui há 1 linha).
- `webhook-log-retention` não está no agendador da VPS: o arquivo tem 75 de
  154 MB. Ligar apaga corpos antigos; depende do sim do dono.
- O dono recusou pagar o Supabase e levar o banco para a VPS (19/12).

## 19/12/2026, 10h47: VIRADA DESFEITA (histórico)

- Produção voltou a `scalium-app:a40acb2c0` e `scalium-worker:43b38133e`. O
  banco ficou no schema novo (até 9807).
- Causa: `SQL_DO_RETRATO` varria `webhook_events_log` inteiro (12.936 linhas,
  3,1 s por minuto) e esgotou a CPU do Supabase. Conserto: índice 9808, com
  teste em `piso-ocioso-retrato.test.ts`. Falta aplicar em produção.
- Para subir de novo: banco saudável, aplicar a 9808, reconstruir as imagens,
  medir a CPU do banco por 60 s antes e depois, fora do horário comercial.
- Outro peso, anterior à virada: a caixa de entrada filtra por
  `comando_da_conversa` e custa cerca de 1,4 s por chamada.

## 19/12/2026, 04h15: a virada (desfeita às 10h47)

- Produção (VPS) roda `scalium-app:62e002cbcf` e `scalium-worker:62e002cbcf`.
  Banco no schema desta branch (até 9807), aplicado em 999 s com 0 erros
  inesperados, igual ao ensaio. Parada de 03h43 a 04h15; nenhuma mensagem
  chegou no período. Agendador com os mesmos 7 jobs.
- Voltar atrás: `bash ~/scalium/ensaio-20261219/troca2.sh volta` (imagens
  antigas no schema novo, provado no ensaio). Restaurar o banco
  (`~/scalium/backup-20261219/pre.dump`) só o dono decide.
- O ensaio pegou a regra `ja-rodou-neste-silencio` perdida no porte: dois
  contatos seriam matriculados de novo. Portada em 62e002cbcf.
- Suíte: 4.831 arquivos em duas metades; reprovações só de ambiente
  (Windows ou contêiner sem git) e de higiene de documentação/e2e
  (`evidencia-citada`, `e2e-contexto-proprio`).
- Features: 23/26. Faltam F3.1 e E2E (carga 183 s x 150 s) e F0.2 (dono).
- Aberto: `leitura do retrato passou de 2000 ms` nos crons (segue o caminho
  normal, sem efeito no envio).

Arquivo de passagem: se a sessão cair, a próxima começa por aqui. Atualizado a
cada marco. A fonte das features é
`docs/superpowers/plans/2026-12-14-whatsapp-oficial.features.json`; a spec é
`docs/specs/whatsapp-oficial-templates-campanhas.md` (v6, §0 tem as decisões
D1–D17 do dono); o plano da fase 3 é
`docs/superpowers/plans/2026-12-17-whatsapp-oficial-fase-3.md` (v2.1).

## Situação em 19/12, 1h30 (vale sobre o resto do arquivo)

22 de 26 features com `passes: true`. Faltam, nesta ordem:

1. **Notebook na tomada.** Na bateria a carga caiu de 8,65/s para ~5/s.
2. Remontar a bancada com o conserto da previsão (`hooks/campanhas/useCampanhas.ts`):
   copiar os arquivos alterados para `C:\CRM-Scalium-e2e-meta` e
   `pnpm e2e:build` (~30 min, com a pilha parada).
3. `bash $SP/pilha.sh`, depois `campanha-com-modelo-aprovado` (F3.4) e a jornada
   inteira (`bash $SP/jornada.sh <log> "."`) → F3.1 e E2E. Banco fresco:
   `bash $SP/banco-fresco.sh`. Se na tomada seguir lento, a suspeita da energia
   cai: comparar com o código de antes de `6faea27686`.
4. F1.6 provada. Sugestão ao dono: coluna para guardar o nome do modelo com acentos.
5. `modelos-cabem-em-375` segue PULADA (não há canal oficial com a tela antiga).
6. F0.2 depende do dono. Depois, o relatório ao dono (lista abaixo).

## Onde o código vive

- Worktree: `C:\CRM-Scalium-meta-dez`, branch `feat/meta-oficial-dez`, já no
  GitHub (`origin` = IMkaus/DeskcommCRM; o `gh` foi trocado para IMkaus a pedido
  do dono). `node_modules` é junção: nunca `pnpm install` ali.
- Bancada de tela: `C:\CRM-Scalium-e2e-meta` (pilha Supabase local
  `supabase_*_deskcomm-crm`; em 17/12 à noite estava "unhealthy" e o Docker
  travou uma vez por memória — teto de 2 GB, não empilhar pilhas).
- Não escrever em `C:\CRM-Scalium-meta`, `-worker-deploy`, `-release` nem em
  `C:\CRM - Scalium`.

## O que está feito (commits na branch)

| Feature | Commit | Situação |
|---|---|---|
| F3.1 ritmo por campanha | 698867acea, 46a4cd6a64 | testes verdes; falta teste de carga e e2e |
| F3.2 qualidade e limite 24 h | 449e503414 | testes verdes; falta prova pela tela |
| F3.3 entregue/lida com ack antes do vínculo | b4980a209b | rever evidência |
| F3.4 tempo estimado + aviso de cobrança | 573d2e7d4f | testes verdes; falta prova pela tela |
| F3.5 vendas por último toque | ef1ce26f1e | testes verdes; falta prova pela tela |
| F3.6 custo da Meta (só super-admin) | 81c7ca9511 | testes verdes; falta prova pela tela |
| F4.1 relógio do banco na saída | fc242577d5 | unidade vermelho→verde 2/2; invariante no banco verde em 18/12 |
| F4.2 objetivo da campanha no contexto | 0d85dfc97b | unidade 4/4, tela 8/8, rotas 14 arquivos/229; invariante no banco verde em 18/12 |

Todas com `passes: false`. `passes: true` só com saída de teste vista e
anotada em `evidence`, e com verificador separado.

### F4.2 em uma frase

Migration 9806 (`campaigns.objetivo_para_agente`, até 500). Quando o
atendimento corrente tem mensagem de campanha (`metadata.source='campaign'`),
o contexto ganha `campaign_origin` e a projeção `origem_da_campanha`:
`Esta conversa começou pela campanha "<nome>". Objetivo: <objetivo>.`
Código: `lib/agent-engine/edge/crm/origem-da-campanha.ts`. Campo na criação
(`app/app/campaigns/new/_client.tsx`); a API troca o objetivo em qualquer estado.

## Próximos passos, na ordem

1. **FEITO em 18/12: prova no banco do F4.1 e F4.2, 11/11 verde** (só passou
   com a pilha Supabase da bancada parada; religar com `docker start`):
   `CONFERENCIA_KIT_RELEASE=v1.149.0 pnpm test:db tests/invariants/relogio-do-banco-na-saida.test.ts tests/invariants/objetivo-da-campanha-no-contexto.test.ts tests/invariants/agente-ve-o-ultimo-modelo-enviado.test.ts`.
   Se o tempo estourar, é a máquina: rode sem nada pesado em paralelo e
   remova o contêiner `deskcomm-test-db-*` que sobrar (é nosso).
   Verde → anotar evidência de F4.1/F4.2 no features.json (passes segue false).
2. **Suíte completa** `pnpm test:unit` sem editar nada durante a rodada (a de
   17/12 foi descartada porque pegou edição no meio). O exit code manda; ler as
   linhas `Test Files`, `Tests` e `Errors`. Falha por tempo de 15 s sob carga:
   rodar o arquivo sozinho com `--testTimeout=120000` antes de concluir. Olhar
   com atenção `graph-host-configuravel` (46 s na rodada descartada).
3. `pnpm typecheck` e `pnpm lint` inteiros.
4. **Bancada** (`C:\CRM-Scalium-e2e-meta` ou worktree limpo nesta branch,
   aplicar 9801–9806, `next build` + `next start`): e2e
   `campanha-com-modelo-aprovado.spec.ts`; teste de carga do F3.1 (1.200 a
   600/min em ≤ 2 min 30, receptor a 100 ms, recusar banco não local); provas
   pela tela de `/admin/meta/custos`, vendas (F3.5), cartão de qualidade
   (F3.2), confirmação e campanha rodando (F3.4b), campo de objetivo (F4.2);
   jornada E2E da spec §7.
5. Fim de fase: `reviewer` (opus high) + `silent-failure-hunter` (sonnet high)
   + `ui-reviewer`, depois verificador separado antes de qualquer `passes:true`.
6. Relatório da manhã para o dono (lista abaixo).

## Para o relatório ao dono

- Ordem da virada: migrations 9801 → 9806 ANTES do app (o app lê
  `ritmo_por_minuto`, colunas de qualidade e `objetivo_para_agente`); imagem do
  agendador (`-m 58`) antes da do app. A virada é marcada com o dono; André
  fica fora do ar durante ela (avisar antes, D7).
- Do dono: configurar o app da Meta, vídeos do App Review, número real.
- Sem número real não dá para verificar: semântica do limite de 24 h, PTAX,
  moeda da conta, pricing_analytics (fora da fase 3, assim como D3).
- Pontos conhecidos: colisão H6 9720–9722; A2 `fn_vendas_da_campanha` é
  invoker; `atribuicao_dias`; tenants leem `pricing_type`; alerta amarelo pode
  ser fechado por episódio de saúde; pausa vermelha = todo número do pool
  vermelho; o freio pode passar até 24 em rodadas sobrepostas e o teto do
  parceiro não vale entre rodadas sobrepostas; RTT VPS→Supabase desconhecido;
  fetch do send-template sem AbortSignal; sem pré-checagem do limite da Meta
  na fase sequencial; destinatário `sem_desfecho` fica `sending` até o
  resgate; rodada no pior caso (53 + 15 s) pode passar do `-m 58`; campanha
  oficial nova nasce rápida/20; a estimativa usa o limite gravado (sem chamada
  ao Graph); falhas de audit-fence e test:shell no Windows já existiam.

## Regras que valem (resumo)

Segredo nunca no chat nem em arquivo; o dono digita chave só na tela do CRM.
Não usar o MCP meta-devtools nem o Supabase claude_ai (são de outras contas).
Banco de produção só leitura (`mcp__supabase-scalium__execute_sql`); migration
em produção só com prova em banco descartável e confirmação do dono. Nada de
deploy, `apply_migration`, compose de produção, push na main/upstream,
`--no-verify`, `reset --hard`, force-push ou `git add -A` sem olhar o status.
Não religar worker, WAHA nem ngrok no PC. Parar só processo/contêiner nosso.
Trailer de commit: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Comandos úteis

`SP=C:/Users/DELL/AppData/Local/Temp/claude/s/665553792018/scratchpad`
(pode sumir num reboot).
- Tipos parciais: `bash $SP/tc-meta.sh <arquivos>` (erros de matcher jest-dom
  e `tests/e2e/utils/totp.ts` são falso positivo).
- Unidade: `NODE_OPTIONS=--max-old-space-size=4096 npx vitest run --maxWorkers=1 --testTimeout=60000 <arquivos ou pastas>`
  (centenas de arquivos como argumento dão exit 126; passe pastas).
- `pnpm -s release:conferir`, `pnpm -s lint:channels`,
  `pnpm -s checar:colisao-de-migration`.
- Migrations do fork: números 98xx (última: 9806), primeira linha
  `-- manifest: ...`, bloco do baseline antes do bloco final da 9651.
