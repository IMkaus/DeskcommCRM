import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as Auth from "@/hooks/auth/AuthProvider";

/**
 * MODELOS DE MENSAGEM — a lista e o passo a passo (F1.6).
 *
 * Quem prova: a lista fala em nomes legíveis e campos com nome, diz o que fazer
 * com o recusado e esconde o que só quem administra faz; o passo a passo monta
 * `{{1}}` por baixo do `[Nome do cliente]` que a pessoa vê, manda o mapa de
 * campos junto e só avança quando o passo está em ordem.
 */
const h = vi.hoisted(() => ({
  post: vi.fn(),
  templates: [] as unknown[],
  waba: "WABA-1" as string | null,
}));

vi.mock("@/hooks/auth/AuthProvider", async (original) => ({
  ...(await original<typeof Auth>()),
  useActiveOrg: () => ({ orgId: "org-1" }),
  useLocaleDaOrgAtiva: () => null,
}));
vi.mock("@/lib/api/client", () => ({ apiClient: { post: h.post } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/hooks/channels/useTemplates", () => ({
  useTemplates: () => ({ isError: false, data: { data: { waba: h.waba, templates: h.templates } } }),
  useSyncTemplates: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { EditorDeModelo } from "@/components/modelos/EditorDeModelo";
import { ListaDeModelos } from "@/components/modelos/ListaDeModelos";

const modelo = (m: Record<string, unknown>) => ({
  language: "pt_BR",
  category: "UTILITY",
  rejectedReason: null,
  qualityScore: "GREEN",
  parameterFormat: "POSITIONAL",
  contractHash: "h",
  syncedAt: "2026-12-01T00:00:00.000Z",
  slots: [],
  previews: [],
  savedValues: {},
  nome: null,
  campos: null,
  categoriaAnterior: null,
  categoriaMudouEm: null,
  midia: null,
  daConexao: true,
  ...m,
});

function montar(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  h.waba = "WABA-1";
  h.templates = [
    modelo({
      name: "confirmar_horario",
      status: "APPROVED",
      campos: { "1": "primeiro_nome" },
      components: [{ type: "BODY", text: "Oi {{1}}, tudo certo para amanhã?", example: { body_text: [["Maria"]] } }],
    }),
    modelo({
      name: "promo_natal",
      status: "REJECTED",
      category: "MARKETING",
      rejectedReason: "SCAM",
      components: [{ type: "BODY", text: "Ganhe já." }],
    }),
    // Da conexão do parceiro: não é desta tela.
    modelo({ name: "do_parceiro", status: "APPROVED", daConexao: false, components: [{ type: "BODY", text: "x" }] }),
  ];
});

describe("lista de modelos", () => {
  it("mostra nome legível, campo com nome e o motivo da recusa", () => {
    montar(<ListaDeModelos podeAlterar />);
    const cartoes = screen.getAllByTestId("modelo-cartao");
    expect(cartoes).toHaveLength(2);

    const aprovado = cartoes.find((c) => c.dataset.modelo === "confirmar_horario")!;
    expect(within(aprovado).getByRole("heading").textContent).toBe("Confirmar horário");
    expect(within(aprovado).getByText("Aprovado")).toBeTruthy();
    // `{{1}}` não aparece: aparece o nome do campo.
    expect(aprovado.textContent).not.toContain("{{1}}");
    expect(within(aprovado).getByText("Nome do cliente")).toBeTruthy();
    expect(within(aprovado).getByRole("link", { name: /Editar/ }).getAttribute("href")).toBe(
      "/app/modelos/editar?name=confirmar_horario&language=pt_BR",
    );

    const recusado = cartoes.find((c) => c.dataset.modelo === "promo_natal")!;
    expect(within(recusado).getByText("Recusado")).toBeTruthy();
    expect(within(recusado).getByText("O texto foi classificado como golpe pela Meta.")).toBeTruthy();
  });

  it("⭐ mostra o nome como foi digitado, com acento", () => {
    h.templates = [modelo({ name: "confirmacao_de_consulta", nome: "Confirmação de consulta", status: "APPROVED" })];
    montar(<ListaDeModelos podeAlterar />);
    expect(screen.getByRole("heading", { name: "Confirmação de consulta" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Buscar"), { target: { value: "confirmacao" } });
    expect(screen.getAllByTestId("modelo-cartao")).toHaveLength(1);
  });

  it("quem não administra vê os modelos, mas não cria, edita nem apaga", () => {
    montar(<ListaDeModelos podeAlterar={false} />);
    expect(screen.getByText("Só quem administra a conta cria e altera modelos.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Novo modelo/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Editar/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Apagar/ })).toBeNull();
  });

  it("a recusa mostra também o texto que a Meta escreveu", () => {
    h.templates = [
      modelo({
        name: "sem_codigo",
        status: "REJECTED",
        rejectedReason: "NONE: Placeholder at the end. Add text after it",
        components: [{ type: "BODY", text: "Oi {{1}}" }],
      }),
    ];
    montar(<ListaDeModelos podeAlterar />);
    expect(screen.getByText("A Meta explicou o motivo em inglês:")).toBeTruthy();
    expect(screen.getByText(/Placeholder at the end\. Add text after it/)).toBeTruthy();
  });

  it("busca sem acento acha o nome com acento", () => {
    montar(<ListaDeModelos podeAlterar />);
    fireEvent.change(screen.getByLabelText("Buscar"), { target: { value: "amanha" } });
    expect(screen.getAllByTestId("modelo-cartao").map((c) => c.dataset.modelo)).toEqual(["confirmar_horario"]);
  });

  it("sem número oficial, manda conectar em vez de mostrar lista vazia", () => {
    h.waba = null;
    montar(<ListaDeModelos podeAlterar />);
    expect(screen.getByText("O WhatsApp oficial ainda não está conectado")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ir para Conexões" }).getAttribute("href")).toBe(
      "/app/connections?aba=oficial",
    );
  });
});

describe("passo a passo", () => {
  it("⭐ cria a partir do pronto: o texto vai com {{1}} e o mapa de campos junto", async () => {
    h.post.mockResolvedValue({ data: {} });
    montar(<EditorDeModelo />);

    fireEvent.click(screen.getByRole("button", { name: /Confirmar horário/ }));
    const texto = screen.getByTestId("modelo-texto") as HTMLTextAreaElement;
    // A pessoa vê o nome do campo, nunca o número.
    expect(texto.value).toContain("[Nome do cliente]");
    expect(texto.value).not.toContain("{{");

    fireEvent.click(screen.getByTestId("modelo-seguir")); // → arquivo
    fireEvent.click(screen.getByTestId("modelo-seguir")); // → botões
    fireEvent.click(screen.getByTestId("modelo-seguir")); // → revisar
    fireEvent.change(screen.getByTestId("modelo-nome"), { target: { value: "Confirmar consúlta" } });
    expect(screen.getByText("confirmar_consulta")).toBeTruthy();
    fireEvent.click(screen.getByTestId("modelo-enviar"));

    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1));
    const [url, corpo] = h.post.mock.calls[0]!;
    expect(url).toBe("/api/v1/channels/templates");
    expect(corpo).toMatchObject({ acao: "criar", name: "confirmar_consulta", nome: "Confirmar consúlta", language: "pt_BR" });
    const body = (corpo.components as { type: string; text: string }[]).find((c) => c.type === "BODY")!;
    expect(body.text).toContain("{{1}}");
    expect(body.text).not.toContain("[");
    expect(corpo.campos).toMatchObject({ "1": "primeiro_nome" });
    expect(await screen.findByText("Enviado para análise")).toBeTruthy();
  });

  it("não segue com a mensagem vazia e diz por quê", () => {
    montar(<EditorDeModelo />);
    fireEvent.click(screen.getByRole("button", { name: /Começar do zero/ }));
    fireEvent.click(screen.getByTestId("modelo-seguir"));
    expect(screen.getByRole("alert").textContent).toContain("Escreva a mensagem para continuar.");
    expect(screen.getByTestId("modelo-texto").getAttribute("aria-invalid")).toBe("true");
  });

  it("nome já usado trava o envio antes de chamar a Meta", () => {
    montar(<EditorDeModelo />);
    fireEvent.click(screen.getByRole("button", { name: /Começar do zero/ }));
    fireEvent.change(screen.getByTestId("modelo-texto"), { target: { value: "Olá, tudo bem com você?" } });
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByTestId("modelo-seguir"));
    fireEvent.change(screen.getByTestId("modelo-nome"), { target: { value: "confirmar horario" } });
    fireEvent.click(screen.getByTestId("modelo-enviar"));
    expect(screen.getByRole("alert").textContent).toContain("Já existe um modelo com este nome.");
    expect(h.post).not.toHaveBeenCalled();
  });

  it("guarda o rascunho e oferece continuar de onde parou", () => {
    const { unmount } = montar(<EditorDeModelo />);
    fireEvent.click(screen.getByRole("button", { name: /Começar do zero/ }));
    fireEvent.change(screen.getByTestId("modelo-texto"), { target: { value: "Texto que ia se perder" } });
    unmount();

    montar(<EditorDeModelo />);
    expect(screen.getByText("Continuamos de onde você parou.")).toBeTruthy();
    expect((screen.getByTestId("modelo-texto") as HTMLTextAreaElement).value).toBe("Texto que ia se perder");
  });

  it("editar um aprovado pede confirmação e manda `acao: editar`", async () => {
    h.post.mockResolvedValue({ data: {} });
    montar(<EditorDeModelo alvo={{ name: "confirmar_horario", language: "pt_BR" }} />);
    // Começa na mensagem, com o campo pelo nome.
    expect((screen.getByTestId("modelo-texto") as HTMLTextAreaElement).value).toBe(
      "Oi [Nome do cliente], tudo certo para amanhã?",
    );
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByTestId("modelo-seguir"));
    fireEvent.click(screen.getByTestId("modelo-enviar"));
    expect(h.post).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Salvar e enviar" }));

    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1));
    expect(h.post.mock.calls[0]![1]).toMatchObject({
      acao: "editar",
      name: "confirmar_horario",
      language: "pt_BR",
      campos: { "1": "primeiro_nome" },
    });
  });

  it("'Editar tudo numa página' leva o que foi digitado no passo a passo", () => {
    montar(<EditorDeModelo alvo={{ name: "confirmar_horario", language: "pt_BR" }} />);
    fireEvent.change(screen.getByTestId("modelo-texto"), {
      target: { value: "Oi [Nome do cliente], mudou o horário." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Editar tudo numa página" }));
    const corpo = screen.getByPlaceholderText("Texto da mensagem. Use {{1}}, {{2}} para os valores que mudam.");
    expect((corpo as HTMLTextAreaElement).value).toBe("Oi {{1}}, mudou o horário.");
  });

  it("sem mudança no passo a passo, a página única abre com o texto salvo", () => {
    montar(<EditorDeModelo alvo={{ name: "confirmar_horario", language: "pt_BR" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Editar tudo numa página" }));
    const corpo = screen.getByPlaceholderText("Texto da mensagem. Use {{1}}, {{2}} para os valores que mudam.");
    expect((corpo as HTMLTextAreaElement).value).toBe("Oi {{1}}, tudo certo para amanhã?");
  });

  it("recusado com motivo que o CRM não sabe editar manda para o Gerenciador", () => {
    h.templates = [
      modelo({
        name: "com_url",
        status: "APPROVED",
        components: [
          { type: "BODY", text: "Veja" },
          { type: "BUTTONS", buttons: [{ type: "URL", text: "Abrir", url: "https://exemplo.com/{{1}}" }] },
        ],
      }),
    ];
    montar(<EditorDeModelo alvo={{ name: "com_url", language: "pt_BR" }} />);
    expect(screen.getByText("Edite este modelo no Gerenciador do WhatsApp")).toBeTruthy();
  });
});
