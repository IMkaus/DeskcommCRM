/**
 * A JORNADA DO WHATSAPP OFICIAL, DE PONTA A PONTA (spec whatsapp-oficial §7).
 *
 * Pela tela, com a Graph trocada por um receptor local e a Meta falando pelo
 * webhook assinado:
 *
 *   modelo pelo passo a passo → webhook aprova → conversa nova com o modelo, sem
 *   texto livre → cliente responde → atendente responde por texto → campanha com
 *   o modelo (objetivo, aviso de cobrança, tempo) → uma rodada do cron → entregue,
 *   lida e respondida pelo webhook → vendas separadas → custo só no super-admin.
 *
 * O que é semeado pelo banco, e não pela tela: a conexão oficial (o botão do
 * Facebook exige a Meta de verdade), os contatos e o fechamento dos negócios.
 *
 * Só roda com o servidor apontado para o receptor (ambiente do `next start`),
 * por isso fica em `FORA_DO_CI`:
 *
 *   META_GRAPH_BASE_URL=http://127.0.0.1:3994 META_PHONE_NUMBER_ID=e2e-jornada-oficial \
 *   META_SYSTEM_USER_TOKEN=e2e-token META_APP_SECRET=e2e-app-secret \
 *   pnpm playwright test tests/e2e/jornada-whatsapp-oficial.spec.ts
 */
import { createHmac, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";
import { lerCreds, loginComoAdmin, loginComoDono, type CredsE2E } from "./helpers/login-admin";
import { expect, test, type Page } from "./helpers/test";

const ESPERA = 60_000;
const PORTA = 3994;
const URL_DO_RECEPTOR = `http://127.0.0.1:${PORTA}`;
const NUMERO_DA_CONEXAO = "e2e-jornada-oficial";
const SEGREDO_DO_APP = process.env.META_APP_SECRET ?? "";
const TEM_RECEPTOR =
  process.env.META_GRAPH_BASE_URL === URL_DO_RECEPTOR &&
  process.env.META_PHONE_NUMBER_ID === NUMERO_DA_CONEXAO &&
  SEGREDO_DO_APP !== "";

const EVIDENCIA = path.join(process.cwd(), "evidence", "jornada-whatsapp-oficial");
const SUFIXO = String(Date.now()).slice(-6);
const SESSAO = randomUUID();
const TOKEN_DO_WEBHOOK = `e2e-jornada-${SUFIXO}`;
const WABA = `e2e-waba-jornada-${SUFIXO}`;
const NOME_NA_META = `oferta_jornada_${SUFIXO}`;
const ETIQUETA = `e2e-jornada-${SUFIXO}`;
const ETIQUETA_DA_CARGA = `e2e-carga-${SUFIXO}`;
const TOTAL_DA_CARGA = 1_200;
const OBJETIVO = "Agendar a avaliação desta semana";
/** Um fala primeiro pela conversa; os três recebem a campanha. */
const CONVERSA = { nome: "Joana", telefone: `+55119${SUFIXO}10` };
const PUBLICO = ["Ana", "Bia", "Caio"].map((nome, i) => ({ nome, telefone: `+55119${SUFIXO}2${i}`, id: randomUUID() }));
const [RESPONDEU, SO_COMPROU] = PUBLICO as [(typeof PUBLICO)[0], (typeof PUBLICO)[0]];

type Creds = CredsE2E & { org_id: string };

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const modelos: { id: string; corpo: Record<string, unknown> }[] = [];
const enviados: { wamid: string; corpo: Record<string, unknown>; em: number }[] = [];
/** A carga mede com a Graph a 100 ms; a jornada não precisa esperar. */
let atrasoDaGraphMs = 0;
let receptor: http.Server | null = null;

function receptorDaGraph(): http.Server {
  return http.createServer((req, res) => {
    let bruto = "";
    req.on("data", (c: Buffer) => (bruto += c));
    req.on("end", () => {
      const { pathname } = new URL(req.url ?? "/", URL_DO_RECEPTOR);
      const corpo = bruto ? (JSON.parse(bruto) as Record<string, unknown>) : {};
      const responder = (status: number, resposta: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(resposta));
      };
      if (pathname.endsWith(`/${WABA}/message_templates`)) {
        if (req.method === "POST") {
          const id = `88${SUFIXO}${modelos.length}`;
          modelos.push({ id, corpo });
          return responder(200, { id, status: "PENDING", category: corpo.category });
        }
        return responder(200, { data: modelos.map((m) => ({ ...m.corpo, id: m.id, status: "PENDING" })) });
      }
      if (req.method === "POST" && pathname.endsWith(`/${NUMERO_DA_CONEXAO}/messages`)) {
        // O "digitando" e a leitura também passam por aqui; só mensagem ganha wamid.
        if (typeof corpo.to !== "string") return responder(200, { success: true });
        const wamid = `wamid.JORNADA${SUFIXO}-${enviados.length}`;
        enviados.push({ wamid, corpo, em: Date.now() });
        setTimeout(
          () =>
            responder(200, {
              messaging_product: "whatsapp",
              contacts: [{ input: corpo.to, wa_id: corpo.to }],
              messages: [{ id: wamid }],
            }),
          atrasoDaGraphMs,
        );
        return;
      }
      if (pathname.endsWith(`/${NUMERO_DA_CONEXAO}`)) {
        return responder(200, {
          id: NUMERO_DA_CONEXAO,
          quality_rating: "GREEN",
          whatsapp_business_manager_messaging_limit: "TIER_10K",
        });
      }
      return responder(404, { error: { message: "rota" } });
    });
  });
}

/** A Meta falando: corpo assinado com o segredo do app, no endereço da conexão. */
async function metaAvisa(page: Page, field: string, value: Record<string, unknown>): Promise<void> {
  const corpo = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: WABA, time: Math.floor(Date.now() / 1000), changes: [{ field, value }] }],
  });
  const r = await page.request.post(`/api/v1/webhooks/meta/${TOKEN_DO_WEBHOOK}`, {
    headers: {
      "content-type": "application/json",
      "x-hub-signature-256": `sha256=${createHmac("sha256", SEGREDO_DO_APP).update(corpo).digest("hex")}`,
    },
    data: corpo,
  });
  expect(r.status(), `webhook ${field}: ${await r.text()}`).toBe(200);
}

const metadata = { display_phone_number: `5531902${SUFIXO}`, phone_number_id: NUMERO_DA_CONEXAO };

const clienteResponde = (page: Page, quem: { nome: string; telefone: string }, texto: string) =>
  metaAvisa(page, "messages", {
    messaging_product: "whatsapp",
    metadata,
    contacts: [{ wa_id: quem.telefone.slice(1), profile: { name: quem.nome } }],
    messages: [
      {
        id: `wamid.IN${randomUUID()}`,
        from: quem.telefone.slice(1),
        timestamp: String(Math.floor(Date.now() / 1000)),
        type: "text",
        text: { body: texto },
      },
    ],
  });

const metaConfirma = (page: Page, wamid: string, para: string, status: "delivered" | "read") =>
  metaAvisa(page, "messages", {
    messaging_product: "whatsapp",
    metadata,
    statuses: [
      {
        id: wamid,
        status,
        timestamp: String(Math.floor(Date.now() / 1000)),
        recipient_id: para,
        // A leitura traz OUTRA categoria de propósito: vale a primeira gravada (F3.6).
        pricing: {
          billable: true,
          pricing_model: "PMP",
          category: status === "delivered" ? "marketing" : "utility",
          type: "regular",
        },
      },
    ],
  });

/** Uma batida do agendador. */
async function rodada(page: Page): Promise<void> {
  const r = await page.request.post("/api/v1/cron/campaign-worker", {
    headers: { authorization: `Bearer ${process.env.INTERNAL_SECRET ?? "e2e-placeholder-nao-e-segredo"}` },
    timeout: 120_000,
  });
  expect(r.ok(), `rodada: ${r.status()} ${await r.text()}`).toBe(true);
}

async function captura(page: Page, nome: string): Promise<void> {
  fs.mkdirSync(EVIDENCIA, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCIA, `${nome}.png`), fullPage: true });
}

async function semErro(r: PromiseLike<{ error: { message: string } | null }>, oQue: string): Promise<void> {
  const { error } = await r;
  if (error) throw new Error(`${oQue}: ${error.message}`);
}

test.describe("WhatsApp oficial de ponta a ponta", () => {
  test.skip(!TEM_RECEPTOR, "precisa do next start apontado para o receptor local da Graph");
  test.describe.configure({ mode: "serial" });
  let creds = lerCreds() as Creds;
  let campanhaId = "";

  // Sem teto por ação, um seletor errado gasta o tempo inteiro do teste calado.
  test.use({ actionTimeout: 30_000 });

  test.beforeAll(async () => {
    receptor = receptorDaGraph();
    await new Promise<void>((ok) => receptor!.listen(PORTA, "127.0.0.1", ok));
    await semErro(admin.from("channel_sessions").delete().eq("meta_phone_number_id", NUMERO_DA_CONEXAO), "sobra");
    const outras = await admin
      .from("channel_sessions")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", creds.org_id)
      .eq("provider", "meta_cloud");
    expect(outras.count, "outra conexão oficial mais antiga receberia o modelo").toBe(0);
    await semErro(
      admin.from("channel_sessions").insert({
        id: SESSAO,
        organization_id: creds.org_id,
        provider: "meta_cloud",
        meta_phone_number_id: NUMERO_DA_CONEXAO,
        meta_waba_id: WABA,
        webhook_path_token: TOKEN_DO_WEBHOOK,
        display_name: `Oficial jornada ${SUFIXO}`,
        phone_number: `+5531902${SUFIXO}`,
        webhook_secret_encrypted: "\\x00",
        status: "WORKING",
      }),
      "conexão oficial",
    );
    await semErro(
      admin.from("channel_knobs").insert({
        organization_id: creds.org_id,
        channel_session_id: SESSAO,
        window_start_hour: 0,
        window_end_hour: 24,
        allow_sunday: true,
      }),
      "janela do número",
    );
    await semErro(
      admin.from("contacts").insert(
        PUBLICO.map((p) => ({
          id: p.id,
          organization_id: creds.org_id,
          display_name: `${p.nome} Jornada ${SUFIXO}`,
          phone_number: p.telefone,
          tags: [ETIQUETA],
        })),
      ),
      "contatos",
    );
  });

  test.afterAll(async () => {
    test.setTimeout(240_000); // a carga deixa 1.200 linhas por tabela
    const org = creds.org_id;
    // Tudo o que nasceu aqui está preso à conexão semeada; a lista da carga não cabe num `in`.
    const campanhas = await admin.from("campaigns").select("id").eq("organization_id", org).eq("channel_session_id", SESSAO);
    const ids = (campanhas.data ?? []).map((c) => c.id as string);
    await admin.from("campaign_recipients").delete().eq("organization_id", org).in("campaign_id", ids);
    await admin.from("campaigns").delete().eq("organization_id", org).in("id", ids);
    await admin.from("crm_leads").delete().eq("organization_id", org).in("contact_id", PUBLICO.map((p) => p.id));
    await admin.from("messages").delete().eq("organization_id", org).eq("channel_session_id", SESSAO);
    await admin.from("conversations").delete().eq("organization_id", org).eq("channel_session_id", SESSAO);
    await admin.from("contacts").delete().eq("organization_id", org).contains("tags", [ETIQUETA]);
    await admin.from("contacts").delete().eq("organization_id", org).contains("tags", [ETIQUETA_DA_CARGA]);
    await admin.from("contacts").delete().eq("organization_id", org).eq("phone_number", CONVERSA.telefone);
    await admin.from("meta_templates").delete().eq("organization_id", org).eq("waba_id", WABA);
    await admin.from("channel_sessions").delete().eq("organization_id", org).eq("id", SESSAO);
    await admin.from("platform_meta_precos").delete().eq("pais", "BR").eq("categoria", "marketing").eq("preco_micros", 62_500);
    if (receptor) await new Promise<void>((ok) => receptor!.close(() => ok()));
  });

  test("do modelo em análise à venda atribuída", async ({ page }) => {
    test.setTimeout(600_000);
    creds = { ...creds, ...(await loginComoAdmin(page, creds)) };

    await test.step("modelo pelo passo a passo, em análise", async () => {
      await page.goto("/app/modelos/novo");
      await page.getByRole("button", { name: /Começar do zero/ }).click({ timeout: ESPERA });
      const texto = page.getByTestId("modelo-texto");
      await texto.fill("Olá , separamos um horário para você nesta semana. Quer reservar?");
      await texto.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(4, 4));
      await page.getByRole("button", { name: "Nome do cliente", exact: true }).click();
      for (let i = 0; i < 3; i++) await page.getByTestId("modelo-seguir").click();
      await page.getByTestId("modelo-nome").fill(`Oferta Jornada ${SUFIXO}`);
      await page.getByRole("radio", { name: /Marketing/ }).check();
      await page.getByTestId("modelo-enviar").click();
      await expect(page.getByText("Enviado para análise", { exact: true })).toBeVisible({ timeout: ESPERA });
      expect(modelos.map((m) => m.corpo.name)).toEqual([NOME_NA_META]);
    });

    await test.step("a Meta aprova pelo webhook e a lista muda", async () => {
      await metaAvisa(page, "message_template_status_update", {
        event: "APPROVED",
        message_template_id: modelos[0]!.id,
        message_template_name: NOME_NA_META,
        message_template_language: "pt_BR",
        message_template_category: "MARKETING",
        reason: "NONE",
      });
      await page.goto("/app/modelos");
      const item = page.getByRole("listitem").filter({ hasText: SUFIXO }).first();
      await expect(item).toContainText("Aprovado", { timeout: ESPERA });
      await captura(page, "10-modelo-aprovado");
    });

    await test.step("conversa nova: só modelo; o cliente responde e o texto livre abre", async () => {
      await page.goto("/app/inbox");
      await page.getByRole("button", { name: "Iniciar conversa", exact: true }).click();
      const painel = page.getByRole("dialog");
      await painel.getByLabel("Para quem", { exact: true }).fill(CONVERSA.telefone);
      await painel.getByLabel("Nome (opcional)", { exact: true }).fill(CONVERSA.nome);
      const numeros = painel.getByRole("radiogroup", { name: "Por qual número" });
      // Com um número só no ar, a tela não pergunta por qual.
      if (await numeros.isVisible()) {
        await numeros.getByRole("radio", { name: new RegExp(`Oficial jornada ${SUFIXO}`) }).check();
      }
      await expect(painel.getByText("Modelo de mensagem", { exact: true })).toBeVisible({ timeout: ESPERA });
      await expect(painel.getByLabel("Primeira mensagem")).toHaveCount(0);
      await painel.getByRole("searchbox").fill(SUFIXO);
      await painel.getByRole("button", { name: new RegExp(SUFIXO) }).first().click();
      await expect(painel.getByLabel("Nome do cliente")).toHaveValue(CONVERSA.nome);
      await painel.getByRole("button", { name: "Criar conversa", exact: true }).click();
      await page.waitForURL(/\/app\/inbox\?id=/, { timeout: ESPERA });
      await expect.poll(() => enviados.length, { timeout: ESPERA }).toBe(1);
      expect(enviados[0]!.corpo).toMatchObject({ to: CONVERSA.telefone.slice(1), type: "template" });

      // Sem resposta ainda: a caixa de texto está travada e só o modelo sai.
      const campo = page.getByPlaceholder("Escreva uma mensagem…");
      await expect(page.getByTestId("composer").or(page.getByText(/modelo aprovado/i)).first()).toBeVisible({ timeout: ESPERA });
      await expect(page.getByRole("button", { name: "Escolher modelo", exact: true })).toBeVisible({ timeout: ESPERA });
      await expect(campo).toBeDisabled();
      await captura(page, "20-conversa-com-janela-fechada");

      await clienteResponde(page, CONVERSA, "Quero sim, pode ser quinta?");
      await expect(page.getByText("Quero sim, pode ser quinta?").first()).toBeVisible({ timeout: ESPERA });
      await expect(campo).toBeEnabled({ timeout: ESPERA });
      await campo.fill("Pode, quinta às 15h. Reservei para você.");
      await campo.press("Enter");
      await expect.poll(() => enviados.length, { timeout: ESPERA }).toBe(2);
      expect(enviados[1]!.corpo).toMatchObject({
        to: CONVERSA.telefone.slice(1),
        type: "text",
        text: { body: "Pode, quinta às 15h. Reservei para você." },
      });
      await captura(page, "21-cliente-respondeu-texto-livre");

      // Com a janela aberta, o modelo continua à mão: agora pelo "+".
      await page.getByRole("button", { name: /anexar/i }).first().click();
      await page.getByRole("button", { name: "Enviar modelo", exact: true }).click();
      const seletor = page.getByRole("dialog", { name: "Enviar modelo" });
      await expect(seletor.getByText(new RegExp(SUFIXO)).first()).toBeVisible({ timeout: ESPERA });
      await captura(page, "22-modelo-pelo-mais-com-janela-aberta");
      await page.keyboard.press("Escape");
      await expect(seletor).toHaveCount(0);
    });

    await test.step("campanha com o modelo, o objetivo, o aviso de cobrança e o tempo", async () => {
      await page.goto("/app/campaigns/new");
      await page.locator("#canal").selectOption(SESSAO);
      await expect(page.getByTestId("modelo-da-campanha")).toBeVisible({ timeout: ESPERA });
      // Só agora: digitado antes de a página hidratar, o nome se perde.
      await page.locator("#nome").fill(`Jornada oficial ${SUFIXO}`);
      await page.locator("#modelo").selectOption(`${NOME_NA_META}|pt_BR`);
      const origem = page.getByLabel("Origem: {{1}}", { exact: true });
      await origem.selectOption("contact_first_name");
      await page.getByLabel("Com alguma destas etiquetas").fill(ETIQUETA);
      await page.getByLabel("O que o agente deve buscar com quem responder").fill(OBJETIVO);
      await captura(page, "30-campanha-nova");
      await page.getByRole("button", { name: "Salvar rascunho" }).click();
      await page.waitForURL(/\/app\/campaigns\/[0-9a-f-]{36}$/, { timeout: ESPERA });
      campanhaId = page.url().split("/").pop()!;
      const salva = await admin.from("campaigns").select("objetivo_para_agente").eq("id", campanhaId).single();
      expect(salva.data?.objetivo_para_agente).toBe(OBJETIVO);

      await page.getByRole("button", { name: "Preparar lista" }).click();
      await page.getByRole("button", { name: "Iniciar envio" }).click({ timeout: ESPERA });
      const aviso = page.getByTestId("aviso-de-cobranca");
      await expect(aviso).toContainText("Vão sair 3 mensagens de Marketing.", { timeout: ESPERA });
      await expect(aviso).toContainText("A Meta cobra cada mensagem direto no cartão");
      await expect(page.getByText(/para 3 pessoas\? Leva cerca de 1 min\./)).toBeVisible({ timeout: ESPERA });
      await captura(page, "31-confirmacao-com-cobranca-e-tempo");
      await page.getByRole("button", { name: "Confirmar" }).click();

      const tempo = page.getByTestId("tempo-da-campanha");
      await expect(tempo).toContainText("Faltam 3 de 3.", { timeout: ESPERA });
      await expect(tempo).toContainText(/Leva cerca de \d+ min\./);
      await captura(page, "32-rodando-com-tempo");
    });

    await test.step("uma rodada do cron manda a lista", async () => {
      await expect
        .poll(
          async () => {
            await rodada(page);
            return enviados.length;
          },
          { timeout: 120_000, intervals: [1_000] },
        )
        .toBe(5);
      const daCampanha = enviados.slice(2);
      expect(daCampanha.map((e) => e.corpo.to).sort()).toEqual(PUBLICO.map((p) => p.telefone.slice(1)).sort());
      expect(JSON.stringify(daCampanha.find((e) => e.corpo.to === RESPONDEU.telefone.slice(1))!.corpo)).toContain(RESPONDEU.nome);
    });

    await test.step("entregue, lida, respondida e vendida", async () => {
      for (const { wamid, corpo } of enviados.slice(2)) {
        await metaConfirma(page, wamid, corpo.to as string, "delivered");
        if (corpo.to === RESPONDEU.telefone.slice(1)) await metaConfirma(page, wamid, corpo.to as string, "read");
      }
      await clienteResponde(page, RESPONDEU, "Quero reservar!");
      await expect
        .poll(
          async () => {
            const { data } = await admin
              .from("campaign_recipients")
              .select("contact_id, delivered_at, read_at, replied_at")
              .eq("campaign_id", campanhaId);
            const linhas = data ?? [];
            const quem = linhas.find((l) => l.contact_id === RESPONDEU.id);
            return [linhas.filter((l) => l.delivered_at).length, Boolean(quem?.read_at), Boolean(quem?.replied_at)];
          },
          { timeout: ESPERA },
        )
        .toEqual([3, true, true]);
      const cobradas = await admin
        .from("messages")
        .select("pricing_category")
        .eq("metadata->>campaign_id", campanhaId)
        .eq("direction", "outbound");
      expect(cobradas.error).toBeNull();
      expect(cobradas.data?.map((m) => m.pricing_category)).toEqual(["marketing", "marketing", "marketing"]);

      const etapa = await admin
        .from("crm_stages")
        .select("id, pipeline_id")
        .eq("organization_id", creds.org_id)
        .limit(1)
        .single();
      expect(etapa.error).toBeNull();
      await semErro(
        admin.from("crm_leads").insert(
          [
            { contato: RESPONDEU, valor: 150_000 },
            { contato: SO_COMPROU, valor: 40_000 },
          ].map(({ contato, valor }) => ({
            organization_id: creds.org_id,
            pipeline_id: etapa.data!.pipeline_id,
            stage_id: etapa.data!.id,
            contact_id: contato.id,
            title: `Venda ${contato.nome} ${SUFIXO}`,
            status: "won",
            closed_at: new Date().toISOString(),
            value_cents: valor,
            currency: "BRL",
            position_in_stage: 1,
          })),
        ),
        "negócios ganhos",
      );

      await page.goto(`/app/campaigns/${campanhaId}`);
      await expect(page.getByTestId("vendas-com-resposta")).toHaveText(/R\$\s*1\.500,00\s*· 1 venda$/, { timeout: ESPERA });
      await expect(page.getByTestId("vendas-sem-resposta")).toHaveText(/R\$\s*400,00\s*· 1 venda$/);
      for (const [rotulo, n] of [["Entregues", "3"], ["Lidas", "1"]] as const) {
        await expect(page.getByText(rotulo, { exact: true }).locator("xpath=following-sibling::p[1]")).toHaveText(n);
      }
      await captura(page, "40-campanha-com-vendas");
      await page.setViewportSize({ width: 375, height: 800 });
      const largura = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
      expect(largura[0]).toBeLessThanOrEqual(largura[1]!);
      await captura(page, "41-campanha-com-vendas-375");
      await page.setViewportSize({ width: 1280, height: 800 });
    });

    await test.step("a conexão mostra a qualidade e o limite que a campanha leu da Meta", async () => {
      await page.goto("/app/connections?aba=oficial");
      const qualidade = page.getByTestId("qualidade-do-numero");
      await expect(qualidade).toContainText("verde", { timeout: ESPERA });
      await expect(qualidade).toContainText("10.000 contatos novos por 24 h");
      await expect(page.getByTestId("limite-presumido")).toHaveCount(0);
      await captura(page, "45-qualidade-do-numero");
    });

    await test.step("o cliente não alcança o custo da Meta", async () => {
      await page.goto("/admin/meta/custos");
      await expect(page).toHaveURL(/\/admin\/forbidden/);
      await expect(page.getByRole("heading", { name: "Custo da Meta" })).toHaveCount(0);
      await expect(page.getByTestId("total-do-periodo")).toHaveCount(0);
      await captura(page, "50-custo-fechado-para-a-empresa");
    });
  });

  test("o super-admin vê o custo: sem preço não vira zero; com preço, soma", async ({ page }) => {
    test.setTimeout(300_000);
    execFileSync("npx", ["tsx", "scripts/seed-e2e-system-update.ts"], { stdio: "inherit", shell: process.platform === "win32" });
    await loginComoDono(page, lerCreds());
    await page.goto("/admin/meta/custos");
    const total = page.getByTestId("total-do-periodo");
    await expect(total).toContainText("3 cobradas sem preço cadastrado", { timeout: ESPERA });
    await captura(page, "51-custo-sem-preco");
    await page.getByLabel("Preço por mensagem").fill("0,0625");
    await page.getByRole("button", { name: "Salvar preço" }).click();
    // 3 × 0,0625 = 0,1875.
    await expect(total).toContainText(/0,19/, { timeout: ESPERA });
    await expect(total).not.toContainText("sem preço");
    await captura(page, "52-custo-com-preco");
  });

  /**
   * F3.1: 1.200 a 600 por minuto em até 2min30, com a Graph a 100 ms, sem repetir
   * ninguém. O agendador é imitado como ele é: uma batida por minuto, sem esperar
   * a anterior terminar.
   */
  test("carga: 1.200 mensagens a 600 por minuto em até 2min30, sem repetição", async ({ page }) => {
    test.setTimeout(900_000);
    expect(["127.0.0.1", "localhost"], "a carga só roda contra banco local").toContain(
      new URL(env.NEXT_PUBLIC_SUPABASE_URL!).hostname,
    );
    for (let i = 0; i < TOTAL_DA_CARGA; i += 400) {
      await semErro(
        admin.from("contacts").insert(
          Array.from({ length: 400 }, (_, j) => ({
            organization_id: creds.org_id,
            display_name: `Carga ${i + j} ${SUFIXO}`,
            phone_number: `+55219${SUFIXO.slice(-4)}${String(i + j).padStart(4, "0")}`,
            tags: [ETIQUETA_DA_CARGA],
          })),
        ),
        "contatos da carga",
      );
    }
    await loginComoAdmin(page, lerCreds());
    await page.goto("/app/campaigns/new");
    await page.locator("#canal").selectOption(SESSAO);
    await expect(page.getByTestId("modelo-da-campanha")).toBeVisible({ timeout: ESPERA });
    // Só agora: digitado antes de a página hidratar, o nome se perde.
    await page.locator("#nome").fill(`Carga oficial ${SUFIXO}`);
    await page.locator("#modelo").selectOption(`${NOME_NA_META}|pt_BR`);
    await page.getByLabel("Origem: {{1}}", { exact: true }).selectOption("contact_first_name");
    await page.getByLabel("Com alguma destas etiquetas").fill(ETIQUETA_DA_CARGA);
    // O campo nasce em 100: quem quer a lista inteira aumenta aqui.
    await page.getByLabel("Máximo de contatos nesta campanha").fill(String(TOTAL_DA_CARGA));
    await page.getByLabel("Mensagens por minuto").fill("600");
    await page.getByRole("button", { name: "Salvar rascunho" }).click();
    await page.waitForURL(/\/app\/campaigns\/[0-9a-f-]{36}$/, { timeout: ESPERA });
    const cargaId = page.url().split("/").pop()!;
    await page.getByRole("button", { name: "Preparar lista" }).click();
    await page.getByRole("button", { name: "Iniciar envio" }).click({ timeout: 2 * ESPERA });
    await page.getByRole("button", { name: "Confirmar" }).click();
    await expect(page.getByTestId("tempo-da-campanha")).toContainText(/Faltam 1\.?200 de 1\.?200/, { timeout: ESPERA });

    atrasoDaGraphMs = 100;
    const antes = enviados.length;
    const inicio = Date.now();
    const batidas: Promise<void>[] = [];
    while (enviados.length - antes < TOTAL_DA_CARGA && Date.now() - inicio < 300_000) {
      if (Date.now() - inicio >= batidas.length * 60_000) batidas.push(rodada(page));
      await new Promise((ok) => setTimeout(ok, 100));
    }
    await Promise.all(batidas);

    const desta = enviados.slice(antes);
    const segundos = ((desta.at(-1)?.em ?? Date.now()) - inicio) / 1000;
    let pico = 0;
    for (let a = 0, b = 0; b < desta.length; b++) {
      while (desta[b]!.em - desta[a]!.em >= 60_000) a++;
      pico = Math.max(pico, b - a + 1);
    }
    const resumo = { enviadas: desta.length, segundos, porSegundo: desta.length / segundos, picoEm60s: pico, batidas: batidas.length };
    fs.mkdirSync(EVIDENCIA, { recursive: true });
    fs.writeFileSync(path.join(EVIDENCIA, "60-carga.json"), `${JSON.stringify(resumo, null, 2)}\n`);
    console.info("[carga]", JSON.stringify(resumo));
    await page.reload();
    await expect(page.getByText("Quem está na lista")).toBeVisible({ timeout: ESPERA });
    await captura(page, "60-carga-depois");

    expect(new Set(desta.map((e) => e.corpo.to)).size, "ninguém recebe duas vezes").toBe(desta.length);
    expect(desta).toHaveLength(TOTAL_DA_CARGA);
    expect(segundos).toBeLessThanOrEqual(150);
    const enviadas = await admin
      .from("campaign_recipients")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", cargaId)
      .eq("status", "sent");
    expect(enviadas.count).toBe(TOTAL_DA_CARGA);
  });
});
