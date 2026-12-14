import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";
import { test, expect, type Locator, type Page } from "@playwright/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";
import { VARIAVEIS_DO_EVENTO } from "../../lib/agenda/modelo-do-evento";
import { DICIONARIO } from "../../lib/i18n/dicionario";
import { escolherDiaDesenhado, irParaASemanaSeguinte } from "./helpers/agenda-semana-integra";

/**
 * TÍTULO E DESCRIÇÃO DO EVENTO, POR TIPO DE COMPROMISSO — pela tela, como o dono usaria.
 *
 * ─── O que esta spec prova ────────────────────────────────────────────────
 *
 * Em Configurações › Tipos de agendamento, o formulário de um tipo ganhou o bloco "Título e descrição
 * do evento" (migrations 0660 e 0661). O título tem três modos — padrão do sistema, "Meu texto" (fixo ou
 * com variáveis) e "A IA escolhe" —, e a descrição, três também. O dono escolhe o modo, escreve o texto,
 * usa os botões de variável, vê a prévia com um cliente fictício, salva — e, quando alguém marca um
 * horário pela Agenda SEM digitar título, o compromisso nasce com o título que o modo do tipo manda. Os testes de unidade provam a regra e o componente
 * isolados; só a tela prova que as peças se encontram: o botão de variável não envia o formulário, o
 * PATCH leva os campos certos, o recarregar devolve o que foi escrito, e o título que a Agenda mostra
 * é o que o modelo mandou.
 *
 * ─── Como cada medida é feita ─────────────────────────────────────────────
 *
 * Geometria sai de `getBoundingClientRect` / `scrollWidth`, nunca a olho. O número de cada medida vai
 * para `.superpowers/evidence/titulo-do-evento/medidas-*.json` (pasta ignorada pelo git) junto com os
 * screenshots, para o relatório da prova citar o valor e não a impressão.
 *
 * ─── Por que `manager` e não o `admin` do seed ────────────────────────────
 *
 * Criar e editar tipo exige `manager`; o `admin` do seed tem MFA com desafio e esta spec não é sobre
 * login. Mesma escolha de `agenda-tipos-de-agendamento` e `agenda-marcar-pela-tela`.
 *
 * ─── O que ela deixa no banco ─────────────────────────────────────────────
 *
 * Três tipos com nome único por execução (desativados no `afterAll`), compromissos cancelados no fim
 * do caso que os marca, e o idioma do `manager` devolvido ao estado do seed (`locale: null`) direto
 * no banco — se o caso de espanhol falhasse no meio, restaurar pela tela falharia junto.
 */
const RAIZ = path.resolve(__dirname, "../..");
const EVIDENCIA = path.join(RAIZ, ".superpowers", "evidence", "titulo-do-evento");
fs.mkdirSync(EVIDENCIA, { recursive: true });

// Login + criação de dois tipos + marcação pela grade: mais de uma jornada por caso.
test.describe.configure({ mode: "serial", timeout: 150_000 });

interface Creds {
  password: string;
  users: Record<string, { id?: string; email: string } | undefined>;
  agenda?: { tipo_nome: string; tipo_slug: string; contato_nome: string; dono_user_id: string };
}

function lerCreds(): Creds {
  const p = path.join(RAIZ, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  let c = JSON.parse(fs.readFileSync(p, "utf8")) as Creds;
  if (!c.agenda) {
    // A spec semeia o que precisa (o seed é idempotente): depender de outra spec ter rodado antes
    // seria depender da ORDEM de execução.
    execFileSync("npx", ["tsx", "scripts/seed-e2e-agenda.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(p, "utf8")) as Creds;
  }
  if (!c.agenda) throw new Error("seed-e2e-agenda não gravou o bloco `agenda`");
  return c;
}

const creds = lerCreds();

function banco() {
  const c = credenciaisSupabaseDeTeste();
  return createClient(c.url, c.serviceRole, { auth: { autoRefreshToken: false, persistSession: false } });
}

async function entrar(page: Page): Promise<void> {
  const usuario = creds.users.manager;
  if (!usuario) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(usuario.email);
  await page.getByLabel(/senha/i).fill(creds.password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

async function foto(page: Page, nome: string): Promise<void> {
  await page.screenshot({ path: path.join(EVIDENCIA, `${nome}.png`), fullPage: true });
}

function guardarMedidas(nome: string, medidas: unknown): void {
  fs.writeFileSync(path.join(EVIDENCIA, `medidas-${nome}.json`), JSON.stringify(medidas, null, 2));
}

const SUFIXO = Date.now().toString().slice(-6);
const CONTATO = (creds.agenda?.contato_nome ?? "Paciente Agenda E2E") as string;
/**
 * Três tipos: um com variáveis (COM), um que fica como nasceu, o padrão do sistema (SEM), e um que vai de
 * texto fixo a "A IA escolhe" (FIXO).
 */
const COM = { nome: `Titulo Modelo E2E ${SUFIXO}`, id: "" };
const SEM = { nome: `Titulo Padrao E2E ${SUFIXO}`, id: "" };
const FIXO = { nome: `Titulo Fixo E2E ${SUFIXO}`, id: "" };
const TEXTO_FIXO = `Atendimento fixo E2E ${SUFIXO}`;
const idsDeCompromissosCriados: string[] = [];

test.afterAll(async () => {
  const svc = banco();
  // Idioma do `manager` de volta ao estado do seed: `null` é a ausência de preferência.
  const email = creds.users.manager?.email;
  const { data } = await svc.auth.admin.listUsers({ page: 1, perPage: 200 });
  const manager = data?.users.find((u) => u.email === email);
  if (manager) {
    await svc.auth.admin.updateUserById(manager.id, {
      user_metadata: { ...manager.user_metadata, locale: null },
    });
  }
  const ids = [COM.id, SEM.id, FIXO.id].filter(Boolean);
  if (ids.length > 0) await svc.from("calendar_event_types").update({ is_active: false } as never).in("id", ids);
  if (idsDeCompromissosCriados.length > 0) {
    await svc
      .from("calendar_appointments")
      .update({ status: "cancelled" } as never)
      .in("id", idsDeCompromissosCriados)
      .neq("status", "cancelled");
  }
});

/** O tipo no banco, para DIAGNÓSTICO — o que ficou gravado, nunca a prova de que a tela funciona. */
async function tipoNoBanco(id: string) {
  const { data, error } = await banco()
    .from("calendar_event_types")
    .select("event_title_mode, event_title_template, event_description_mode, event_description_template, name, is_active")
    .eq("id", id)
    .single();
  if (error) throw new Error(`tipo ${id}: ${error.message}`);
  return data as unknown as {
    event_title_mode: string;
    event_title_template: string | null;
    event_description_mode: string;
    event_description_template: string | null;
    name: string;
    is_active: boolean;
  };
}

/**
 * Espera o React terminar de trocar o esqueleto pelo conteúdo. O Next transmite a página em pedaços
 * (streaming): até a troca, o HTML traz uma CÓPIA de cada bloco num `<div id="S:n" hidden>` fora do
 * `<main>`, e um `getByTestId(...)` solto casa com as DUAS cópias — o Playwright reprova na hora por
 * "strict mode violation", sem tentar de novo. Medido no trace de uma falha: o snapshot do instante
 * mostra `BODY > DIV#S:0[hidden]`, o seguinte só `MAIN`. A spec irmã `agenda-tipos-de-agendamento`
 * usa o seletor solto e cai igual (3 de 5 casos numa rodada local). Toda carga COMPLETA de página
 * passa por aqui; a navegação pelo cliente (clicar) não tem o problema.
 */
async function esperarOStreaming(page: Page): Promise<void> {
  await page.waitForFunction(() => document.querySelectorAll('[id^="S:"]').length === 0, undefined, {
    timeout: 30_000,
  });
}

function configDosTipos(page: Page): Locator {
  return page.locator("main").getByTestId("tipos-de-agendamento-config");
}

/** Recarrega a página INTEIRA (o que aparece vem do banco, não do estado do React) e espera a tela dos tipos. */
async function recarregarOsTipos(page: Page): Promise<void> {
  await page.reload();
  await expect(configDosTipos(page)).toBeVisible({ timeout: 20_000 });
  await esperarOStreaming(page);
}

async function irParaOsTipos(page: Page): Promise<void> {
  await page.goto("/app/settings/tenant/agenda");
  await expect(configDosTipos(page)).toBeVisible({ timeout: 20_000 });
  await esperarOStreaming(page);
}

async function criarTipoPelaTela(page: Page, nome: string): Promise<string> {
  await page.getByTestId("abrir-novo-tipo").click();
  await expect(page.getByTestId("form-novo-tipo")).toBeVisible();
  await page.getByTestId("novo-tipo-nome").fill(nome);
  await page.getByTestId("novo-tipo-duracao").fill("30");
  // O atendente do seed é quem tem jornada publicada: um tipo sem ele existe e não oferece horário.
  const dono = page.getByTestId("novo-tipo-dono");
  const rotulos = await dono.locator("option").allInnerTexts();
  const atendente = rotulos.find((r) => /agent/i.test(r));
  expect(atendente, `o seletor de responsável não oferece o atendente do seed: ${JSON.stringify(rotulos)}`).toBeTruthy();
  await dono.selectOption({ label: atendente! });
  await page.getByTestId("salvar-novo-tipo").click();
  const linha = page.getByTestId("lista-de-tipos").getByRole("listitem").filter({ hasText: nome });
  await expect(linha, "criei o tipo e ele não apareceu na lista").toBeVisible({ timeout: 20_000 });
  const testid = await linha.getAttribute("data-testid");
  const id = testid?.replace("tipo-", "");
  expect(id, "a linha do tipo não traz o id no data-testid").toMatch(/^[0-9a-f-]{36}$/);
  return id!;
}

/** Abre o formulário do tipo (se já não estiver aberto) e espera o bloco novo. */
async function abrirEdicao(page: Page, tipoId: string): Promise<Locator> {
  const bloco = page.getByTestId(`modelo-do-evento-${tipoId}`);
  if (!(await bloco.isVisible())) await page.getByTestId(`editar-${tipoId}`).click();
  await expect(bloco, "abri Editar e o bloco 'Título e descrição do evento' não apareceu").toBeVisible({
    timeout: 15_000,
  });
  return bloco;
}

type ModoDoTitulo = "padrao" | "modelo" | "ia";

/** Escolhe o modo do título no seletor da tela. O campo de texto só existe no modo "Meu texto". */
async function escolherModoDoTitulo(page: Page, tipoId: string, modo: ModoDoTitulo): Promise<void> {
  await page.getByTestId(`modelo-modo-titulo-${tipoId}`).selectOption(modo);
  await expect(page.getByTestId(`modelo-titulo-${tipoId}`)).toHaveCount(modo === "modelo" ? 1 : 0);
}

/** O <label> que envolve um campo — o texto dele inclui o das opções, então a asserção é `toContainText`. */
function rotuloDoCampo(page: Page, testid: string): Locator {
  return page.locator("label", { has: page.getByTestId(testid) });
}

/** Eventos que MUTAM tipos, observados no navegador: clicar num botão de variável não pode gerar nenhum. */
function observarMutacoes(page: Page): string[] {
  const vistos: string[] = [];
  page.on("request", (r) => {
    if (["POST", "PATCH", "PUT", "DELETE"].includes(r.method()) && r.url().includes("/api/v1/agenda/tipos")) {
      vistos.push(`${r.method()} ${new URL(r.url()).pathname}`);
    }
  });
  return vistos;
}

interface MedidasDoBloco {
  viewport: { largura: number; altura: number };
  pagina: { scrollWidth: number; clientWidth: number };
  bloco: { esquerda: number; direita: number; largura: number };
  estourosDoContainer: Array<{ alvo: string; direita: number; esquerda: number }>;
  estourosDeTexto: Array<{ alvo: string; scrollWidth: number; clientWidth: number }>;
  botoesDeVariavel: Array<{ nome: string; largura: number; altura: number }>;
  alturaDoCampoDoTitulo: number;
  alturaDosSeletores: { titulo: number; descricao: number };
  alturaDaPrevia: number;
}

/** Tudo por `getBoundingClientRect` / `scrollWidth`, dentro do navegador. */
async function medirBloco(page: Page, tipoId: string): Promise<MedidasDoBloco> {
  return page.evaluate((id) => {
    const bloco = document.querySelector(`[data-testid="modelo-do-evento-${id}"]`) as HTMLElement;
    const caixa = bloco.getBoundingClientRect();
    const alvos = Array.from(bloco.querySelectorAll<HTMLElement>("button, input, select, textarea, p, legend"));
    const nomeDe = (el: HTMLElement) => el.getAttribute("data-testid") ?? `${el.tagName.toLowerCase()}:${(el.textContent ?? "").trim().slice(0, 30)}`;
    const estourosDoContainer = alvos
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.right > caixa.right + 0.5 || r.left < caixa.left - 0.5)
      .map(({ el, r }) => ({ alvo: nomeDe(el), direita: r.right, esquerda: r.left }));
    const estourosDeTexto = alvos
      .filter((el) => el.scrollWidth > el.clientWidth + 1 && el.tagName !== "SELECT")
      .map((el) => ({ alvo: nomeDe(el), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    const botoes = Array.from(bloco.querySelectorAll<HTMLElement>('button[data-testid^="modelo-variavel-"]')).map((b) => {
      const r = b.getBoundingClientRect();
      return { nome: (b.textContent ?? "").trim(), largura: r.width, altura: r.height };
    });
    const campo = bloco.querySelector<HTMLElement>(`[data-testid="modelo-titulo-${id}"]`)!.getBoundingClientRect();
    const previa = bloco.querySelector<HTMLElement>(`[data-testid="modelo-previa-titulo-${id}"]`)!.getBoundingClientRect();
    const alturaDe = (testid: string) =>
      bloco.querySelector<HTMLElement>(`[data-testid="${testid}-${id}"]`)!.getBoundingClientRect().height;
    return {
      viewport: { largura: window.innerWidth, altura: window.innerHeight },
      pagina: { scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth },
      bloco: { esquerda: caixa.left, direita: caixa.right, largura: caixa.width },
      estourosDoContainer,
      estourosDeTexto,
      botoesDeVariavel: botoes,
      alturaDoCampoDoTitulo: campo.height,
      alturaDosSeletores: { titulo: alturaDe("modelo-modo-titulo"), descricao: alturaDe("modelo-modo") },
      alturaDaPrevia: previa.height,
    };
  }, tipoId);
}

// ═════════════════════════════════════════════════════════════════════════════════════════════════
// a. O bloco aparece e CABE — no desktop e no celular
// ═════════════════════════════════════════════════════════════════════════════════════════════════
test("a. crio três tipos pela tela, e o bloco 'Título e descrição do evento' cabe em 1280×800 e em 390×844", async ({
  page,
}) => {
  await entrar(page);
  await irParaOsTipos(page);

  COM.id = await criarTipoPelaTela(page, COM.nome);
  SEM.id = await criarTipoPelaTela(page, SEM.nome);
  FIXO.id = await criarTipoPelaTela(page, FIXO.nome);
  expect(new Set([COM.id, SEM.id, FIXO.id]).size).toBe(3);

  const medidas: Record<string, MedidasDoBloco> = {};
  for (const [rotulo, tela] of [
    ["desktop-1280x800", { width: 1280, height: 800 }],
    ["celular-390x844", { width: 390, height: 844 }],
  ] as const) {
    await page.setViewportSize(tela);
    await irParaOsTipos(page);
    const bloco = await abrirEdicao(page, COM.id);
    await bloco.scrollIntoViewIfNeeded();
    await expect(bloco.locator("legend")).toHaveText("Título e descrição do evento");
    await expect(rotuloDoCampo(page, `modelo-modo-titulo-${COM.id}`)).toContainText("Título do evento");
    await expect(rotuloDoCampo(page, `modelo-modo-${COM.id}`)).toContainText("Descrição do evento");
    // O tipo nasce no padrão: o título do sistema, sem campo de texto nem botões de variável.
    await expect(page.getByTestId(`modelo-modo-titulo-${COM.id}`)).toHaveValue("padrao");
    await expect(page.getByTestId(`modelo-titulo-${COM.id}`)).toHaveCount(0);
    await expect(page.getByTestId(`modelo-variavel-nome-${COM.id}`)).toHaveCount(0);
    await expect(bloco.getByText("O título de sempre: Serviço - Cliente.")).toBeVisible();
    // Os três modos do título, na ordem do produto.
    const rotulosDoTitulo = await page.getByTestId(`modelo-modo-titulo-${COM.id}`).locator("option").allInnerTexts();
    expect(rotulosDoTitulo).toEqual(["Padrão do sistema", "Meu texto (fixo ou com variáveis)", "A IA escolhe"]);
    await foto(page, `a-titulo-no-padrao-${rotulo}`);
    // "Meu texto" abre o campo e os botões de variável.
    await escolherModoDoTitulo(page, COM.id, "modelo");
    await expect(rotuloDoCampo(page, `modelo-titulo-${COM.id}`)).toContainText("Texto do título");
    // Os botões de variável: um por variável do produto, na ordem do produto.
    for (const v of VARIAVEIS_DO_EVENTO) {
      await expect(page.getByTestId(`modelo-variavel-${v}-${COM.id}`), `falta o botão da variável ${v}`).toBeVisible();
    }

    const m = await medirBloco(page, COM.id);
    medidas[rotulo] = m;
    await foto(page, `a-bloco-${rotulo}`);

    // Sem rolagem horizontal da PÁGINA.
    expect(m.pagina.scrollWidth, `${rotulo}: a página rola na horizontal`).toBeLessThanOrEqual(m.pagina.clientWidth);
    // Nada do bloco estoura o contêiner dele.
    expect(m.estourosDoContainer, `${rotulo}: elementos que passam da borda do bloco`).toEqual([]);
    expect(m.estourosDeTexto, `${rotulo}: texto que passa da própria caixa`).toEqual([]);
    // O bloco todo dentro da janela.
    expect(m.bloco.direita, `${rotulo}: o bloco passa da borda da janela`).toBeLessThanOrEqual(m.viewport.largura);
    expect(m.botoesDeVariavel.length).toBe(VARIAVEIS_DO_EVENTO.length);
    // Alvo de toque: o piso do WCAG 2.2 (2.5.8) é 24 px. O número real vai para o relatório.
    for (const b of m.botoesDeVariavel) {
      expect(b.altura, `${rotulo}: o botão ${b.nome} é baixo demais para o dedo`).toBeGreaterThanOrEqual(24);
    }
    // Os dois seletores de modo também são alvos de toque.
    expect(m.alturaDosSeletores.titulo, `${rotulo}: o seletor do modo do título é baixo demais`).toBeGreaterThanOrEqual(24);
    expect(m.alturaDosSeletores.descricao, `${rotulo}: o seletor do modo da descrição é baixo demais`).toBeGreaterThanOrEqual(24);
  }
  guardarMedidas("a-geometria", medidas);
  await page.setViewportSize({ width: 1280, height: 800 });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════════
// b. Escrever o modelo do título com o teclado E com os botões de variável
// ═════════════════════════════════════════════════════════════════════════════════════════════════
test("b. escrevo {{tipo}} - {{primeiro_nome}} digitando e clicando nos botões: o campo e a prévia batem, e nada é enviado", async ({
  page,
}) => {
  await entrar(page);
  await irParaOsTipos(page);
  await abrirEdicao(page, COM.id);
  const mutacoes = observarMutacoes(page);

  // No padrão, a prévia mostra o título do sistema — com o cliente fictício, não com gente de verdade.
  await expect(page.getByTestId(`modelo-previa-titulo-${COM.id}`)).toHaveText(`${COM.nome} - Lucas Almeida`);
  await escolherModoDoTitulo(page, COM.id, "modelo");
  const campo = page.getByTestId(`modelo-titulo-${COM.id}`);
  await expect(campo, "o tipo recém-criado nasceu com texto de título").toHaveValue("");
  // "Meu texto" sem texto: a tela avisa que é preciso escrever, e a prévia continua mostrando o que o
  // sistema faria (o padrão).
  const avisoDoTituloVazio = page
    .getByTestId(`modelo-do-evento-${COM.id}`)
    .getByText("Escreva o texto do título ou escolha outro modo.");
  await expect(avisoDoTituloVazio).toBeVisible();
  await expect(page.getByTestId(`modelo-previa-titulo-${COM.id}`)).toHaveText(`${COM.nome} - Lucas Almeida`);

  await campo.click();
  await page.getByTestId(`modelo-variavel-tipo-${COM.id}`).click();
  await expect(campo).toHaveValue("{{tipo}}");
  // O botão tirou o foco do campo; o componente devolve, com o cursor depois da variável.
  await expect(campo, "depois de clicar no botão o foco não voltou ao campo").toBeFocused();
  await page.keyboard.type(" - ");
  await page.getByTestId(`modelo-variavel-primeiro_nome-${COM.id}`).click();
  await expect(campo).toHaveValue("{{tipo}} - {{primeiro_nome}}");
  await expect(avisoDoTituloVazio, "escrevi o texto do título e o aviso de 'escreva' continuou na tela").toHaveCount(0);

  // A prévia: o modelo renderizado com o cliente FICTÍCIO, e dita como exemplo.
  const previa = page.getByTestId(`modelo-previa-titulo-${COM.id}`);
  await expect(previa).toHaveText(`${COM.nome} - Lucas`);
  const caixaDoExemplo = page.getByTestId(`modelo-do-evento-${COM.id}`).getByText("Exemplo, com um cliente fictício:");
  await expect(caixaDoExemplo, "a prévia não diz que é um exemplo").toBeVisible();
  const dentro = await page.evaluate((id) => {
    const p = document.querySelector(`[data-testid="modelo-previa-titulo-${id}"]`) as HTMLElement;
    const caixa = p.parentElement as HTMLElement;
    const rp = p.getBoundingClientRect();
    const rc = caixa.getBoundingClientRect();
    return {
      textoDaCaixa: (caixa.textContent ?? "").trim().slice(0, 60),
      prévia: { topo: rp.top, base: rp.bottom, esq: rp.left, dir: rp.right },
      caixa: { topo: rc.top, base: rc.bottom, esq: rc.left, dir: rc.right },
      borda: getComputedStyle(caixa).borderTopStyle,
    };
  }, COM.id);
  expect(dentro.textoDaCaixa.startsWith("Exemplo, com um cliente fictício:")).toBe(true);
  expect(dentro.borda, "a caixa do exemplo devia ser tracejada, para não parecer dado real").toBe("dashed");
  expect(dentro.prévia.topo).toBeGreaterThanOrEqual(dentro.caixa.topo);
  expect(dentro.prévia.base).toBeLessThanOrEqual(dentro.caixa.base);
  expect(dentro.prévia.dir).toBeLessThanOrEqual(dentro.caixa.dir);

  // Botão no MEIO do texto: entra onde está o cursor, não no fim.
  await campo.press("Home");
  await page.getByTestId(`modelo-variavel-nome-${COM.id}`).click();
  await expect(campo).toHaveValue("{{nome}}{{tipo}} - {{primeiro_nome}}");
  await campo.fill("{{tipo}} - {{primeiro_nome}}");
  await expect(campo).toHaveValue("{{tipo}} - {{primeiro_nome}}");

  // NENHUM botão de variável enviou o formulário: zero escritas em /api/v1/agenda/tipos.
  expect(mutacoes, "clicar num botão de variável disparou uma escrita (enviou o formulário)").toEqual([]);
  await foto(page, "b-modelo-do-titulo-e-previa");
});

// ═════════════════════════════════════════════════════════════════════════════════════════════════
// c. Os modos da descrição, e o que acontece ao salvar
// ═════════════════════════════════════════════════════════════════════════════════════════════════
test("c. descrição: 'Meu modelo' vazio avisa, preenchido não; 'A IA resume o pedido' esconde o campo — e o que acontece ao salvar", async ({
  page,
}) => {
  await entrar(page);
  await irParaOsTipos(page);
  await abrirEdicao(page, COM.id);
  const bloco = page.getByTestId(`modelo-do-evento-${COM.id}`);
  const modo = page.getByTestId(`modelo-modo-${COM.id}`);
  const area = page.getByTestId(`modelo-descricao-${COM.id}`);
  const dica = bloco.getByText("Escreva o modelo da descrição ou escolha outro modo.");
  const apoioDaIa = bloco.getByText("O que a IA escrever vai para o Google Agenda.");

  // Padrão: nem campo de modelo, nem texto de apoio da IA.
  await expect(modo).toHaveValue("padrao");
  await expect(area).toHaveCount(0);
  await expect(apoioDaIa).toHaveCount(0);

  // "Meu modelo", vazio: o campo nasce e a dica inline avisa que vazio não salva.
  await modo.selectOption("modelo");
  await expect(area).toBeVisible();
  await expect(dica, "modo 'Meu modelo' sem texto: a dica não apareceu").toBeVisible();
  await foto(page, "c-modelo-vazio-com-dica");
  await area.fill("Cliente: {{nome}}\nTelefone: {{telefone}}");
  await expect(dica, "preenchi o modelo e a dica continuou na tela").toHaveCount(0);
  await expect(page.getByTestId(`modelo-previa-descricao-${COM.id}`)).toContainText("Cliente: Lucas Almeida");
  await expect(page.getByTestId(`modelo-previa-descricao-${COM.id}`)).toContainText("Telefone: +5511900001234");
  await area.fill("");
  await expect(dica, "esvaziei o modelo e a dica não voltou").toBeVisible();

  // "Meu modelo" vazio e SALVAR: a rota recusa; o que a tela mostra?
  await escolherModoDoTitulo(page, COM.id, "modelo");
  await page.getByTestId(`modelo-titulo-${COM.id}`).fill("{{tipo}} - {{primeiro_nome}}");
  const recusa = page.waitForResponse((r) => r.url().includes("/api/v1/agenda/tipos") && r.request().method() === "PATCH");
  await page.getByTestId(`salvar-${COM.id}`).click();
  const respRecusa = await recusa;
  const corpoRecusa = await respRecusa.text();
  // O que a pessoa LÊ depois da recusa: o aviso (toast) que a tela mostra.
  const aviso = page.locator("[data-sonner-toast]").first();
  await aviso.waitFor({ state: "visible", timeout: 8_000 }).catch(() => undefined);
  const avisosDaTela = await page.locator("[data-sonner-toast]").allInnerTexts();
  guardarMedidas("c-salvar-modelo-vazio", {
    status: respRecusa.status(),
    corpo: corpoRecusa.slice(0, 400),
    avisosDaTela,
  });
  expect(respRecusa.status(), `o modo 'Meu modelo' sem texto foi aceito pela rota: ${corpoRecusa}`).toBe(422);
  // O formulário continua aberto (a pessoa não perde o que escreveu) e o banco não mudou.
  await expect(bloco).toBeVisible();
  await expect(page.getByTestId(`modelo-titulo-${COM.id}`)).toHaveValue("{{tipo}} - {{primeiro_nome}}");
  expect((await tipoNoBanco(COM.id)).event_description_mode, "o salvamento recusado mudou o banco").toBe("padrao");
  expect(avisosDaTela.length, "a rota recusou e a tela não disse nada à pessoa").toBeGreaterThan(0);
  await foto(page, "c-salvar-modelo-vazio-recusado");

  // "A IA resume o pedido": o texto de apoio aparece e o campo do modelo some.
  await modo.selectOption("ia");
  await expect(apoioDaIa, "modo IA: o texto de apoio não apareceu").toBeVisible();
  await expect(area, "modo IA: o campo do modelo continua na tela").toHaveCount(0);
  await expect(dica).toHaveCount(0);
  await expect(page.getByTestId(`modelo-previa-descricao-${COM.id}`)).toContainText("A IA escreve aqui um resumo");
  await foto(page, "c-modo-ia");

  // Salvar no modo IA: o PATCH leva o modo e NÃO leva modelo de descrição.
  const salvou = page.waitForResponse((r) => r.url().includes("/api/v1/agenda/tipos") && r.request().method() === "PATCH");
  await page.getByTestId(`salvar-${COM.id}`).click();
  const resp = await salvou;
  expect(resp.status(), `salvar no modo IA falhou: ${await resp.text()}`).toBe(200);
  const enviado = JSON.parse(resp.request().postData() ?? "{}") as Record<string, unknown>;
  expect(enviado.event_description_mode).toBe("ia");
  expect(enviado.event_description_template).toBeNull();
  expect(enviado.event_title_mode).toBe("modelo");
  expect(enviado.event_title_template).toBe("{{tipo}} - {{primeiro_nome}}");

  // Diagnóstico no banco; a prova de UX é a recarga, no caso e.
  const gravado = await tipoNoBanco(COM.id);
  expect(gravado.event_description_mode).toBe("ia");
  expect(gravado.event_description_template).toBeNull();
  expect(gravado.event_title_mode).toBe("modelo");
  expect(gravado.event_title_template).toBe("{{tipo}} - {{primeiro_nome}}");
});

// ═════════════════════════════════════════════════════════════════════════════════════════════════
// d. O limite de tamanho
// ═════════════════════════════════════════════════════════════════════════════════════════════════
test("d. estourar o limite: o campo para em 200 caracteres e a variável que não cabe avisa 'não cabe'", async ({
  page,
}) => {
  await entrar(page);
  await irParaOsTipos(page);
  await abrirEdicao(page, COM.id);
  await escolherModoDoTitulo(page, COM.id, "modelo");
  const campo = page.getByTestId(`modelo-titulo-${COM.id}`);
  const aviso = page.getByTestId(`modelo-sem-espaco-${COM.id}`);
  const mutacoes = observarMutacoes(page);

  // 201 teclas: o navegador para na 200ª (maxlength) — o campo NUNCA passa do limite.
  await campo.fill("");
  await campo.click();
  await campo.pressSequentially("x".repeat(201));
  const aoDigitar = await campo.inputValue();
  expect(aoDigitar.length, "digitei 201 caracteres e o campo passou de 200").toBe(200);

  // Colar texto grande também é cortado pelo navegador no limite.
  await campo.fill("");
  await campo.focus();
  await page.keyboard.insertText("y".repeat(300));
  const aoColar = await campo.inputValue();
  expect(aoColar.length, "colei 300 caracteres e o campo passou de 200").toBeLessThanOrEqual(200);

  // Variável que não cabe: 195 caracteres + {{primeiro_nome}} (16) = 211 > 200.
  await campo.fill("z".repeat(195));
  await expect(aviso).toHaveCount(0);
  await page.getByTestId(`modelo-variavel-primeiro_nome-${COM.id}`).click();
  await expect(aviso, "a variável não coube e a tela não disse nada").toBeVisible();
  await expect(aviso).toHaveText("Essa variável não cabe: o título do evento aceita até 200 caracteres.");
  expect((await campo.inputValue()).length, "a variável que não cabe foi inserida pela metade").toBe(195);
  expect(await campo.inputValue()).not.toContain("{{");
  // A dica mora ao lado dos botões e cabe na janela.
  const caixa = await aviso.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { direita: r.right, largura: window.innerWidth };
  });
  expect(caixa.direita).toBeLessThanOrEqual(caixa.largura);
  await foto(page, "d-variavel-nao-cabe");
  // Mexer no campo apaga a dica.
  await campo.press("End");
  await page.keyboard.press("Backspace");
  await expect(aviso, "mexi no campo e a dica continuou").toHaveCount(0);

  // Variável de 8 caracteres também não cabe quando faltam 5.
  await campo.fill("w".repeat(195));
  await page.getByTestId(`modelo-variavel-tipo-${COM.id}`).click();
  await expect(aviso).toBeVisible();
  expect((await campo.inputValue()).length).toBe(195);

  // A mesma regra na descrição (limite de 2000).
  const modo = page.getByTestId(`modelo-modo-${COM.id}`);
  await modo.selectOption("modelo");
  const area = page.getByTestId(`modelo-descricao-${COM.id}`);
  await area.fill("d".repeat(1995));
  await area.focus();
  await page.getByTestId(`modelo-variavel-primeiro_nome-${COM.id}`).click();
  await expect(aviso).toHaveText("Essa variável não cabe: o modelo da descrição aceita até 2000 caracteres.");
  expect((await area.inputValue()).length).toBe(1995);
  await foto(page, "d-descricao-nao-cabe");

  expect(mutacoes, "estourar o limite enviou o formulário").toEqual([]);
});

// ═════════════════════════════════════════════════════════════════════════════════════════════════
// e. Salvar, recarregar, e o tipo sem modelo continua no padrão
// ═════════════════════════════════════════════════════════════════════════════════════════════════
test("e. salvo o modelo, recarrego a página e ele continua no campo e na prévia; o tipo sem modelo mostra o padrão", async ({
  page,
}) => {
  await entrar(page);
  await irParaOsTipos(page);
  await abrirEdicao(page, COM.id);

  await escolherModoDoTitulo(page, COM.id, "modelo");
  await page.getByTestId(`modelo-titulo-${COM.id}`).fill("{{tipo}} - {{primeiro_nome}}");
  await page.getByTestId(`modelo-modo-${COM.id}`).selectOption("modelo");
  await page.getByTestId(`modelo-descricao-${COM.id}`).fill("Cliente: {{nome}}\nTelefone: {{telefone}}");
  const salvou = page.waitForResponse((r) => r.url().includes("/api/v1/agenda/tipos") && r.request().method() === "PATCH");
  await page.getByTestId(`salvar-${COM.id}`).click();
  const resp = await salvou;
  expect(resp.status(), `salvar falhou: ${await resp.text()}`).toBe(200);
  // O formulário fecha e a lista se atualiza (a tela relê o servidor).
  await expect(page.getByTestId(`form-editar-${COM.id}`)).toHaveCount(0, { timeout: 15_000 });
  await foto(page, "e-depois-de-salvar");

  // Recarrega a página INTEIRA: o que aparece vem do banco, não do estado do React.
  await recarregarOsTipos(page);
  await abrirEdicao(page, COM.id);
  await expect(page.getByTestId(`modelo-modo-titulo-${COM.id}`)).toHaveValue("modelo");
  await expect(page.getByTestId(`modelo-titulo-${COM.id}`)).toHaveValue("{{tipo}} - {{primeiro_nome}}");
  await expect(page.getByTestId(`modelo-modo-${COM.id}`)).toHaveValue("modelo");
  await expect(page.getByTestId(`modelo-descricao-${COM.id}`)).toHaveValue("Cliente: {{nome}}\nTelefone: {{telefone}}");
  await expect(page.getByTestId(`modelo-previa-titulo-${COM.id}`)).toHaveText(`${COM.nome} - Lucas`);
  await expect(page.getByTestId(`modelo-previa-descricao-${COM.id}`)).toContainText("Cliente: Lucas Almeida");
  await foto(page, "e-depois-de-recarregar-com-modelo");

  // Diagnóstico direto no banco local — nunca a prova de UX.
  const gravado = await tipoNoBanco(COM.id);
  guardarMedidas("e-banco-com-modelo", gravado);
  expect(gravado.event_title_mode).toBe("modelo");
  expect(gravado.event_title_template).toBe("{{tipo}} - {{primeiro_nome}}");
  expect(gravado.event_description_mode).toBe("modelo");
  expect(gravado.event_description_template).toBe("Cliente: {{nome}}\nTelefone: {{telefone}}");

  // O OUTRO tipo, que ninguém tocou: continua no padrão, e a prévia mostra "Serviço - Cliente".
  await abrirEdicao(page, SEM.id);
  await expect(page.getByTestId(`modelo-modo-titulo-${SEM.id}`)).toHaveValue("padrao");
  await expect(page.getByTestId(`modelo-titulo-${SEM.id}`)).toHaveCount(0);
  await expect(page.getByTestId(`modelo-modo-${SEM.id}`)).toHaveValue("padrao");
  await expect(page.getByTestId(`modelo-descricao-${SEM.id}`)).toHaveCount(0);
  await expect(page.getByTestId(`modelo-previa-titulo-${SEM.id}`)).toHaveText(`${SEM.nome} - Lucas Almeida`);
  // Salvar sem mexer no bloco NÃO inventa modelo: o vazio continua vazio.
  const salvouSem = page.waitForResponse((r) => r.url().includes("/api/v1/agenda/tipos") && r.request().method() === "PATCH");
  await page.getByTestId(`salvar-${SEM.id}`).click();
  expect((await salvouSem).status()).toBe(200);
  const semDepois = await tipoNoBanco(SEM.id);
  expect(semDepois.event_title_mode).toBe("padrao");
  expect(semDepois.event_title_template).toBeNull();
  expect(semDepois.event_description_mode).toBe("padrao");
  expect(semDepois.event_description_template).toBeNull();
  await foto(page, "e-tipo-sem-modelo-no-padrao");
});

// ═════════════════════════════════════════════════════════════════════════════════════════════════
// e2. Título FIXO: o mesmo texto em todos os compromissos, sem variável nenhuma
// ═════════════════════════════════════════════════════════════════════════════════════════════════
test("e2. título fixo: escrevo um texto sem variável, a prévia mostra exatamente ele, e salvo + recarrego", async ({
  page,
}) => {
  await entrar(page);
  await irParaOsTipos(page);
  await abrirEdicao(page, FIXO.id);
  await escolherModoDoTitulo(page, FIXO.id, "modelo");
  await page.getByTestId(`modelo-titulo-${FIXO.id}`).fill(TEXTO_FIXO);
  // Sem variável, o título é o mesmo em todos os compromissos — a tela diz isso.
  await expect(
    page.getByTestId(`modelo-do-evento-${FIXO.id}`).getByText("Sem variáveis, o título é o mesmo em todos os compromissos."),
  ).toBeVisible();
  await expect(page.getByTestId(`modelo-previa-titulo-${FIXO.id}`)).toHaveText(TEXTO_FIXO);
  await foto(page, "e2-titulo-fixo-na-previa");

  const salvou = page.waitForResponse((r) => r.url().includes("/api/v1/agenda/tipos") && r.request().method() === "PATCH");
  await page.getByTestId(`salvar-${FIXO.id}`).click();
  const resp = await salvou;
  expect(resp.status(), `salvar o título fixo falhou: ${await resp.text()}`).toBe(200);
  const enviado = JSON.parse(resp.request().postData() ?? "{}") as Record<string, unknown>;
  expect(enviado.event_title_mode).toBe("modelo");
  expect(enviado.event_title_template).toBe(TEXTO_FIXO);
  await expect(page.getByTestId(`form-editar-${FIXO.id}`)).toHaveCount(0, { timeout: 15_000 });

  await recarregarOsTipos(page);
  await abrirEdicao(page, FIXO.id);
  await expect(page.getByTestId(`modelo-modo-titulo-${FIXO.id}`)).toHaveValue("modelo");
  await expect(page.getByTestId(`modelo-titulo-${FIXO.id}`)).toHaveValue(TEXTO_FIXO);
  await expect(page.getByTestId(`modelo-previa-titulo-${FIXO.id}`)).toHaveText(TEXTO_FIXO);
  const gravado = await tipoNoBanco(FIXO.id);
  guardarMedidas("e2-banco-titulo-fixo", gravado);
  expect(gravado.event_title_mode).toBe("modelo");
  expect(gravado.event_title_template).toBe(TEXTO_FIXO);
});

// ═════════════════════════════════════════════════════════════════════════════════════════════════
// f. Marcar pela Agenda SEM digitar título: o modo do tipo manda — variáveis, padrão ou texto fixo
// ═════════════════════════════════════════════════════════════════════════════════════════════════
/** O POST devolve só o recibo (id, horário, situação) — o título vem da grade e do banco, não da resposta. */
async function marcarPelaTela(page: Page, nomeDoTipo: string): Promise<{ id: string }> {
  await page.goto("/app/agenda");
  await expect(page.getByTestId("tela-agenda").first()).toBeVisible({ timeout: 20_000 });
  await esperarOStreaming(page);
  const dias = await irParaASemanaSeguinte(page);
  await page.getByRole("button", { name: /novo agendamento/i }).click();
  await expect(page.getByTestId("painel-de-marcacao")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("quem-sera-atendido").click();
  await page.getByRole("option", { name: CONTATO }).click();
  await expect(page.getByTestId("tipos-de-agendamento")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: new RegExp(`^${nomeDoTipo}`) }).click();
  await escolherDiaDesenhado(page, dias);
  const horario = page.locator('[data-testid^="horario-"]').first();
  await expect(horario, "o dia foi escolhido e não veio horário nenhum").toBeVisible({ timeout: 15_000 });
  await horario.click();
  await expect(page.getByTestId("confirmacao")).toBeVisible({ timeout: 10_000 });
  const marcou = page.waitForResponse(
    (r) => r.url().includes("/api/v1/agenda/agendamentos") && r.request().method() === "POST",
  );
  await page.getByTestId("confirmar-marcacao").click();
  const resposta = await marcou;
  const corpo = await resposta.text();
  expect(resposta.status(), `a marcação foi recusada: ${corpo}`).toBe(201);
  // A pessoa NÃO digitou título: o painel não manda esse campo.
  const pedido = JSON.parse(resposta.request().postData() ?? "{}") as Record<string, unknown>;
  expect(pedido.title, "o painel mandou um título: este caso mede a marcação SEM título digitado").toBeUndefined();
  const criado = (JSON.parse(corpo) as { data: { id: string } }).data;
  idsDeCompromissosCriados.push(criado.id);
  await expect(page.getByTestId("ver-na-agenda")).toBeVisible({ timeout: 15_000 });
  // O caminho do leigo: depois de marcar, "Ver na agenda" fecha o painel e leva ao compromisso.
  await page.getByTestId("ver-na-agenda").click();
  return { id: criado.id };
}

async function tituloNaGrade(page: Page, id: string): Promise<string> {
  // A grade repinta sozinha (sem F5): o cartão do compromisso criado anuncia o título no aria-label.
  const cartao = page.locator(`button:has([data-testid="faixa-${id}"])`);
  await expect(cartao).toBeAttached({ timeout: 20_000 });
  return (await cartao.getAttribute("aria-label")) ?? "";
}

test("f. marco pela Agenda sem digitar título: o tipo COM modelo usa o modelo, o tipo SEM modelo usa 'Serviço - Cliente'", async ({
  page,
}) => {
  await entrar(page);

  // ── tipo COM modelo ({{tipo}} - {{primeiro_nome}}; descrição "Meu modelo") ──────────────────────
  const com = await marcarPelaTela(page, COM.nome);
  const esperadoCom = `${COM.nome} - ${CONTATO.split(/\s+/)[0]}`;
  const rotuloCom = await tituloNaGrade(page, com.id);
  expect(rotuloCom.startsWith(`${esperadoCom},`), `o cartão da grade diz: ${rotuloCom}`).toBe(true);
  await page.locator(`button:has([data-testid="faixa-${com.id}"])`).click();
  const folhaCom = page.getByRole("dialog");
  await expect(folhaCom.getByText(esperadoCom, { exact: true }).first()).toBeVisible({ timeout: 10_000 });
  await expect(folhaCom).toContainText(`Cliente: ${CONTATO}`);
  await foto(page, "f-compromisso-com-modelo");
  // Diagnóstico no banco: o que o Google receberia é o que está em `calendar_appointments`.
  const { data: linhaCom } = await banco().from("calendar_appointments").select("title, description").eq("id", com.id).single();
  guardarMedidas("f-banco-com-modelo", linhaCom);
  expect((linhaCom as { title: string }).title).toBe(esperadoCom);
  expect((linhaCom as { description: string | null }).description ?? "").toContain(`Cliente: ${CONTATO}`);
  await page.keyboard.press("Escape");

  // ── tipo SEM modelo: o padrão do sistema ───────────────────────────────────────────────────────
  const sem = await marcarPelaTela(page, SEM.nome);
  const esperadoSem = `${SEM.nome} - ${CONTATO}`;
  const rotuloSem = await tituloNaGrade(page, sem.id);
  expect(rotuloSem.startsWith(`${esperadoSem},`), `o cartão da grade diz: ${rotuloSem}`).toBe(true);
  await page.locator(`button:has([data-testid="faixa-${sem.id}"])`).click();
  await expect(page.getByRole("dialog").getByText(esperadoSem, { exact: true }).first()).toBeVisible({ timeout: 10_000 });
  await foto(page, "f-compromisso-sem-modelo");
  const { data: linhaSem } = await banco().from("calendar_appointments").select("title, description").eq("id", sem.id).single();
  guardarMedidas("f-banco-sem-modelo", linhaSem);
  expect((linhaSem as { title: string }).title).toBe(esperadoSem);
  // Pessoa marcando sem modelo de descrição: a descrição segue nula, como sempre foi.
  expect((linhaSem as { description: string | null }).description).toBeNull();
  await page.keyboard.press("Escape");

  // ── tipo com TEXTO FIXO: o mesmo título para qualquer cliente ──────────────────────────────────
  const fixo = await marcarPelaTela(page, FIXO.nome);
  const rotuloFixo = await tituloNaGrade(page, fixo.id);
  expect(rotuloFixo.startsWith(`${TEXTO_FIXO},`), `o cartão da grade diz: ${rotuloFixo}`).toBe(true);
  // O cartão monta "<título>, <horário>, com <cliente>, atendido por <atendente>": o cliente aparece DEPOIS,
  // como campo próprio. O título em si — o que vai para o Google — é só o texto fixo, sem o cliente.
  expect(rotuloFixo.split(", ")[0], "o título do cartão devia ser só o texto fixo").toBe(TEXTO_FIXO);
  await page.locator(`button:has([data-testid="faixa-${fixo.id}"])`).click();
  await expect(page.getByRole("dialog").getByText(TEXTO_FIXO, { exact: true }).first()).toBeVisible({ timeout: 10_000 });
  await foto(page, "f-compromisso-com-titulo-fixo");
  const { data: linhaFixo } = await banco().from("calendar_appointments").select("title").eq("id", fixo.id).single();
  guardarMedidas("f-banco-titulo-fixo", linhaFixo);
  expect((linhaFixo as { title: string }).title).toBe(TEXTO_FIXO);
  await page.keyboard.press("Escape");

  // LIMPEZA pelo mesmo caminho de um humano (cookie da sessão), e não por service role.
  for (const id of [com.id, sem.id, fixo.id]) {
    const apagou = await page.request.delete("/api/v1/agenda/agendamentos", {
      data: { id, reason: "limpeza da spec do modelo do evento" },
    });
    expect(apagou.ok(), `não consegui cancelar o compromisso ${id} (${apagou.status()})`).toBe(true);
  }
});

// ═════════════════════════════════════════════════════════════════════════════════════════════════
// h. "A IA escolhe": o modo salva, volta depois do recarregar, e a pessoa que marca pela tela não é a IA
// ═════════════════════════════════════════════════════════════════════════════════════════════════
test("h. 'A IA escolhe': o campo de texto some, a prévia explica, salva e volta ao recarregar; marcar pela tela cai no padrão", async ({
  page,
}) => {
  await entrar(page);
  await irParaOsTipos(page);
  const bloco = await abrirEdicao(page, FIXO.id);
  // O tipo está em "Meu texto" (caso e2): trocar para a IA tira o campo e os botões de variável.
  await expect(page.getByTestId(`modelo-titulo-${FIXO.id}`)).toBeVisible();
  await escolherModoDoTitulo(page, FIXO.id, "ia");
  await expect(page.getByTestId(`modelo-variavel-nome-${FIXO.id}`), "modo IA: os botões de variável continuam").toHaveCount(0);
  await expect(bloco.getByText("O que a IA escrever vai para o Google Agenda.").first()).toBeVisible();
  const previa = page.getByTestId(`modelo-previa-titulo-${FIXO.id}`);
  await expect(previa).toHaveText(
    "A IA escreve o título ao marcar: o serviço e quem vai ser atendido. Se ela não escrever, vale o padrão do sistema.",
  );
  await expect(previa, "no modo IA a prévia não pode mostrar um título que ainda não existe").not.toContainText("Lucas");
  // A prévia explicativa cabe na caixa dela.
  const cabe = await previa.evaluate((el) => ({ rolagem: el.scrollWidth, largura: el.clientWidth }));
  expect(cabe.rolagem).toBeLessThanOrEqual(cabe.largura);
  await foto(page, "h-modo-ia-no-formulario");

  const salvou = page.waitForResponse((r) => r.url().includes("/api/v1/agenda/tipos") && r.request().method() === "PATCH");
  await page.getByTestId(`salvar-${FIXO.id}`).click();
  const resp = await salvou;
  expect(resp.status(), `salvar o modo IA falhou: ${await resp.text()}`).toBe(200);
  const enviado = JSON.parse(resp.request().postData() ?? "{}") as Record<string, unknown>;
  expect(enviado.event_title_mode).toBe("ia");
  // O texto fixo de antes não viaja: o modo manda, e o banco não guarda o que a pessoa deixou de usar.
  expect(enviado.event_title_template).toBeNull();

  await recarregarOsTipos(page);
  await abrirEdicao(page, FIXO.id);
  await expect(page.getByTestId(`modelo-modo-titulo-${FIXO.id}`)).toHaveValue("ia");
  await expect(page.getByTestId(`modelo-titulo-${FIXO.id}`)).toHaveCount(0);
  await foto(page, "h-modo-ia-depois-de-recarregar");
  const gravado = await tipoNoBanco(FIXO.id);
  guardarMedidas("h-banco-modo-ia", gravado);
  expect(gravado.event_title_mode).toBe("ia");
  expect(gravado.event_title_template).toBeNull();

  // Quem marca pela tela é uma PESSOA, não a IA: sem título digitado, vale a rede de segurança — o padrão
  // do sistema. (O título que a IA escreve ao marcar pelo WhatsApp é provado nos testes do handler e no
  // teste real do atendimento; o painel de marcação não escreve título.)
  const marcada = await marcarPelaTela(page, FIXO.nome);
  const rotuloDaIa = await tituloNaGrade(page, marcada.id);
  expect(
    rotuloDaIa.startsWith(`${FIXO.nome} - ${CONTATO},`),
    `tipo em 'A IA escolhe' e marcação pela tela sem título: devia cair no padrão; o cartão diz: ${rotuloDaIa}`,
  ).toBe(true);
  const { data: linhaDaIa } = await banco().from("calendar_appointments").select("title").eq("id", marcada.id).single();
  guardarMedidas("h-banco-marcacao-no-tipo-da-ia", linhaDaIa);
  expect((linhaDaIa as { title: string }).title).toBe(`${FIXO.nome} - ${CONTATO}`);
  await foto(page, "h-marcacao-pela-tela-no-tipo-da-ia");
  const apagou = await page.request.delete("/api/v1/agenda/agendamentos", {
    data: { id: marcada.id, reason: "limpeza da spec do modelo do evento" },
  });
  expect(apagou.ok(), `não consegui cancelar o compromisso ${marcada.id} (${apagou.status()})`).toBe(true);
});

// ═════════════════════════════════════════════════════════════════════════════════════════════════
// g. Espanhol
// ═════════════════════════════════════════════════════════════════════════════════════════════════
test("g. com a interface em espanhol, o bloco novo fala espanhol", async ({ page }) => {
  await entrar(page);
  await irParaOsTipos(page);

  const botao = page.getByTestId("seletor-de-idioma");
  if ((await botao.innerText()).trim() !== "ES") {
    await page.evaluate(() => {
      (window as unknown as { __antesDaTroca?: boolean }).__antesDaTroca = true;
    });
    await botao.click();
    await page.getByTestId("idioma-es").click();
    await page.waitForFunction(() => !(window as unknown as { __antesDaTroca?: boolean }).__antesDaTroca, undefined, {
      timeout: 60_000,
    });
    await page.waitForLoadState("networkidle", { timeout: 60_000 });
  }
  await expect(botao).toHaveText("ES");

  const bloco = await abrirEdicao(page, COM.id);
  await expect(bloco.locator("legend")).toHaveText("Título y descripción del evento");
  await expect(rotuloDoCampo(page, `modelo-modo-titulo-${COM.id}`)).toContainText("Título del evento");
  // O título do COM está em "Meu texto" (caso e): o campo existe, e o rótulo dele fala espanhol.
  await expect(rotuloDoCampo(page, `modelo-titulo-${COM.id}`)).toContainText("Texto del título");
  await expect(bloco.getByText("Insertar:", { exact: true })).toBeVisible();
  await expect(rotuloDoCampo(page, `modelo-modo-${COM.id}`)).toContainText("Descripción del evento");
  await expect(bloco.getByText("Ejemplo, con un cliente ficticio:", { exact: true })).toBeVisible();
  const rotulosDoTitulo = await page.getByTestId(`modelo-modo-titulo-${COM.id}`).locator("option").allInnerTexts();
  expect(rotulosDoTitulo).toEqual(["Predeterminado del sistema", "Mi texto (fijo o con variables)", "La IA elige"]);
  await expect(bloco.getByText("Sin variables, el título es el mismo en todos los compromisos.")).toBeVisible();
  // Modo do título "A IA escolhe": a prévia explica em espanhol, e o modo padrão também.
  await page.getByTestId(`modelo-modo-titulo-${COM.id}`).selectOption("ia");
  await expect(page.getByTestId(`modelo-previa-titulo-${COM.id}`)).toHaveText(
    "La IA escribe el título al agendar: el servicio y quién será atendido. Si no lo escribe, vale el predeterminado del sistema.",
  );
  await page.getByTestId(`modelo-modo-titulo-${COM.id}`).selectOption("padrao");
  await expect(bloco.getByText("El título de siempre: Servicio - Cliente.")).toBeVisible();
  await page.getByTestId(`modelo-modo-titulo-${COM.id}`).selectOption("modelo");
  await page.getByTestId(`modelo-titulo-${COM.id}`).fill("");
  await expect(bloco.getByText("Escribe el texto del título o elige otro modo.")).toBeVisible();
  const rotulosDoModo = await page.getByTestId(`modelo-modo-${COM.id}`).locator("option").allInnerTexts();
  expect(rotulosDoModo).toEqual(["Predeterminado del sistema", "Mi plantilla", "La IA resume el pedido"]);
  await expect(bloco.getByText("El teléfono solo aparece", { exact: false })).toBeVisible();
  await foto(page, "g-bloco-em-espanhol");

  // Modos: o aviso do modelo vazio e o apoio da IA também mudam de idioma.
  const modo = page.getByTestId(`modelo-modo-${COM.id}`);
  await modo.selectOption("modelo");
  await page.getByTestId(`modelo-descricao-${COM.id}`).fill("");
  await expect(bloco.getByText("Escribe el modelo de la descripción o elige otro modo.")).toBeVisible();
  await modo.selectOption("ia");
  await expect(bloco.getByText("Lo que escriba la IA va a Google Calendar.")).toBeVisible();

  // A variável que não cabe também avisa em espanhol.
  await page.getByTestId(`modelo-titulo-${COM.id}`).fill("z".repeat(195));
  await page.getByTestId(`modelo-variavel-primeiro_nome-${COM.id}`).click();
  await expect(page.getByTestId(`modelo-sem-espaco-${COM.id}`)).toHaveText(
    "Esa variable no cabe: el título del evento acepta hasta 200 caracteres.",
  );
  await foto(page, "g-no-cabe-em-espanhol");
  await page.getByTestId(`modelo-titulo-${COM.id}`).fill("");

  // Régua derivada do dicionário: nenhum texto do bloco pode ser uma CHAVE que o dicionário traduz.
  const vazamentos = await bloco.evaluate((el) => {
    const saida: string[] = [];
    const anda = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let no = anda.nextNode(); no; no = anda.nextNode()) {
      const texto = (no.textContent ?? "").replace(/\s+/g, " ").trim();
      if (texto) saida.push(texto);
    }
    el.querySelectorAll("[placeholder]").forEach((e) => saida.push(e.getAttribute("placeholder") ?? ""));
    return saida;
  });
  const chavesQueMudam = new Set(
    Object.entries(DICIONARIO)
      .filter(([chave, t]) => t.es && t.es !== chave)
      .map(([chave]) => chave),
  );
  const emPortugues = vazamentos.filter((t) => chavesQueMudam.has(t));
  expect(emPortugues, "textos do bloco que ficaram em português na interface em espanhol").toEqual([]);

  // Um modelo inválido: em que idioma a tela explica o erro? (medida para o relatório)
  await page.getByTestId(`modelo-titulo-${COM.id}`).fill("{{foo}}");
  const erro = bloco.getByRole("alert");
  await expect(erro.first()).toBeVisible();
  const textoDoErro = (await erro.first().innerText()).trim();
  guardarMedidas("g-erro-do-modelo-em-espanhol", { entrada: "{{foo}}", textoDoErro });
  await foto(page, "g-erro-do-modelo-em-espanhol");
  expect(textoDoErro, "a mensagem de erro do modelo continua em português na interface em espanhol").not.toMatch(
    /Variável desconhecida|chaves soltas|não pode ser usado|uma linha só/,
  );
});
