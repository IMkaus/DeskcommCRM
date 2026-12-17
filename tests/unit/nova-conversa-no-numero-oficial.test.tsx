import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * F2.5 — a nova conversa no número oficial.
 *
 * O painel pergunta para quem, por qual número e, no número com janela de 24
 * horas, decide entre texto livre e modelo aprovado. A janela vem do
 * `last_inbound_at` da conversa que o contato JÁ tem naquele número; contato
 * novo, ou sem conversa ali, é janela fechada. O modelo só sai depois que a
 * conversa existe e foi assumida, e a falha dele não impede a tela de abrir a
 * conversa — ela diz que o modelo não foi enviado.
 *
 * Mesmos mocks de `painel-iniciar-conversa-no-inbox.test.tsx`: o cliente de API,
 * o `fetch` do POST de abertura, o roteador. O envio do modelo passa por
 * `useSendMessage`, mockado aqui para o teste decidir o desfecho.
 */
const getMock = vi.hoisted(() => vi.fn());
const postMock = vi.hoisted(() => vi.fn());
const pushMock = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
const toastSuccess = vi.hoisted(() => vi.fn());
const mutate = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: getMock, post: postMock, put: vi.fn(), patch: vi.fn(), del: vi.fn(), delete: vi.fn() },
}));
const toastInfo = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError, success: toastSuccess, info: toastInfo } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: () => true,
  useAuth: () => ({ user: { id: "eu" } }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: pushMock, replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/hooks/inbox/useSendMessage", () => ({ useSendMessage: () => ({ mutate, isPending: false }) }));

import type { ChannelSession } from "@/hooks/channels/useChannelSessions";
import { BotaoIniciarConversa } from "@/components/inbox/PainelIniciarConversa";
import { ApiError } from "@/lib/api/types";

const fetchMock = vi.fn();

function canal(overrides: Partial<ChannelSession> & { id: string }): ChannelSession {
  return {
    provider: "meta_cloud",
    waha_session_name: null,
    display_name: null,
    phone_number: null,
    status: "WORKING",
    status_reason: null,
    last_health_check_at: null,
    last_status_change_at: null,
    daily_message_limit: 0,
    is_warmup_complete: true,
    metadata: {},
    created_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as ChannelSession;
}

const OFICIAL = canal({ id: "canal-oficial", display_name: "Oficial", phone_number: "+5511999990001" });

const MODELO = {
  name: "confirmar_consulta",
  language: "pt_BR",
  status: "APPROVED",
  category: "UTILITY",
  slots: [{ key: "1", expects: "text", onde: "corpo", valueKey: "1" }],
  components: [{ type: "BODY", text: "Oi {{1}}, sua consulta está confirmada." }],
  campos: { "1": "primeiro_nome" },
};

const MARIA = {
  id: "contato-maria",
  name: "Maria Souza",
  display_name: null,
  address_book_name: null,
  phone_number: "+5511988887777",
  email: null,
  is_anonymized: false,
  created_at: "2026-01-01T00:00:00.000Z",
};

/** As leituras do painel, roteadas por caminho. */
function ler(canais: ChannelSession[], opcoes: { ultimaEntrada?: string | null; contatos?: unknown[] } = {}) {
  getMock.mockImplementation(async (caminho: string) => {
    if (caminho.startsWith("/api/v1/channel-sessions")) return { data: canais };
    if (caminho.startsWith("/api/v1/contacts")) return { data: opcoes.contatos ?? [], meta: {} };
    if (caminho.startsWith("/api/v1/message-templates")) return { data: [] };
    if (caminho.startsWith("/api/v1/channels/templates")) return { data: { templates: [MODELO] } };
    if (caminho.startsWith("/api/v1/conversations?")) {
      return { data: opcoes.ultimaEntrada === undefined ? [] : [{ last_inbound_at: opcoes.ultimaEntrada }] };
    }
    return { data: [] };
  });
}

async function abrirCom(termo: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <BotaoIniciarConversa />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Iniciar conversa" }));
  fireEvent.change(await screen.findByLabelText("Para quem"), { target: { value: termo } });
}

describe("nova conversa no número oficial (F2.5)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: { conversation_id: "conv-9" } }) });
    vi.stubGlobal("fetch", fetchMock);
    postMock.mockReset();
    postMock.mockResolvedValue({ data: { ok: true } });
    getMock.mockReset();
    pushMock.mockReset();
    toastError.mockReset();
    toastSuccess.mockReset();
    toastInfo.mockReset();
    mutate.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("contato novo no número oficial: a caixa de texto vira o seletor de modelo", async () => {
    ler([OFICIAL]);
    await abrirCom("(11) 99999-0001");

    expect(await screen.findByRole("button", { name: /Confirmar consulta/ })).toBeInTheDocument();
    expect(screen.queryByLabelText("Primeira mensagem")).toBeNull();
    // Um número só: o passo "Por qual número" não aparece.
    expect(screen.queryByRole("radiogroup", { name: "Por qual número" })).toBeNull();
    // Sem modelo escolhido, não há o que criar.
    expect(screen.getByRole("button", { name: "Criar conversa" })).toBeDisabled();
  });

  it("contato com conversa recente NESTE número: janela aberta, texto livre", async () => {
    ler([OFICIAL], { contatos: [MARIA], ultimaEntrada: new Date(Date.now() - 60 * 60 * 1000).toISOString() });
    await abrirCom("+5511988887777");

    expect(await screen.findByLabelText("Primeira mensagem")).toBeInTheDocument();
    const leitura = getMock.mock.calls.map(([c]) => c as string).find((c) => c.startsWith("/api/v1/conversations?"));
    expect(leitura).toContain("contact_id=contato-maria");
    expect(leitura).toContain("channel_session_id=canal-oficial");
  });

  it("contato cuja última mensagem tem mais de 24 h: seletor, com o nome já preenchido", async () => {
    ler([OFICIAL], { contatos: [MARIA], ultimaEntrada: new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString() });
    await abrirCom("+5511988887777");

    fireEvent.click(await screen.findByRole("button", { name: /Confirmar consulta/ }));
    expect(screen.getByLabelText("Nome do cliente")).toHaveValue("Maria");
    expect(screen.getByRole("button", { name: "Criar conversa" })).toBeEnabled();
  });

  it("canal sem janela (WhatsApp Web): texto livre, sem consultar conversa", async () => {
    ler([canal({ id: "canal-web", provider: "waha", phone_number: "+5511999990002" })]);
    await abrirCom("(11) 99999-0001");

    expect(await screen.findByLabelText("Primeira mensagem")).toBeInTheDocument();
    expect(getMock.mock.calls.some(([c]) => String(c).startsWith("/api/v1/conversations?"))).toBe(false);
  });

  it("abre pelo número escolhido, assume e SÓ ENTÃO envia o modelo", async () => {
    ler([OFICIAL], { contatos: [MARIA] });
    await abrirCom("+5511988887777");
    fireEvent.click(await screen.findByRole("button", { name: /Confirmar consulta/ }));
    fireEvent.click(screen.getByRole("button", { name: "Criar conversa" }));

    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    const corpo = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body)) as Record<string, unknown>;
    expect(corpo).toEqual({ contact_id: "contato-maria", channel_session_id: "canal-oficial" });
    expect(postMock.mock.calls.map(([c]) => c)).toEqual(["/api/v1/conversations/conv-9/claim"]);
    expect(mutate.mock.calls[0]![0]).toMatchObject({
      conversation_id: "conv-9",
      type: "template",
      template_name: "confirmar_consulta",
      template_values: { "1": "Maria" },
    });

    const { onSuccess } = mutate.mock.calls[0]![1] as { onSuccess: (r: unknown) => void };
    await act(async () => onSuccess({ data: { status: "queued" } }));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/app/inbox?id=conv-9"));
    expect(toastSuccess).toHaveBeenCalledWith("Modelo enviado.");
  });

  it("o modelo falhou: a conversa abre mesmo assim e a tela diz que ele não foi enviado", async () => {
    ler([OFICIAL], { contatos: [MARIA] });
    await abrirCom("+5511988887777");
    fireEvent.click(await screen.findByRole("button", { name: /Confirmar consulta/ }));
    fireEvent.click(screen.getByRole("button", { name: "Criar conversa" }));

    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    const { onSuccess } = mutate.mock.calls[0]![1] as { onSuccess: (r: unknown) => void };
    await act(async () =>
      onSuccess({ data: { status: "failed", error_code: "meta_error", error_message: "meta_100: x" } }),
    );

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/app/inbox?id=conv-9"));
    expect(toastError).toHaveBeenCalledWith("A conversa abriu, mas o modelo não foi enviado.", expect.anything());
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("a conversa não ficou com quem iniciou: o modelo não sai e a tela diz isso", async () => {
    ler([OFICIAL], { contatos: [MARIA] });
    postMock.mockImplementation(async (caminho: string) => {
      if (String(caminho).endsWith("/claim")) throw new ApiError(500, "internal_error", undefined, "req-x");
      return { data: { ok: true } };
    });
    await abrirCom("+5511988887777");
    fireEvent.click(await screen.findByRole("button", { name: /Confirmar consulta/ }));
    fireEvent.click(screen.getByRole("button", { name: "Criar conversa" }));

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/app/inbox?id=conv-9"));
    expect(mutate).not.toHaveBeenCalled();
    expect(toastInfo).toHaveBeenCalledWith("A conversa abriu, mas o modelo não foi enviado: ela não ficou com você.");
  });

  it("com dois números, trocar o número refaz a pergunta da janela", async () => {
    const outro = canal({ id: "canal-oficial-2", display_name: "Filial", phone_number: "+5511999990003" });
    ler([OFICIAL, outro], { contatos: [MARIA], ultimaEntrada: new Date(Date.now() - 60 * 60 * 1000).toISOString() });
    await abrirCom("+5511988887777");

    const grupo = await screen.findByRole("radiogroup", { name: "Por qual número" });
    fireEvent.click(grupo.querySelector('input[value="canal-oficial-2"]')!);
    await waitFor(() =>
      expect(getMock.mock.calls.some(([c]) => String(c).includes("channel_session_id=canal-oficial-2"))).toBe(true),
    );
  });
});
