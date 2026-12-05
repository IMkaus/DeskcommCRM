/**
 * «Conectar com o Facebook» (fork Scalium): o botão nunca pode ficar preso em
 * «Aguardando a janela do Facebook…», e o envio ao servidor acontece uma vez,
 * só com o código E a sessão da janela.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mutateAsync = vi.fn();
vi.mock("@/hooks/channels/useOfficialChannel", () => ({
  useConnectOfficialEmbeddedSignup: () => ({ mutateAsync, isPending: false }),
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

type RespostaDoLogin = { authResponse?: { code?: string } | null };
let responderLogin: (r: RespostaDoLogin) => void;
const init = vi.fn();
const login = vi.fn((callback: (r: RespostaDoLogin) => void, _opcoes: Record<string, unknown>) => {
  responderLogin = callback;
});

const script = () => document.getElementById("facebook-jssdk") as HTMLScriptElement | null;

/** Módulo novo a cada caso: o carregamento do SDK é memorizado no módulo. */
async function montar() {
  vi.resetModules();
  const { ConectarPeloFacebook } = await import("@/components/connections/ConectarPeloFacebook");
  return render(<ConectarPeloFacebook appId="123456" configId="654321" graphVersion="v22.0" conectado={false} />);
}

const botao = () => screen.getByTestId("btn-conectar-facebook") as HTMLButtonElement;

async function clicar() {
  await act(async () => {
    fireEvent.click(botao());
  });
}

async function sdkCarregou() {
  await act(async () => {
    window.FB = { init, login } as unknown as typeof window.FB;
    window.fbAsyncInit?.();
  });
}

async function janelaMandou(event: string, data: Record<string, unknown> = {}) {
  await act(async () => {
    window.dispatchEvent(
      new MessageEvent("message", { origin: "https://www.facebook.com", data: { type: "WA_EMBEDDED_SIGNUP", event, data } }),
    );
  });
}

async function loginRespondeu(code: string | null) {
  await act(async () => {
    responderLogin({ authResponse: code ? { code } : null });
  });
}

const SESSAO = { phone_number_id: "777777", waba_id: "222222" };

beforeEach(() => {
  vi.clearAllMocks();
  mutateAsync.mockResolvedValue({ data: { displayName: "Loja", phoneNumber: "+5511" } });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete window.FB;
  delete window.fbAsyncInit;
  script()?.remove();
});

describe("ConectarPeloFacebook — o botão nunca fica preso", () => {
  it("SDK bloqueado: avisa, solta o botão, e o clique seguinte carrega de novo", async () => {
    await montar();
    for (let tentativa = 1; tentativa <= 2; tentativa++) {
      await clicar();
      expect(botao().disabled).toBe(true);
      await act(async () => {
        script()!.dispatchEvent(new Event("error"));
      });
      expect(botao().disabled).toBe(false);
      expect(toast.error).toHaveBeenCalledTimes(tentativa);
      expect(script()).toBeNull();
    }
    await clicar();
    await sdkCarregou();
    expect(login).toHaveBeenCalledTimes(1);
  });

  it("script que baixa sem entregar o FB: em 15 s desiste, solta o botão e o clique seguinte carrega", async () => {
    vi.useFakeTimers();
    await montar();
    await clicar();
    await act(async () => {
      script()!.dispatchEvent(new Event("load"));
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(botao().disabled).toBe(false);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(script()).toBeNull();

    await clicar();
    await sdkCarregou();
    expect(login).toHaveBeenCalledTimes(1);
  });

  it("janela que não responde: dá para desistir, e resposta atrasada não envia nada", async () => {
    await montar();
    expect(screen.queryByTestId("btn-desistir-facebook")).toBeNull();
    await clicar();
    await sdkCarregou();
    await act(async () => {
      fireEvent.click(screen.getByTestId("btn-desistir-facebook"));
    });
    expect(botao().disabled).toBe(false);
    expect(screen.queryByTestId("btn-desistir-facebook")).toBeNull();

    await loginRespondeu("codigo-atrasado");
    await janelaMandou("FINISH", SESSAO);
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("com um número já conectado, o botão diz que é uma troca", async () => {
    vi.resetModules();
    const { ConectarPeloFacebook } = await import("@/components/connections/ConectarPeloFacebook");
    render(<ConectarPeloFacebook appId="123456" configId="654321" graphVersion="v22.0" conectado />);
    expect(botao().textContent).toBe("Trocar pelo Facebook");
  });

  it.each([
    ["o código primeiro", ["codigo", "mensagem"]],
    ["a mensagem primeiro", ["mensagem", "codigo"]],
  ])("com as duas respostas (%s) envia uma vez", async (_, ordem) => {
    await montar();
    await clicar();
    await sdkCarregou();
    for (const passo of ordem) {
      if (passo === "codigo") await loginRespondeu("codigo-da-janela");
      else await janelaMandou("FINISH", SESSAO);
    }
    await janelaMandou("FINISH", SESSAO);

    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ code: "codigo-da-janela", ...SESSAO }));
    expect(toast.success).toHaveBeenCalled();
    expect(botao().disabled).toBe(false);
  });
});
