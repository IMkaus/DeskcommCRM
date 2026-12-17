/**
 * F2.6 — os estados do seletor e o envio pelo diálogo.
 *
 * A regra pura (campos, busca, valores iniciais) é vigiada em
 * `tests/unit/seletor-de-modelo.test.ts`; aqui se prova o que a TELA faz com
 * ela: os cinco estados da spec, o campo pré-preenchido pelo mapa do passo a
 * passo, a miniatura no lugar do link, e o diálogo que só fecha quando a
 * mensagem não voltou `failed`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

const estado: {
  consulta: { isPending?: boolean; isError?: boolean; data?: unknown; refetch: ReturnType<typeof vi.fn> };
  admin: boolean;
} = { consulta: { refetch: vi.fn() }, admin: false };
const mutate = vi.fn();

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useQuery: () => estado.consulta,
}));
vi.mock("@/hooks/inbox/useSendMessage", () => ({ useSendMessage: () => ({ mutate, isPending: false }) }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ usePermission: () => estado.admin }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
const patch = vi.fn(async () => ({}));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), patch: (...a: unknown[]) => patch(...(a as [])) } }));
// Rótulo neutro: a cerca `lint:channels` proíbe nomear o canal fora de lib/channels.
vi.mock("@/lib/channels/templates-fonte", () => ({
  fonteDeTemplates: () => "oficial",
  rotaDeTemplates: () => "/api/v1/channels/templates",
}));

import { EnviarModeloDialog, SeletorDeModelo, type EscolhaDoModelo } from "./SeletorDeModelo";

const CONFIRMAR = {
  name: "confirmar_consulta",
  language: "pt_BR",
  status: "APPROVED",
  category: "UTILITY",
  slots: [{ key: "1", expects: "text", onde: "corpo", valueKey: "1" }],
  components: [{ type: "BODY", text: "Oi {{1}}, sua consulta está confirmada." }],
  campos: { "1": "primeiro_nome" },
};
const PROMO = {
  name: "promo_natal",
  language: "pt_BR",
  status: "APPROVED",
  category: "MARKETING",
  slots: [
    { key: "1", expects: "image", onde: "cabeçalho", valueKey: "header:1" },
    { key: "1", expects: "text", onde: "corpo", valueKey: "1" },
  ],
  components: [
    { type: "HEADER", format: "IMAGE" },
    { type: "BODY", text: "Cupom {{1}} só hoje.", example: { body_text: [["NATAL10"]] } },
  ],
  midia: { url: "https://arquivos.exemplo/natal.jpg", mime: "image/jpeg" },
};

function lista(templates: unknown[]) {
  estado.consulta = { data: { data: { templates } }, refetch: vi.fn() };
}

function seletor(nomeDoContato: string | null = "Maria Souza") {
  const aoMudar = vi.fn<(e: EscolhaDoModelo | null) => void>();
  render(<SeletorDeModelo provider="canal" nomeDoContato={nomeDoContato} aoMudar={aoMudar} />);
  return aoMudar;
}

describe("SeletorDeModelo — estados", () => {
  beforeEach(() => {
    estado.admin = false;
    mutate.mockClear();
  });

  it("carregando", () => {
    estado.consulta = { isPending: true, refetch: vi.fn() };
    seletor();
    expect(screen.getByRole("status")).toHaveTextContent("Carregando modelos…");
  });

  it("falha tem 'Tentar de novo', que busca de novo", async () => {
    estado.consulta = { isError: true, refetch: vi.fn() };
    seletor();
    await userEvent.setup().click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(estado.consulta.refetch).toHaveBeenCalledTimes(1);
  });

  it("nenhum aprovado, mas dois em análise: diz quantos e onde chega o aviso", () => {
    lista([
      { ...CONFIRMAR, status: "PENDING" },
      { ...PROMO, status: "IN_APPEAL" },
      { ...PROMO, name: "velho", status: "REJECTED" },
    ]);
    seletor();
    expect(screen.getByText(/2 modelos estão em análise pela Meta/)).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("nenhum modelo: quem administra vai criar um", () => {
    estado.admin = true;
    lista([]);
    seletor();
    expect(screen.getByRole("link", { name: "Criar modelo" })).toHaveAttribute("href", "/app/modelos");
  });

  it("nenhum modelo: o atendente é orientado a pedir", () => {
    lista([]);
    seletor();
    expect(screen.getByText("Peça a quem administra a conta para criar um modelo.")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("no número oficial, só os modelos DESTA conta: os de outra conexão a Meta recusaria", () => {
    lista([
      { ...CONFIRMAR, daConexao: true },
      { ...PROMO, daConexao: false },
    ]);
    seletor();
    expect(screen.getByRole("button", { name: /Confirmar consulta/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Promo natal/ })).toBeNull();
  });

  it("cada item: nome legível, categoria em linguagem simples e começo do texto", () => {
    lista([CONFIRMAR, PROMO]);
    seletor();
    const item = screen.getByRole("button", { name: /Confirmar consulta/ });
    expect(item).toHaveTextContent("Utilidade");
    expect(item).toHaveTextContent("Oi {{1}}, sua consulta está confirmada.");
    expect(screen.getByRole("button", { name: /Promo natal/ })).toHaveTextContent("Marketing");
  });

  it("busca filtra, sem acento, e diz quando não acha", async () => {
    lista([CONFIRMAR, PROMO]);
    seletor();
    const user = userEvent.setup();
    await user.type(screen.getByRole("searchbox"), "CONSULTA esta");
    expect(screen.getByRole("button", { name: /Confirmar consulta/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Promo natal/ })).toBeNull();

    await user.clear(screen.getByRole("searchbox"));
    await user.type(screen.getByRole("searchbox"), "boleto");
    expect(screen.getByRole("status")).toHaveTextContent("Nenhum modelo encontrado para “boleto”.");
  });
});

describe("SeletorDeModelo — campos e prévia", () => {
  beforeEach(() => lista([CONFIRMAR, PROMO]));

  it("o mapa do passo a passo preenche 'Nome do cliente' com o primeiro nome, e a escolha sai completa", async () => {
    const aoMudar = seletor("Maria Souza");
    await userEvent.setup().click(screen.getByRole("button", { name: /Confirmar consulta/ }));
    expect(screen.getByLabelText("Nome do cliente")).toHaveValue("Maria");
    expect(screen.getByTestId("previa-corpo")).toHaveTextContent("Oi Maria, sua consulta está confirmada.");
    expect(aoMudar).toHaveBeenLastCalledWith(
      expect.objectContaining({ valores: { "1": "Maria" }, completa: true }),
    );
  });

  it("contato sem nome: o campo vem vazio, obrigatório, e a escolha não está completa", async () => {
    const aoMudar = seletor(null);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Confirmar consulta/ }));
    const campo = screen.getByLabelText("Nome do cliente");
    expect(campo).toHaveValue("");
    expect(campo).toBeRequired();
    expect(campo).toHaveAttribute("aria-invalid", "true");
    expect(aoMudar).toHaveBeenLastCalledWith(expect.objectContaining({ completa: false }));

    await user.type(campo, "Ana");
    expect(aoMudar).toHaveBeenLastCalledWith(expect.objectContaining({ valores: { "1": "Ana" }, completa: true }));
  });

  it("com o arquivo guardado no CRM: miniatura na prévia e nenhum campo de link", async () => {
    seletor();
    await userEvent.setup().click(screen.getByRole("button", { name: /Promo natal/ }));
    expect(screen.queryByLabelText(/Link da imagem/)).toBeNull();
    expect(screen.getByRole("img")).toHaveAttribute("src", "https://arquivos.exemplo/natal.jpg");
    // Modelo sem mapa: "Campo 1", com o exemplo aprovado como dica.
    expect(screen.getByLabelText("Campo 1")).toHaveAttribute("placeholder", "NATAL10");
    expect(screen.getByText("NATAL10", { exact: false })).toBeInTheDocument();
  });

  it("'Salvar este link no modelo' só para quem administra — gravar o link exige admin", async () => {
    const semArquivo = { ...PROMO, midia: undefined, savedValues: {} };
    lista([semArquivo]);
    seletor();
    await userEvent.setup().click(screen.getByRole("button", { name: /Promo natal/ }));
    expect(screen.getByLabelText(/Link da imagem/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Salvar este link no modelo")).toBeNull();
  });

  it("quem administra vê 'Salvar este link no modelo'", async () => {
    estado.admin = true;
    lista([{ ...PROMO, midia: undefined, savedValues: {} }]);
    seletor();
    await userEvent.setup().click(screen.getByRole("button", { name: /Promo natal/ }));
    expect(screen.getByLabelText("Salvar este link no modelo")).toBeInTheDocument();
  });

  it("'Trocar modelo' volta à lista e zera a escolha", async () => {
    const aoMudar = seletor();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Promo natal/ }));
    await user.click(screen.getByRole("button", { name: "Trocar modelo" }));
    expect(aoMudar).toHaveBeenLastCalledWith(null);
    expect(screen.getByRole("searchbox")).toBeInTheDocument();
  });
});

describe("EnviarModeloDialog", () => {
  beforeEach(() => {
    lista([CONFIRMAR]);
    mutate.mockClear();
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.success).mockClear();
  });

  function abrir(janelaAberta = false) {
    const aoMudarAberto = vi.fn();
    render(
      <EnviarModeloDialog
        aberto
        aoMudarAberto={aoMudarAberto}
        conversationId="c1"
        provider="canal"
        nomeDoContato="Maria Souza"
        janelaAberta={janelaAberta}
      />,
    );
    return aoMudarAberto;
  }

  it("enviado de verdade: fecha e diz que saiu", async () => {
    const aoMudarAberto = abrir(true);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Confirmar consulta/ }));
    await user.click(screen.getByRole("button", { name: "Enviar modelo" }));

    expect(mutate.mock.calls[0]![0]).toMatchObject({
      conversation_id: "c1",
      type: "template",
      template_name: "confirmar_consulta",
      template_values: { "1": "Maria" },
    });
    const { onSuccess } = mutate.mock.calls[0]![1] as { onSuccess: (r: unknown) => void };
    await act(async () => onSuccess({ data: { status: "queued" } }));
    expect(toast.success).toHaveBeenCalledWith("Modelo enviado.");
    expect(aoMudarAberto).toHaveBeenCalledWith(false);
  });

  it("200 com 'failed' não fecha nem celebra", async () => {
    const aoMudarAberto = abrir();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Confirmar consulta/ }));
    await user.click(screen.getByRole("button", { name: "Enviar modelo" }));
    const { onSuccess } = mutate.mock.calls[0]![1] as { onSuccess: (r: unknown) => void };
    await act(async () =>
      onSuccess({ data: { status: "failed", error_code: "meta_error", error_message: "meta_100: x" } }),
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("Não consegui enviar o modelo.", expect.anything());
    expect(aoMudarAberto).not.toHaveBeenCalledWith(false);
  });

  it("200 com 'queued' PARADO (sem conexão) não celebra: diz que não saiu", async () => {
    const aoMudarAberto = abrir();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Confirmar consulta/ }));
    await user.click(screen.getByRole("button", { name: "Enviar modelo" }));
    const { onSuccess } = mutate.mock.calls[0]![1] as { onSuccess: (r: unknown) => void };
    await act(async () =>
      onSuccess({ data: { status: "queued", metadata: { queued_reason: "channel_session_not_working" } } }),
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("Não consegui enviar o modelo.", {
      description: "O número desta conversa está sem conexão. O modelo ficou parado na conversa e não foi enviado.",
    });
    expect(aoMudarAberto).not.toHaveBeenCalledWith(false);
  });

  it("200 com 'queued' por falta de configuração: diz que não saiu", async () => {
    abrir();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Confirmar consulta/ }));
    await user.click(screen.getByRole("button", { name: "Enviar modelo" }));
    const { onSuccess } = mutate.mock.calls[0]![1] as { onSuccess: (r: unknown) => void };
    await act(async () =>
      onSuccess({ data: { status: "queued", metadata: { queued_reason: "meta_not_configured" } } }),
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("Não consegui enviar o modelo.", {
      description: "O número desta conversa não está pronto para enviar. O modelo ficou parado na conversa e não foi enviado.",
    });
  });

  it("200 com 'queued' por pausa do canal: avisa que sai sozinho, sem celebrar nem acusar falha", async () => {
    const aoMudarAberto = abrir();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Confirmar consulta/ }));
    await user.click(screen.getByRole("button", { name: "Enviar modelo" }));
    const { onSuccess } = mutate.mock.calls[0]![1] as { onSuccess: (r: unknown) => void };
    await act(async () =>
      onSuccess({ data: { status: "queued", metadata: { queued_reason: "zernio_throttled" } } }),
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith("O canal pediu uma pausa — o modelo sai sozinho em seguida.");
    expect(aoMudarAberto).toHaveBeenCalledWith(false);
  });

  it("pausa do canal não perde o link marcado para salvar no modelo", async () => {
    estado.admin = true;
    lista([{ ...PROMO, midia: undefined, savedValues: {} }]);
    patch.mockClear();
    abrir();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Promo natal/ }));
    await user.type(screen.getByLabelText(/Link da imagem/), "https://arquivos.exemplo/natal.jpg");
    for (const campo of screen.getAllByRole("textbox")) {
      if (!(campo as HTMLInputElement).value) await user.type(campo, "NATAL10");
    }
    await user.click(screen.getByLabelText("Salvar este link no modelo"));
    await user.click(screen.getByRole("button", { name: "Enviar modelo" }));
    const { onSuccess } = mutate.mock.calls.at(-1)![1] as { onSuccess: (r: unknown) => void };
    await act(async () =>
      onSuccess({ data: { status: "queued", metadata: { queued_reason: "zernio_throttled" } } }),
    );
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it("botão desabilitado enquanto falta campo", async () => {
    render(
      <EnviarModeloDialog aberto aoMudarAberto={vi.fn()} conversationId="c1" provider="canal" nomeDoContato={null} />,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: /Confirmar consulta/ }));
    expect(screen.getByRole("button", { name: "Enviar modelo" })).toBeDisabled();
    expect(screen.getByText("Preencha todos os campos para enviar.")).toBeInTheDocument();
  });
});
