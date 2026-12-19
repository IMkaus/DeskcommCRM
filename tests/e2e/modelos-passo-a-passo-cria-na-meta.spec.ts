/**
 * CRIAR MODELO PELO PASSO A PASSO ATÉ A META (F1.6) — pela tela.
 *
 * Quem administra abre Modelos, começa do zero, escreve o texto e põe o nome do
 * cliente pelo botão de campo (nunca digitando `{{1}}`), passa pelos passos
 * opcionais, dá nome e categoria e envia. O que se prova:
 *
 * - a Graph recebe `{{1}}` no corpo, com o exemplo que a Meta exige, a categoria
 *   escolhida e o nome em formato de máquina;
 * - o banco guarda o mapa do campo (`field_map`), que é o que depois preenche
 *   "Nome do cliente" sozinho no seletor da conversa;
 * - a lista mostra o modelo novo, em análise;
 * - quem atende vê esse modelo e nenhum botão de mexer nele.
 *
 * Só roda com o servidor apontado para o receptor local da Graph (ambiente do
 * `next start`), por isso fica em `FORA_DO_CI`:
 *
 *   META_GRAPH_BASE_URL=http://127.0.0.1:3994 META_PHONE_NUMBER_ID=e2e-modelos-passo-a-passo \
 *   META_SYSTEM_USER_TOKEN=e2e-token pnpm playwright test tests/e2e/modelos-passo-a-passo-cria-na-meta.spec.ts
 *
 * A criação usa a conexão oficial MAIS ANTIGA da organização: a spec recusa
 * seguir se outra já existir, em vez de criar o modelo na conta de outro teste.
 */
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";
import { lerCreds, loginComoAdmin, type CredsE2E } from "./helpers/login-admin";
import { expect, test, type Page } from "./helpers/test";

const ESPERA = 60_000;
const PORTA = 3994;
const URL_DO_RECEPTOR = `http://127.0.0.1:${PORTA}`;
const NUMERO_DA_CONEXAO = "e2e-modelos-passo-a-passo";
const TEM_RECEPTOR =
  process.env.META_GRAPH_BASE_URL === URL_DO_RECEPTOR && process.env.META_PHONE_NUMBER_ID === NUMERO_DA_CONEXAO;

const EVIDENCIA = path.join(process.cwd(), "evidence", "modelos-passo-a-passo-cria-na-meta");
const SUFIXO = String(Date.now()).slice(-6);
const SESSAO = randomUUID();
const WABA = `e2e-waba-passo-${SUFIXO}`;
const NOME_NA_TELA = `Confirmação E2E ${SUFIXO}`;
const NOME_NA_META = `confirmacao_e2e_${SUFIXO}`;

type Creds = CredsE2E & { org_id: string };

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

interface Criado {
  id: string;
  corpo: Record<string, unknown>;
}
const criados: Criado[] = [];
let receptor: http.Server | null = null;

/** Cria (POST) e lista (GET) `/{waba}/message_templates` como a Graph. */
function receptorDaGraph(): http.Server {
  return http.createServer((req, res) => {
    let bruto = "";
    req.on("data", (c: Buffer) => (bruto += c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", URL_DO_RECEPTOR);
      const responder = (status: number, corpo: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(corpo));
      };
      if (!url.pathname.endsWith(`/${WABA}/message_templates`)) return responder(404, { error: { message: "rota" } });
      if (req.method === "POST") {
        const corpo = JSON.parse(bruto) as Record<string, unknown>;
        const id = `99${SUFIXO}${criados.length}`;
        criados.push({ id, corpo });
        return responder(200, { id, status: "PENDING", category: corpo.category });
      }
      return responder(200, {
        data: criados.map(({ id, corpo }) => ({
          id,
          name: corpo.name,
          language: corpo.language,
          status: "PENDING",
          category: corpo.category,
          parameter_format: corpo.parameter_format ?? "POSITIONAL",
          components: corpo.components,
        })),
      });
    });
  });
}

async function captura(page: Page, nome: string): Promise<void> {
  fs.mkdirSync(EVIDENCIA, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCIA, `${nome}.png`), fullPage: true });
}

test.describe("modelo pelo passo a passo chega à Meta", () => {
  test.skip(!TEM_RECEPTOR, "precisa do next start apontado para o receptor local da Graph");
  let creds = lerCreds() as Creds;

  test.beforeAll(async () => {
    receptor = receptorDaGraph();
    await new Promise<void>((ok) => receptor!.listen(PORTA, "127.0.0.1", ok));
    await admin.from("channel_sessions").delete().eq("meta_phone_number_id", NUMERO_DA_CONEXAO);
    const outras = await admin
      .from("channel_sessions")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", creds.org_id)
      .eq("provider", "meta_cloud");
    expect(outras.count, "outra conexão oficial mais antiga receberia o modelo").toBe(0);
    const sessao = await admin.from("channel_sessions").insert({
      id: SESSAO,
      organization_id: creds.org_id,
      provider: "meta_cloud",
      meta_phone_number_id: NUMERO_DA_CONEXAO,
      meta_waba_id: WABA,
      display_name: `Oficial passo a passo ${SUFIXO}`,
      phone_number: `+5531901${SUFIXO}`,
      webhook_secret_encrypted: "\\x00",
      status: "WORKING",
    });
    if (sessao.error) throw sessao.error;
  });

  test.afterAll(async () => {
    await admin.from("meta_templates").delete().eq("organization_id", creds.org_id).eq("waba_id", WABA);
    await admin.from("channel_sessions").delete().eq("id", SESSAO);
    if (receptor) await new Promise<void>((ok) => receptor!.close(() => ok()));
  });

  test("começa do zero, põe o nome pelo botão, envia e aparece em análise", async ({ page, browser }) => {
    test.setTimeout(300_000);
    creds = { ...creds, ...(await loginComoAdmin(page, creds)) };
    await page.goto("/app/modelos/novo");

    // ─── 1. partida e mensagem ───────────────────────────────────────────────
    await page.getByRole("button", { name: /Começar do zero/ }).click({ timeout: ESPERA });
    const texto = page.getByTestId("modelo-texto");
    await texto.fill("Olá , sua consulta está confirmada para amanhã.");
    await texto.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(4, 4));
    await page.getByRole("button", { name: "Nome do cliente", exact: true }).click();
    await expect(texto).toHaveValue("Olá [Nome do cliente], sua consulta está confirmada para amanhã.");
    await captura(page, "10-mensagem");

    // ─── 2. os passos opcionais passam sem nada ──────────────────────────────
    await page.getByTestId("modelo-seguir").click(); // → mídia
    await page.getByTestId("modelo-seguir").click(); // → botões
    await page.getByTestId("modelo-seguir").click(); // → revisar

    // ─── 3. nome, categoria e envio ──────────────────────────────────────────
    await page.getByTestId("modelo-nome").fill(NOME_NA_TELA);
    await expect(page.getByText(NOME_NA_META, { exact: true })).toBeVisible();
    await page.getByRole("radio", { name: /Utilidade/ }).check();
    await captura(page, "20-revisar");
    await page.getByTestId("modelo-enviar").click();
    await expect(page.getByText("Enviado para análise", { exact: true })).toBeVisible({ timeout: ESPERA });
    await captura(page, "30-enviado");

    // ─── 4. o que chegou à Meta ──────────────────────────────────────────────
    expect(criados).toHaveLength(1);
    expect(criados[0]!.corpo).toMatchObject({
      name: NOME_NA_META,
      language: "pt_BR",
      category: "UTILITY",
      components: [
        {
          type: "BODY",
          text: "Olá {{1}}, sua consulta está confirmada para amanhã.",
          example: { body_text: [["Maria"]] },
        },
      ],
    });

    // ─── 5. o banco guarda o mapa do campo ───────────────────────────────────
    const linha = await admin
      .from("meta_templates")
      .select("status, category, field_map")
      .eq("organization_id", creds.org_id)
      .eq("name", NOME_NA_META)
      .single();
    expect(linha.error).toBeNull();
    expect(linha.data).toMatchObject({
      status: "PENDING",
      field_map: {
        corpo: "Olá {{1}}, sua consulta está confirmada para amanhã.",
        campos: { "1": "primeiro_nome" },
      },
    });

    // ─── 6. a lista mostra o modelo em análise ───────────────────────────────
    await page.getByRole("link", { name: "Ver modelos" }).click();
    await page.waitForURL(/\/app\/modelos$/, { timeout: ESPERA });
    const item = page.getByRole("listitem").filter({ hasText: NOME_NA_TELA.replace("ção", "cao") }).or(
      page.getByRole("listitem").filter({ hasText: SUFIXO }),
    );
    await expect(item.first()).toBeVisible({ timeout: ESPERA });
    await expect(item.first()).toContainText(/análise/i);
    await captura(page, "40-lista");

    // ─── 7. quem atende lê, e só lê ──────────────────────────────────────────
    // Controle: o administrador TEM os botões que o atendente não pode ver.
    await expect(page.getByText("Novo modelo", { exact: true }).first()).toBeVisible();
    const contexto = await browser.newContext();
    const atendente = await contexto.newPage();
    const usuario = creds.users.agent;
    expect(usuario?.email, "sem `users.agent` em .e2e-creds.json").toBeTruthy();
    await atendente.goto("/login");
    await atendente.locator("#email").fill(usuario!.email);
    await atendente.locator("#password").fill(creds.password);
    await atendente.getByRole("button", { name: "Entrar", exact: true }).click();
    await atendente.waitForURL(/\/app\//, { timeout: ESPERA });
    await atendente.goto("/app/modelos");
    await expect(atendente.getByRole("listitem").filter({ hasText: SUFIXO }).first()).toBeVisible({ timeout: ESPERA });
    for (const acao of ["Novo modelo", "Editar", "Apagar", "Conferir agora"]) {
      await expect(atendente.getByText(acao, { exact: true }), acao).toHaveCount(0);
    }
    await captura(atendente, "50-lista-do-atendente");
    await contexto.close();
  });
});
