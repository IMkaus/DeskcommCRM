/**
 * NOVA CONVERSA NO NÚMERO OFICIAL COMEÇA COM MODELO (F2.5) — pela tela.
 *
 * Quem opera abre "Iniciar conversa" no Inbox, digita o telefone de alguém que
 * nunca falou com a empresa e escolhe o número oficial. A caixa de texto livre
 * não aparece: no lugar dela vem o seletor de modelos aprovados, com o nome do
 * cliente já preenchido pelo mapa do passo a passo, e "Criar conversa" só libera
 * com a escolha completa. A conversa abre, fica com quem a iniciou, e o modelo
 * sai por ela.
 *
 * O ENVIO até a Graph só é provado com o servidor apontado para o receptor
 * local — ambiente do `next start`, não da spec. No CI a Graph aponta para uma
 * porta que recusa e não há credencial: o caso confere a tela e a mensagem
 * gravada, e pula a conferência do que chegou à Meta. Para rodar com o receptor:
 *
 *   META_GRAPH_BASE_URL=http://127.0.0.1:3994 META_PHONE_NUMBER_ID=e2e-nova-conversa-oficial \
 *   META_SYSTEM_USER_TOKEN=e2e-token pnpm playwright test tests/e2e/nova-conversa-com-modelo-no-oficial.spec.ts
 *
 * (as três variáveis vão para o `next start`; o token é falso e só existe para o
 * caminho de credencial do ambiente casar a conexão semeada.)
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
const NUMERO_DA_CONEXAO = "e2e-nova-conversa-oficial";
const TEM_RECEPTOR =
  process.env.META_GRAPH_BASE_URL === URL_DO_RECEPTOR && process.env.META_PHONE_NUMBER_ID === NUMERO_DA_CONEXAO;

const EVIDENCIA = path.join(process.cwd(), "evidence", "nova-conversa-com-modelo-no-oficial");
const SUFIXO = String(Date.now()).slice(-6);
const SESSAO = randomUUID();
const MODELO = randomUUID();
const NOME_DO_MODELO = `boas_vindas_e2e_${SUFIXO}`;
const CORPO = "Oi {{1}}, aqui é da clínica. Podemos falar sobre o seu atendimento?";
const TELEFONE = `+55319${SUFIXO}01`;
const NOME_DO_CONTATO = `Joana Teste ${SUFIXO}`;

type Creds = CredsE2E & { org_id: string };

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

interface Recebido {
  caminho: string;
  corpo: Record<string, unknown> | null;
}
const recebidos: Recebido[] = [];
let receptor: http.Server | null = null;

/** O receptor da Graph: guarda o pedido e devolve o que a Meta devolve ao aceitar. */
function receptorDaGraph(): http.Server {
  return http.createServer((req, res) => {
    let bruto = "";
    req.on("data", (c) => (bruto += c));
    req.on("end", () => {
      const corpo = bruto ? (JSON.parse(bruto) as Record<string, unknown>) : null;
      recebidos.push({ caminho: new URL(req.url ?? "/", URL_DO_RECEPTOR).pathname, corpo });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          messaging_product: "whatsapp",
          contacts: [{ input: TELEFONE.slice(1), wa_id: TELEFONE.slice(1) }],
          messages: [{ id: `wamid.E2E${SUFIXO}-${recebidos.length}` }],
        }),
      );
    });
  });
}

async function captura(page: Page, nome: string): Promise<void> {
  fs.mkdirSync(EVIDENCIA, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCIA, `${nome}.png`), fullPage: true });
}

/** Apaga o que esta spec (ou a rodada anterior dela) deixou: conversa, mensagens, contato. */
async function limparContato(orgId: string): Promise<void> {
  const contatos = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", orgId)
    // Exatamente o formato de TELEFONE (6 dígitos de sufixo): `%` casaria
    // qualquer celular de BH terminado em 01 da organização.
    .like("phone_number", "+55319______01");
  const ids = (contatos.data ?? []).map((c) => c.id as string);
  if (ids.length === 0) return;
  const conversas = await admin.from("conversations").select("id").eq("organization_id", orgId).in("contact_id", ids);
  const conversaIds = (conversas.data ?? []).map((c) => c.id as string);
  if (conversaIds.length > 0) {
    await admin.from("messages").delete().eq("organization_id", orgId).in("conversation_id", conversaIds);
    await admin.from("conversations").delete().eq("organization_id", orgId).in("id", conversaIds);
  }
  await admin.from("contacts").delete().eq("organization_id", orgId).in("id", ids);
}

test.describe("nova conversa no número oficial começa com modelo", () => {
  let creds = lerCreds() as Creds;

  test.beforeAll(async () => {
    if (TEM_RECEPTOR) {
      receptor = receptorDaGraph();
      await new Promise<void>((ok) => receptor!.listen(PORTA, "127.0.0.1", ok));
    }
    await limparContato(creds.org_id);
    // Uma rodada interrompida deixa a conexão com o mesmo número: sai antes.
    await admin
      .from("channel_sessions")
      .delete()
      .eq("organization_id", creds.org_id)
      .eq("meta_phone_number_id", NUMERO_DA_CONEXAO);
    const sessao = await admin.from("channel_sessions").insert({
      id: SESSAO,
      organization_id: creds.org_id,
      provider: "meta_cloud",
      meta_phone_number_id: NUMERO_DA_CONEXAO,
      meta_waba_id: `e2e-conta-nova-${SUFIXO}`,
      display_name: `Oficial E2E ${SUFIXO}`,
      phone_number: `+5531900${SUFIXO}`,
      webhook_secret_encrypted: "\\x00",
      status: "WORKING",
    });
    if (sessao.error) throw sessao.error;
    const modelo = await admin.from("meta_templates").insert({
      id: MODELO,
      organization_id: creds.org_id,
      // Como o sync grava: modelo é da CONTA (waba_id), não da conexão. Semear
      // `channel_session_id` passaria pelo ramo que a produção nunca usa.
      channel_session_id: null,
      waba_id: `e2e-conta-nova-${SUFIXO}`,
      name: NOME_DO_MODELO,
      language: "pt_BR",
      status: "APPROVED",
      category: "UTILITY",
      components: [{ type: "BODY", text: CORPO, example: { body_text: [["Maria"]] } }],
      field_map: { corpo: CORPO, campos: { "1": "primeiro_nome" } },
      contract_hash: "",
    });
    if (modelo.error) throw modelo.error;
  });

  test.afterAll(async () => {
    await limparContato(creds.org_id);
    await admin.from("meta_templates").delete().eq("organization_id", creds.org_id).eq("id", MODELO);
    await admin.from("channel_sessions").delete().eq("organization_id", creds.org_id).eq("id", SESSAO);
    if (receptor) await new Promise<void>((ok) => receptor!.close(() => ok()));
  });

  test("contato que nunca falou recebe o modelo pelo painel, sem texto livre", async ({ page }) => {
    test.setTimeout(300_000);
    creds = { ...creds, ...(await loginComoAdmin(page, creds)) };
    await page.goto("/app/inbox");
    await page.getByRole("button", { name: "Iniciar conversa", exact: true }).click();
    const painel = page.getByRole("dialog");
    await painel.getByLabel("Para quem", { exact: true }).fill(TELEFONE);
    await painel.getByLabel("Nome (opcional)", { exact: true }).fill(NOME_DO_CONTATO);

    // ─── 1. o número oficial: com mais de um número, a escolha é por ele ──────
    const numeros = painel.getByRole("radiogroup", { name: "Por qual número" });
    if (await numeros.isVisible().catch(() => false)) {
      await numeros.getByRole("radio", { name: new RegExp(`Oficial E2E ${SUFIXO}`) }).check();
    }

    // ─── 2. sem janela aberta: modelo no lugar da caixa de texto ─────────────
    await expect(painel.getByText("Modelo de mensagem", { exact: true })).toBeVisible({ timeout: ESPERA });
    await expect(painel.getByLabel("Primeira mensagem")).toHaveCount(0);
    const criar = painel.getByRole("button", { name: "Criar conversa", exact: true });
    await expect(criar, "sem modelo escolhido não há o que criar").toBeDisabled();
    await painel.getByRole("searchbox").fill(SUFIXO);
    await painel.getByRole("button", { name: new RegExp(SUFIXO) }).first().click();
    await expect(painel.getByLabel("Nome do cliente")).toHaveValue("Joana");
    await expect(painel).toContainText("Oi Joana, aqui é da clínica.");
    await captura(page, "10-modelo-no-lugar-do-texto");

    // ─── 3. cria: a conversa abre, fica com quem iniciou, e o modelo sai ─────
    const envio = page.waitForResponse(
      (r) => r.url().endsWith("/api/v1/messages") && r.request().method() === "POST",
      { timeout: ESPERA },
    );
    await expect(criar).toBeEnabled();
    await criar.click();
    const resposta = await envio;
    const pedido = resposta.request().postDataJSON() as Record<string, unknown>;
    expect(pedido).toMatchObject({
      type: "template",
      template_name: NOME_DO_MODELO,
      template_language: "pt_BR",
      template_values: { "1": "Joana" },
    });
    await page.waitForURL(/\/app\/inbox\?id=/, { timeout: ESPERA });
    const conversaId = new URL(page.url()).searchParams.get("id")!;

    const conversa = await admin
      .from("conversations")
      .select("assigned_to_user_id, assignee_kind, channel_session_id")
      .eq("organization_id", creds.org_id)
      .eq("id", conversaId)
      .single();
    expect(conversa.error).toBeNull();
    expect(conversa.data?.channel_session_id).toBe(SESSAO);
    expect(conversa.data?.assignee_kind, "a conversa fica com quem a iniciou").toBe("user");
    expect(conversa.data?.assigned_to_user_id).not.toBeNull();

    const mensagens = await admin
      .from("messages")
      .select("type, status, body, template_name")
      .eq("organization_id", creds.org_id)
      .eq("conversation_id", conversaId);
    expect(mensagens.error).toBeNull();
    expect(mensagens.data).toHaveLength(1);
    expect(mensagens.data![0]).toMatchObject({ type: "template", template_name: NOME_DO_MODELO });
    // O texto é o do servidor (F2.1), com o valor dentro.
    expect(mensagens.data![0]!.body).toContain("Oi Joana");
    await captura(page, "20-conversa-aberta");

    // ─── 4. com o receptor, o que chegou à Meta ──────────────────────────────
    if (!TEM_RECEPTOR) {
      test.info().annotations.push({ type: "sem receptor", description: "envio à Graph não conferido" });
      return;
    }
    expect(mensagens.data![0]!.status).toBe("sent");
    const paraMeta = recebidos.filter((r) => r.caminho.endsWith(`/${NUMERO_DA_CONEXAO}/messages`));
    expect(paraMeta).toHaveLength(1);
    expect(paraMeta[0]!.corpo).toMatchObject({
      messaging_product: "whatsapp",
      to: TELEFONE.slice(1),
      type: "template",
      template: {
        name: NOME_DO_MODELO,
        language: { code: "pt_BR" },
        components: [{ type: "body", parameters: [{ type: "text", text: "Joana" }] }],
      },
    });
  });
});
