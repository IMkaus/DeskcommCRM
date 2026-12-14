import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ModeloDoEvento } from "@/components/agenda/ModeloDoEvento";
import { LIMITE_DO_MODELO_DA_DESCRICAO, LIMITE_DO_MODELO_DO_TITULO } from "@/lib/agenda/modelo-do-evento";
import { traduzir } from "@/lib/i18n/dicionario";

// O idioma da tela é um interruptor do teste: em português `t` devolve a frase como veio; em espanhol, o
// mesmo dicionário literal que o produto usa. `vi.hoisted` porque o `vi.mock` sobe para o topo do arquivo.
const idioma = vi.hoisted(() => ({ atual: "pt" as "pt" | "es" }));
vi.mock("@/hooks/i18n/useT", async () => {
  const { traduzir: traduzirDoProduto } = await import("@/lib/i18n/dicionario");
  return { useT: () => (s: string) => (idioma.atual === "es" ? traduzirDoProduto(s, "es") : s) };
});

/**
 * O DONO VÊ O QUE O CLIENTE VAI VER, ANTES DE SALVAR.
 *
 * A prévia usa as MESMAS funções que o handler usa na hora de marcar (`renderizaModelo`, o título
 * padrão do sistema): um cliente fictício, marcado como exemplo. Sem a prévia o dono só descobre o
 * resultado no Google, depois de um cliente real ter marcado.
 *
 * O título tem três modos (padrão do sistema, texto do dono, a IA escolhe): o campo de texto só existe
 * no modo `modelo`, então os casos que digitam no título montam a tela já nesse modo.
 */
const ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const monta = (over: Partial<Parameters<typeof ModeloDoEvento>[0]> = {}) =>
  render(
    <form data-testid="f">
      <ModeloDoEvento
        tipoId={ID}
        nomeDoTipo="Corte"
        tituloModo="padrao"
        tituloModelo={null}
        descricaoModo="padrao"
        descricaoModelo={null}
        {...over}
      />
    </form>,
  );
const montaComTitulo = (over: Partial<Parameters<typeof ModeloDoEvento>[0]> = {}) =>
  monta({ tituloModo: "modelo", ...over });

/**
 * No `userEvent.type`, `{` e `[` abrem um comando (`{enter}`, `[ShiftLeft]`). Para digitar a chave de
 * verdade, dobra-se. Sem isto, `{{tipo}}` chega ao campo como `{tipo}}` e o caso testa outra coisa.
 */
const digita = (campo: HTMLElement, texto: string) => userEvent.type(campo, texto.replace(/[{[]/g, "$&$&"));

const TELEFONE_DO_EXEMPLO = "+5511900001234";
const FRASE_DO_TELEFONE = "O telefone só aparece se você colocar {{telefone}} no modelo. O título vai para o Google Agenda.";
const AVISO_DO_TITULO_VAZIO = "Escreva o texto do título ou escolha outro modo.";
const PREVIA_DO_TITULO_DA_IA =
  "A IA escreve o título ao marcar: o serviço e quem vai ser atendido. Se ela não escrever, vale o padrão do sistema.";

afterEach(() => {
  cleanup();
  idioma.atual = "pt";
});

describe("ModeloDoEvento — título", () => {
  it("sem modelo, a prévia mostra o título padrão com um cliente de exemplo", () => {
    monta();
    expect(screen.getByTestId(`modelo-previa-titulo-${ID}`)).toHaveTextContent("Corte - Lucas Almeida");
    expect(screen.getByText(/exemplo/i)).toBeInTheDocument();
  });

  it("digitar o modelo atualiza a prévia", async () => {
    montaComTitulo();
    await digita(screen.getByTestId(`modelo-titulo-${ID}`), "{{tipo}} · {{primeiro_nome}}");
    expect(screen.getByTestId(`modelo-previa-titulo-${ID}`)).toHaveTextContent("Corte · Lucas");
  });

  it("o modelo que já estava salvo abre preenchido, e a prévia o usa", () => {
    montaComTitulo({ tituloModelo: "{{tipo}} ({{nome}})" });
    expect(screen.getByTestId(`modelo-titulo-${ID}`)).toHaveValue("{{tipo}} ({{nome}})");
    expect(screen.getByTestId(`modelo-previa-titulo-${ID}`)).toHaveTextContent("Corte (Lucas Almeida)");
  });

  it("texto sem variável é fixo: o título é o mesmo para qualquer cliente", async () => {
    montaComTitulo();
    await userEvent.type(screen.getByTestId(`modelo-titulo-${ID}`), "Barbearia Seu Jota");
    expect(screen.getByTestId(`modelo-previa-titulo-${ID}`)).toHaveTextContent(/^Barbearia Seu Jota$/);
  });

  it("os botões de variável inserem a variável no modelo", async () => {
    montaComTitulo();
    await userEvent.click(screen.getByTestId(`modelo-variavel-nome-${ID}`));
    expect((screen.getByTestId(`modelo-titulo-${ID}`) as HTMLInputElement).value).toContain("{{nome}}");
  });

  it("a variável entra onde o cursor estava, e não no fim", async () => {
    montaComTitulo({ tituloModelo: "ab" });
    const campo = screen.getByTestId(`modelo-titulo-${ID}`) as HTMLInputElement;
    campo.focus();
    campo.setSelectionRange(1, 1);
    await userEvent.click(screen.getByTestId(`modelo-variavel-nome-${ID}`));
    expect(campo.value).toBe("a{{nome}}b");
  });

  it("a variável que não cabe no limite não entra pela metade", async () => {
    montaComTitulo({ tituloModelo: "a".repeat(195) });
    await userEvent.click(screen.getByTestId(`modelo-variavel-primeiro_nome-${ID}`));
    expect(screen.getByTestId(`modelo-titulo-${ID}`)).toHaveValue("a".repeat(195));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("variável desconhecida mostra o erro na hora, com a lista das válidas", async () => {
    montaComTitulo();
    await digita(screen.getByTestId(`modelo-titulo-${ID}`), "{{cpf}}");
    const alerta = screen.getByRole("alert");
    expect(alerta).toHaveTextContent("{{cpf}}");
    expect(alerta).toHaveTextContent("{{nome}}");
    // O que o dono vê no exemplo, enquanto o modelo está errado, é o que o sistema faria: o padrão.
    expect(screen.getByTestId(`modelo-previa-titulo-${ID}`)).toHaveTextContent("Corte - Lucas Almeida");
  });

  it("o erro fica ligado ao campo para quem usa leitor de tela", async () => {
    montaComTitulo();
    const campo = screen.getByTestId(`modelo-titulo-${ID}`);
    expect(campo).not.toHaveAttribute("aria-invalid", "true");
    await digita(campo, "{{cpf}}");
    expect(campo).toHaveAttribute("aria-invalid", "true");
    const ids = (campo.getAttribute("aria-describedby") ?? "").split(" ");
    expect(ids).toContain(screen.getByRole("alert").id);
  });

  it("o campo sai no FormData com o nome que a rota espera", async () => {
    montaComTitulo({ tituloModelo: "{{tipo}}" });
    const dados = new FormData(screen.getByTestId("f") as HTMLFormElement);
    expect(dados.get("event_title_mode")).toBe("modelo");
    expect(dados.get("event_title_template")).toBe("{{tipo}}");
    expect(dados.get("event_description_mode")).toBe("padrao");
  });
});

describe("ModeloDoEvento — o modo do título", () => {
  it("modo padrão: sem campo de texto, sem botões de variável, e a tela diz qual é o título", () => {
    monta();
    expect(screen.getByTestId(`modelo-modo-titulo-${ID}`)).toHaveValue("padrao");
    expect(screen.queryByTestId(`modelo-titulo-${ID}`)).toBeNull();
    expect(screen.queryByTestId(`modelo-variavel-nome-${ID}`)).toBeNull();
    expect(screen.getByText("O título de sempre: Serviço - Cliente.")).toBeInTheDocument();
  });

  it("os três modos saem no FormData com o valor que o banco aceita", async () => {
    monta();
    const form = screen.getByTestId("f") as HTMLFormElement;
    for (const modo of ["modelo", "ia", "padrao"]) {
      await userEvent.selectOptions(screen.getByTestId(`modelo-modo-titulo-${ID}`), modo);
      expect(new FormData(form).get("event_title_mode")).toBe(modo);
    }
  });

  it("escolher 'Meu texto' abre o campo, os botões de variável e o aviso de que é preciso escrever", async () => {
    monta();
    expect(screen.queryByText(AVISO_DO_TITULO_VAZIO)).toBeNull();
    await userEvent.selectOptions(screen.getByTestId(`modelo-modo-titulo-${ID}`), "modelo");
    const campo = screen.getByTestId(`modelo-titulo-${ID}`);
    expect(campo).toBeInTheDocument();
    expect(screen.getByTestId(`modelo-variavel-nome-${ID}`)).toBeInTheDocument();
    const aviso = screen.getByText(AVISO_DO_TITULO_VAZIO);
    expect((campo.getAttribute("aria-describedby") ?? "").split(" ")).toContain(aviso.id);
  });

  it("modo texto com só espaços no campo: o aviso continua (texto em branco é texto nenhum)", () => {
    montaComTitulo({ tituloModelo: "   " });
    expect(screen.getByText(AVISO_DO_TITULO_VAZIO)).toBeInTheDocument();
  });

  it("o aviso do título some quando há texto, e não aparece nos outros modos", async () => {
    montaComTitulo();
    expect(screen.getByText(AVISO_DO_TITULO_VAZIO)).toBeInTheDocument();
    await userEvent.type(screen.getByTestId(`modelo-titulo-${ID}`), "x");
    expect(screen.queryByText(AVISO_DO_TITULO_VAZIO)).toBeNull();
    await userEvent.clear(screen.getByTestId(`modelo-titulo-${ID}`));
    expect(screen.getByText(AVISO_DO_TITULO_VAZIO)).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByTestId(`modelo-modo-titulo-${ID}`), "ia");
    expect(screen.queryByText(AVISO_DO_TITULO_VAZIO)).toBeNull();
  });

  it("modo texto com o campo vazio: a prévia mostra o que o sistema faria, o título padrão", () => {
    montaComTitulo();
    expect(screen.getByTestId(`modelo-previa-titulo-${ID}`)).toHaveTextContent("Corte - Lucas Almeida");
  });

  it("modo IA: sem campo de texto, e a prévia explica que a IA escreve o título ao marcar", async () => {
    monta();
    await userEvent.selectOptions(screen.getByTestId(`modelo-modo-titulo-${ID}`), "ia");
    expect(screen.queryByTestId(`modelo-titulo-${ID}`)).toBeNull();
    expect(screen.queryByTestId(`modelo-variavel-nome-${ID}`)).toBeNull();
    expect(screen.getByText("O que a IA escrever vai para o Google Agenda.")).toBeInTheDocument();
    expect(screen.getByTestId(`modelo-previa-titulo-${ID}`)).toHaveTextContent(PREVIA_DO_TITULO_DA_IA);
    expect(screen.getByTestId(`modelo-previa-titulo-${ID}`)).not.toHaveTextContent("Lucas Almeida");
  });

  it("o texto do título só vai no FormData no modo texto: o guardado fica de fora nos outros modos", async () => {
    montaComTitulo({ tituloModelo: "Barbearia Seu Jota" });
    const form = screen.getByTestId("f") as HTMLFormElement;
    expect(new FormData(form).get("event_title_template")).toBe("Barbearia Seu Jota");
    await userEvent.selectOptions(screen.getByTestId(`modelo-modo-titulo-${ID}`), "ia");
    expect(new FormData(form).get("event_title_template")).toBeNull();
    await userEvent.selectOptions(screen.getByTestId(`modelo-modo-titulo-${ID}`), "padrao");
    expect(new FormData(form).get("event_title_template")).toBeNull();
  });

  it("modo padrão com um texto guardado de antes: a prévia ignora o texto, como o handler", () => {
    monta({ tituloModo: "padrao", tituloModelo: "Texto antigo" });
    expect(screen.getByTestId(`modelo-previa-titulo-${ID}`)).toHaveTextContent("Corte - Lucas Almeida");
  });

  it("voltar ao modo texto devolve o que a pessoa já tinha escrito", async () => {
    montaComTitulo({ tituloModelo: "{{tipo}} - {{primeiro_nome}}" });
    await userEvent.selectOptions(screen.getByTestId(`modelo-modo-titulo-${ID}`), "padrao");
    await userEvent.selectOptions(screen.getByTestId(`modelo-modo-titulo-${ID}`), "modelo");
    expect(screen.getByTestId(`modelo-titulo-${ID}`)).toHaveValue("{{tipo}} - {{primeiro_nome}}");
  });
});

describe("ModeloDoEvento — a prévia", () => {
  it("não é uma região viva: o leitor de tela não anuncia a prévia a cada tecla", async () => {
    const { container } = montaComTitulo();
    await digita(screen.getByTestId(`modelo-titulo-${ID}`), "{{tipo}}");
    expect(container.querySelector("[aria-live]")).toBeNull();
    expect(screen.getByTestId(`modelo-previa-titulo-${ID}`).closest("[aria-live]")).toBeNull();
  });

  it("a prévia da descrição é a do handler quando a IA ou uma integração marca: modelo que dá texto vazio cai no bloco do sistema", async () => {
    // Com o nome do tipo em branco, `{{tipo}}` não dá texto: o handler usaria o bloco do sistema, e a prévia também.
    monta({ nomeDoTipo: "", descricaoModo: "modelo", descricaoModelo: "{{tipo}}" });
    expect(screen.getByTestId(`modelo-previa-descricao-${ID}`)).toHaveTextContent("Marcado por: atendente de IA");
  });
});

describe("ModeloDoEvento — a tela explica o que não faz", () => {
  const AVISO_DO_MODELO_VAZIO = "Escreva o modelo da descrição ou escolha outro modo.";

  it("modo modelo com o campo vazio: avisa que é preciso escrever (a rota não salva assim), ligado ao campo", async () => {
    monta();
    expect(screen.queryByText(AVISO_DO_MODELO_VAZIO)).toBeNull();
    await userEvent.selectOptions(screen.getByTestId(`modelo-modo-${ID}`), "modelo");
    const aviso = screen.getByText(AVISO_DO_MODELO_VAZIO);
    expect(aviso).toBeInTheDocument();
    const ids = (screen.getByTestId(`modelo-descricao-${ID}`).getAttribute("aria-describedby") ?? "").split(" ");
    expect(ids).toContain(aviso.id);
  });

  it("modo modelo com só espaços no campo: o aviso continua (texto em branco é texto nenhum)", async () => {
    monta({ descricaoModo: "modelo", descricaoModelo: "   " });
    expect(screen.getByText(AVISO_DO_MODELO_VAZIO)).toBeInTheDocument();
  });

  it("o aviso some quando há modelo, e não aparece nos outros modos", async () => {
    monta({ descricaoModo: "modelo" });
    expect(screen.getByText(AVISO_DO_MODELO_VAZIO)).toBeInTheDocument();
    await digita(screen.getByTestId(`modelo-descricao-${ID}`), "Serviço: {{tipo}}");
    expect(screen.queryByText(AVISO_DO_MODELO_VAZIO)).toBeNull();
    await userEvent.clear(screen.getByTestId(`modelo-descricao-${ID}`));
    expect(screen.getByText(AVISO_DO_MODELO_VAZIO)).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByTestId(`modelo-modo-${ID}`), "ia");
    expect(screen.queryByText(AVISO_DO_MODELO_VAZIO)).toBeNull();
  });

  it("variável que não cabe no título: não entra, e a tela diz por quê, com o limite do título", async () => {
    montaComTitulo({ tituloModelo: "a".repeat(LIMITE_DO_MODELO_DO_TITULO - 5) });
    expect(screen.queryByTestId(`modelo-sem-espaco-${ID}`)).toBeNull();
    await userEvent.click(screen.getByTestId(`modelo-variavel-primeiro_nome-${ID}`));
    expect(screen.getByTestId(`modelo-titulo-${ID}`)).toHaveValue("a".repeat(LIMITE_DO_MODELO_DO_TITULO - 5));
    const dica = screen.getByTestId(`modelo-sem-espaco-${ID}`);
    expect(dica).toHaveTextContent("não cabe");
    // O número da frase é o do limite de verdade: se um mudar sem o outro, este caso avisa.
    expect(dica).toHaveTextContent(String(LIMITE_DO_MODELO_DO_TITULO));
    expect(dica).toHaveTextContent("título");
  });

  it("variável que não cabe na descrição: a dica fala da descrição, com o limite da descrição", async () => {
    monta({ descricaoModo: "modelo", descricaoModelo: "a".repeat(LIMITE_DO_MODELO_DA_DESCRICAO - 5) });
    await userEvent.click(screen.getByTestId(`modelo-descricao-${ID}`));
    await userEvent.click(screen.getByTestId(`modelo-variavel-primeiro_nome-${ID}`));
    expect(screen.getByTestId(`modelo-descricao-${ID}`)).toHaveValue("a".repeat(LIMITE_DO_MODELO_DA_DESCRICAO - 5));
    const dica = screen.getByTestId(`modelo-sem-espaco-${ID}`);
    expect(dica).toHaveTextContent(String(LIMITE_DO_MODELO_DA_DESCRICAO));
    expect(dica).toHaveTextContent("descrição");
  });

  it("a dica some quando a pessoa mexe no campo ou quando a variável seguinte cabe", async () => {
    montaComTitulo({ tituloModelo: "a".repeat(LIMITE_DO_MODELO_DO_TITULO - 10) });
    await userEvent.click(screen.getByTestId(`modelo-variavel-primeiro_nome-${ID}`)); // 16 caracteres: não cabe
    expect(screen.getByTestId(`modelo-sem-espaco-${ID}`)).toBeInTheDocument();
    await userEvent.click(screen.getByTestId(`modelo-variavel-tipo-${ID}`)); // 8 caracteres: cabe
    expect(screen.queryByTestId(`modelo-sem-espaco-${ID}`)).toBeNull();

    await userEvent.click(screen.getByTestId(`modelo-variavel-primeiro_nome-${ID}`));
    expect(screen.getByTestId(`modelo-sem-espaco-${ID}`)).toBeInTheDocument();
    await userEvent.type(screen.getByTestId(`modelo-titulo-${ID}`), "x");
    expect(screen.queryByTestId(`modelo-sem-espaco-${ID}`)).toBeNull();
  });

  it("em espanhol o erro do modelo sai em espanhol, com a variável e a lista das válidas", async () => {
    idioma.atual = "es";
    montaComTitulo();
    await digita(screen.getByTestId(`modelo-titulo-${ID}`), "{{cpf}}");
    const alerta = screen.getByRole("alert");
    expect(alerta).toHaveTextContent("Variable desconocida en el modelo: {{cpf}}. Las disponibles son");
    expect(alerta).toHaveTextContent("{{primeiro_nome}}");
    expect(alerta.textContent).not.toMatch(/Variável|disponíveis/);
  });

  it("em espanhol as chaves soltas e o erro da descrição também saem em espanhol", async () => {
    idioma.atual = "es";
    monta({ tituloModo: "modelo", descricaoModo: "modelo" });
    await digita(screen.getByTestId(`modelo-titulo-${ID}`), "{{tipo");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "El modelo tiene llaves sueltas. Usa las variables {{tipo}}, {{nome}}, {{primeiro_nome}}, {{telefone}}, cada una entre {{ y }}.",
    );
    await digita(screen.getByTestId(`modelo-descricao-${ID}`), "{{cpf}}");
    const alertas = screen.getAllByRole("alert").map((a) => a.textContent ?? "");
    expect(alertas.some((t) => t.includes("Variable desconocida en el modelo: {{cpf}}"))).toBe(true);
    expect(alertas.join(" ")).not.toMatch(/Variável|chaves soltas/);
  });

  it("em espanhol as frases novas têm tradução", () => {
    for (const frase of [
      AVISO_DO_MODELO_VAZIO,
      AVISO_DO_TITULO_VAZIO,
      PREVIA_DO_TITULO_DA_IA,
      "Meu texto (fixo ou com variáveis)",
      "A IA escolhe",
      "O título de sempre: Serviço - Cliente.",
      "Texto do título",
      "Sem variáveis, o título é o mesmo em todos os compromissos.",
      "Essa variável não cabe: o título do evento aceita até 200 caracteres.",
      "Essa variável não cabe: o modelo da descrição aceita até 2000 caracteres.",
      "Variável desconhecida no modelo:",
      "As disponíveis são",
      "O modelo tem chaves soltas. Use as variáveis",
      ", cada uma entre {{ e }}.",
    ]) {
      expect(traduzir(frase, "es"), frase).not.toBe(frase);
    }
  });
});

describe("ModeloDoEvento — o telefone", () => {
  it("o cliente do exemplo é fictício, e o telefone dele só aparece se o modelo pedir", async () => {
    montaComTitulo();
    expect(screen.getByTestId(`modelo-do-evento-${ID}`)).not.toHaveTextContent(TELEFONE_DO_EXEMPLO);
    await digita(screen.getByTestId(`modelo-titulo-${ID}`), "{{nome}} {{telefone}}");
    expect(screen.getByTestId(`modelo-previa-titulo-${ID}`)).toHaveTextContent(`Lucas Almeida ${TELEFONE_DO_EXEMPLO}`);
  });

  it("o aviso do telefone aparece inteiro, com a variável escrita no meio da frase", () => {
    montaComTitulo();
    expect(screen.getByText(FRASE_DO_TELEFONE)).toBeInTheDocument();
  });

  it("o aviso do telefone só aparece onde há um texto para escrever: nos outros modos do título, não", () => {
    monta();
    expect(screen.queryByText(FRASE_DO_TELEFONE)).toBeNull();
  });

  it("o aviso fica ligado ao campo do título", () => {
    montaComTitulo();
    const campo = screen.getByTestId(`modelo-titulo-${ID}`);
    const ids = (campo.getAttribute("aria-describedby") ?? "").split(" ");
    expect(ids).toContain(screen.getByText(FRASE_DO_TELEFONE).id);
  });

  it("em espanhol a frase continua com {{telefone}} (o tradutor não interpola chaves)", () => {
    const es = traduzir(FRASE_DO_TELEFONE, "es");
    expect(es).not.toBe(FRASE_DO_TELEFONE);
    expect(es).toContain("{{telefone}}");
  });
});

describe("ModeloDoEvento — descrição", () => {
  it("modo padrão: não há campo de modelo, e a prévia mostra o bloco do sistema", () => {
    monta();
    expect(screen.queryByTestId(`modelo-descricao-${ID}`)).toBeNull();
    expect(screen.getByTestId(`modelo-previa-descricao-${ID}`)).toHaveTextContent(
      "Serviço: Corte Marcado por: atendente de IA",
    );
  });

  it("modo modelo: aparece o campo, e a prévia usa o modelo", async () => {
    monta();
    await userEvent.selectOptions(screen.getByTestId(`modelo-modo-${ID}`), "modelo");
    await digita(screen.getByTestId(`modelo-descricao-${ID}`), "Serviço: {{tipo}}");
    expect(screen.getByTestId(`modelo-previa-descricao-${ID}`)).toHaveTextContent("Serviço: Corte");
  });

  it("modo modelo com o campo vazio: a prévia mostra o que o sistema faria, o bloco padrão", async () => {
    monta();
    await userEvent.selectOptions(screen.getByTestId(`modelo-modo-${ID}`), "modelo");
    expect(screen.getByTestId(`modelo-previa-descricao-${ID}`)).toHaveTextContent("Marcado por: atendente de IA");
  });

  it("modo modelo: variável desconhecida na descrição mostra o erro", async () => {
    monta();
    await userEvent.selectOptions(screen.getByTestId(`modelo-modo-${ID}`), "modelo");
    await digita(screen.getByTestId(`modelo-descricao-${ID}`), "{{cpf}}");
    expect(screen.getByRole("alert")).toHaveTextContent("{{cpf}}");
  });

  it("modo modelo: os botões de variável existem mesmo com o título fora do modo texto, e escrevem na descrição", async () => {
    monta();
    expect(screen.queryByTestId(`modelo-variavel-tipo-${ID}`)).toBeNull();
    await userEvent.selectOptions(screen.getByTestId(`modelo-modo-${ID}`), "modelo");
    await userEvent.click(screen.getByTestId(`modelo-variavel-tipo-${ID}`));
    expect(screen.getByTestId(`modelo-descricao-${ID}`)).toHaveValue("{{tipo}}");
  });

  it("modo modelo nos dois: o botão de variável insere no campo em que a pessoa estava, o da descrição", async () => {
    montaComTitulo();
    await userEvent.selectOptions(screen.getByTestId(`modelo-modo-${ID}`), "modelo");
    await userEvent.click(screen.getByTestId(`modelo-descricao-${ID}`));
    await userEvent.click(screen.getByTestId(`modelo-variavel-tipo-${ID}`));
    expect(screen.getByTestId(`modelo-descricao-${ID}`)).toHaveValue("{{tipo}}");
    expect(screen.getByTestId(`modelo-titulo-${ID}`)).toHaveValue("");
  });

  it("modo IA: avisa que o que a IA escrever vai para o Google Agenda", async () => {
    monta();
    await userEvent.selectOptions(screen.getByTestId(`modelo-modo-${ID}`), "ia");
    expect(screen.getByText("O que a IA escrever vai para o Google Agenda.")).toBeInTheDocument();
    expect(screen.queryByTestId(`modelo-descricao-${ID}`)).toBeNull();
  });

  it("os três modos saem no FormData com o valor que o banco aceita", async () => {
    monta();
    const form = screen.getByTestId("f") as HTMLFormElement;
    for (const modo of ["modelo", "ia", "padrao"]) {
      await userEvent.selectOptions(screen.getByTestId(`modelo-modo-${ID}`), modo);
      expect(new FormData(form).get("event_description_mode")).toBe(modo);
    }
  });

  it("o modelo da descrição só vai no FormData no modo modelo", async () => {
    monta({ descricaoModo: "modelo", descricaoModelo: "Serviço: {{tipo}}" });
    const form = screen.getByTestId("f") as HTMLFormElement;
    expect(new FormData(form).get("event_description_template")).toBe("Serviço: {{tipo}}");
    await userEvent.selectOptions(screen.getByTestId(`modelo-modo-${ID}`), "ia");
    expect(new FormData(form).get("event_description_template")).toBeNull();
  });
});
