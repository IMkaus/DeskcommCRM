import { describe, expect, it } from "vitest";

import {
  dadosDoClienteParaOEvento,
  mensagemDaRecusa,
  renderizaModelo,
  textosDoEvento,
  validaModelo,
  type ValoresDoModelo,
} from "@/lib/agenda/modelo-do-evento";

/**
 * O MODELO DO EVENTO É UMA FUNÇÃO PURA, E É AQUI QUE A REGRA MORA.
 *
 * O dono escreve `{{tipo}} - {{nome}}`; o cliente nem sempre tem nome utilizável, telefone ou sequer
 * cadastro. A regra: variável SEM valor some JUNTO com o separador que a prendia — o evento nunca sai
 * "Corte -", "Corte ()" nem "Cliente:" solto, e o título nunca sai vazio (o Google recusa evento sem
 * título). Cada linha da tabela abaixo é um caso que a tela vai mostrar na prévia.
 *
 * ⚠️ A limpeza só olha o TEXTO DO DONO. O valor de uma variável (o nome do tipo, o nome do cliente) nunca
 * vira "palavra de rótulo" nem tem as pontas aparadas por ela: "{{tipo}}: {{nome}}" com o nome vazio é o
 * tipo inteiro, por mais longo que seja ou por mais que termine em dois-pontos.
 */
const V: ValoresDoModelo = { tipo: "Corte", nome: "Lucas Almeida", primeiro_nome: "Lucas", telefone: "(11) 90000-1234" };
const SEM_NOME: ValoresDoModelo = { ...V, nome: null, primeiro_nome: null };
const SEM_TEL: ValoresDoModelo = { ...V, telefone: null };
const NADA: ValoresDoModelo = { tipo: null, nome: null, primeiro_nome: null, telefone: null };
const TIPO_LONGO: ValoresDoModelo = { ...SEM_NOME, tipo: "Corte masculino com barba" };

describe("renderizaModelo — título (uma linha)", () => {
  const casos: Array<[string, string, ValoresDoModelo, string]> = [
    ["completo", "{{tipo}} - {{nome}}", V, "Corte - Lucas Almeida"],
    ["sem nome: o separador vai junto", "{{tipo}} - {{nome}}", SEM_NOME, "Corte"],
    ["variável vazia no começo: leva o separador da direita", "{{nome}} - {{tipo}}", SEM_NOME, "Corte"],
    ["sem separador visível", "{{tipo}} {{primeiro_nome}}", SEM_NOME, "Corte"],
    ["parênteses vazios caem", "Corte ({{telefone}})", SEM_TEL, "Corte"],
    ["parênteses com telefone ficam", "Corte ({{telefone}})", V, "Corte (" + "(11) 90000-1234" + ")"],
    ["três variáveis, nome e telefone vazios", "{{tipo}} · {{primeiro_nome}} · {{telefone}}", { ...SEM_NOME, telefone: null }, "Corte"],
    ["três variáveis, só o nome vazio", "{{tipo}} · {{primeiro_nome}} · {{telefone}}", SEM_NOME, "Corte · (11) 90000-1234"],
    ["vazio no meio", "A - {{nome}} - B", SEM_NOME, "A - B"],
    ["texto fixo não muda", "Corte fixo", V, "Corte fixo"],
    ["texto fixo com tudo vazio continua valendo", "Corte fixo", NADA, "Corte fixo"],
    ["rótulo com dois-pontos cai junto com a variável vazia", "Corte | Cliente: {{nome}}", SEM_NOME, "Corte"],
    ["espaços dentro das chaves e maiúsculas são aceitos", "{{ TIPO }}-{{nome}}", V, "Corte-Lucas Almeida"],
    ["variáveis coladas", "{{tipo}}{{nome}}", SEM_NOME, "Corte"],
    ["só variáveis vazias dá vazio (o chamador cai no padrão)", "{{nome}} {{telefone}}", NADA, ""],
  ];
  for (const [nome, modelo, valores, esperado] of casos) {
    it(nome, () => {
      expect(renderizaModelo(modelo, valores, { linhaUnica: true })).toBe(esperado);
    });
  }

  describe("o valor nunca vira parte do rótulo (o rótulo é só o texto do dono)", () => {
    const rotulos: Array<[string, string, ValoresDoModelo, string]> = [
      ["'{{tipo}}: {{nome}}' sem nome: o tipo fica", "{{tipo}}: {{nome}}", SEM_NOME, "Corte"],
      ["'{{tipo}}: {{nome}}' sem nome, tipo longo: o tipo COMPLETO fica", "{{tipo}}: {{nome}}", TIPO_LONGO, "Corte masculino com barba"],
      ["'{{tipo}}: {{nome}}' completo", "{{tipo}}: {{nome}}", V, "Corte: Lucas Almeida"],
      ["'{{nome}}: {{telefone}}' sem telefone: o nome fica", "{{nome}}: {{telefone}}", SEM_TEL, "Lucas Almeida"],
      ["'{{nome}} Tel: {{telefone}}' sem telefone: o nome fica", "{{nome}} Tel: {{telefone}}", SEM_TEL, "Lucas Almeida"],
      ["rótulo no meio, na mesma linha", "Serviço: {{tipo}} Cliente: {{nome}}", SEM_NOME, "Serviço: Corte"],
      ["rótulo logo depois de uma variável", "{{tipo}} Cliente: {{nome}}", SEM_NOME, "Corte"],
      ["rótulo logo depois de uma variável, tipo longo", "{{tipo}} Cliente: {{nome}}", TIPO_LONGO, "Corte masculino com barba"],
      ["valor que termina em dois-pontos não é rótulo", "{{tipo}} {{nome}}", { ...SEM_NOME, tipo: "Revisão:" }, "Revisão:"],
      ["valor com cara de rótulo não é engolido", "{{tipo}} | {{nome}}", { ...SEM_NOME, tipo: "Plantão do Dr. João:" }, "Plantão do Dr. João:"],
      ["o valor guarda as próprias pontas", "{{nome}} / {{telefone}}", { ...SEM_TEL, nome: "-Lucas-" }, "-Lucas-"],
    ];
    for (const [nome, modelo, valores, esperado] of rotulos) {
      it(nome, () => {
        expect(renderizaModelo(modelo, valores, { linhaUnica: true })).toBe(esperado);
      });
    }
  });

  describe("separadores além do hífen e do ponto médio", () => {
    const separadores: Array<[string, string]> = [
      ["ponto grosso •", "•"],
      ["mais +", "+"],
      ["e comercial &", "&"],
      ["seta →", "→"],
      ["sinal de menos U+2212", "\u2212"],
      ["hífen que não quebra U+2011", "\u2011"],
    ];
    for (const [nome, sep] of separadores) {
      it(`${nome}: a variável vazia leva o separador junto`, () => {
        expect(renderizaModelo(`{{tipo}} ${sep} {{nome}}`, SEM_NOME, { linhaUnica: true })).toBe("Corte");
        expect(renderizaModelo(`{{nome}} ${sep} {{tipo}}`, SEM_NOME, { linhaUnica: true })).toBe("Corte");
        expect(renderizaModelo(`{{tipo}} ${sep} {{nome}}`, V, { linhaUnica: true })).toBe(`Corte ${sep} Lucas Almeida`);
      });
    }
  });

  it("variável repetida: cada ocorrência recebe o valor", () => {
    expect(renderizaModelo("{{nome}} {{nome}}", V, { linhaUnica: true })).toBe("Lucas Almeida Lucas Almeida");
    expect(renderizaModelo("{{nome}} - {{nome}}", SEM_NOME, { linhaUnica: true })).toBe("");
    expect(renderizaModelo("{{tipo}} - {{nome}} - {{nome}}", SEM_NOME, { linhaUnica: true })).toBe("Corte");
  });

  it("a mesma variável 12 vezes numa linha: o índice de dois dígitos volta ao lugar certo", () => {
    const doze = Array<string>(12).fill("{{nome}}").join("-");
    const esperado = Array<string>(12).fill("Lucas Almeida").join("-");
    // linha sem variável vazia: só a troca dos marcadores pelos valores
    expect(renderizaModelo(doze, V, { linhaUnica: true })).toBe(esperado);
    // linha COM variável vazia: a limpeza roda sobre os 12 marcadores e só o ` - {{telefone}}` cai
    expect(renderizaModelo(`${doze} - {{telefone}}`, SEM_TEL, { linhaUnica: true })).toBe(esperado);
    // valores diferentes alternados (índices 10 e 11 não podem puxar o valor do 1)
    const alternado = Array.from({ length: 14 }, (_, i) => (i % 2 === 0 ? "{{tipo}}" : "{{nome}}")).join("|");
    expect(renderizaModelo(alternado, V, { linhaUnica: true })).toBe(
      Array.from({ length: 14 }, (_, i) => (i % 2 === 0 ? "Corte" : "Lucas Almeida")).join("|"),
    );
  });

  it("quebra de linha, tabulação e espaços dentro do valor viram um espaço só (o título é uma linha)", () => {
    expect(renderizaModelo("{{tipo}} - {{nome}}", { ...V, nome: "Lucas\nAlmeida" }, { linhaUnica: true })).toBe("Corte - Lucas Almeida");
    expect(renderizaModelo("{{tipo}} - {{nome}}", { ...V, nome: "Lucas\r\n\t  Almeida" }, { linhaUnica: true })).toBe(
      "Corte - Lucas Almeida",
    );
  });

  it("variável desconhecida renderiza vazia, nunca lança (a prévia pode não ter validado)", () => {
    for (const nome of ["constructor", "__proto__", "cpf", "toString", "hasOwnProperty"]) {
      expect(renderizaModelo(`{{tipo}} - {{${nome}}}`, V, { linhaUnica: true }), nome).toBe("Corte");
      expect(renderizaModelo(`{{${nome}}} - {{tipo}}`, V, { linhaUnica: true }), nome).toBe("Corte");
    }
    expect(renderizaModelo("{{constructor}}", V, { linhaUnica: true })).toBe("");
  });

  it("respeita o teto sem partir emoji", () => {
    const longo = "x".repeat(198) + "😀😀";
    const r = renderizaModelo("{{nome}}", { ...V, nome: longo }, { linhaUnica: true, max: 200 });
    expect(r.length).toBeLessThanOrEqual(200);
    expect(r.endsWith("😀")).toBe(true);
    expect([...r].every((c) => c !== "\uFFFD")).toBe(true);
  });

  it("o corte no teto não deixa espaço na ponta", () => {
    // 197 x + emoji (2) = 199; o espaço é o 200º; o '-' já não cabe.
    const nome = "x".repeat(197) + "😀";
    const r = renderizaModelo("{{nome}} - {{tipo}}", { ...V, nome }, { linhaUnica: true, max: 200 });
    expect(r).toBe(nome);
    expect(r.endsWith(" ")).toBe(false);
    expect([...r].every((c) => c !== "\uFFFD")).toBe(true);
  });

  it("o corte no teto não deixa SEPARADOR pendurado: '{{nome}} - {{tipo}}' com nome de 197 letras", () => {
    // 197 x + " -" ocupam exatamente os 200; o " Corte" que o separador prendia caiu fora.
    const nome = "x".repeat(197);
    const r = renderizaModelo("{{nome}} - {{tipo}}", { ...V, nome }, { linhaUnica: true, max: 200 });
    expect(r).toBe(nome);

    // Vários separadores seguidos no fim do corte caem juntos, com os espaços entre eles.
    const longo = "x".repeat(195);
    expect(renderizaModelo("{{nome}} / - {{tipo}}", { ...V, nome: longo }, { linhaUnica: true, max: 200 })).toBe(longo);
  });

  it("sem corte nada é tirado: a pontuação final que o dono escreveu fica", () => {
    // Cabendo no teto (inclusive no limite exato), o texto sai como o dono o escreveu.
    expect(renderizaModelo("{{tipo}} -", V, { linhaUnica: true, max: 200 })).toBe("Corte -");
    expect(renderizaModelo("Corte /", V, { linhaUnica: true, max: 200 })).toBe("Corte /");
    const noLimite = "x".repeat(199) + "-";
    expect(renderizaModelo(noLimite, V, { linhaUnica: true, max: 200 })).toBe(noLimite);
  });

  it("o corte no meio de uma palavra não tira mais nada: só separador solto no fim cai", () => {
    const nome = "Corte - " + "x".repeat(199);
    const r = renderizaModelo("{{nome}}", { ...V, nome }, { linhaUnica: true, max: 200 });
    expect(r).toBe(nome.slice(0, 200));
    expect(r.length).toBe(200);
    // o separador do MEIO é do texto e continua lá.
    expect(r.startsWith("Corte - xxx")).toBe(true);
  });

  it("um nome que contém os marcadores internos não quebra a limpeza", () => {
    const modelo = "{{tipo}} - {{nome}} - {{telefone}}";
    // telefone vazio: a limpeza roda de verdade
    expect(renderizaModelo(modelo, { ...SEM_TEL, nome: "Ana\uE000Maria" }, { linhaUnica: true })).toBe("Corte - AnaMaria");
    // um marcador de valor FALSIFICADO dentro do nome não pode puxar o valor de outra variável
    expect(renderizaModelo(modelo, { ...SEM_TEL, nome: "Ana\uE0010\uE002" }, { linhaUnica: true })).toBe("Corte - Ana0");
  });

  it("marcadores internos no texto do dono (prévia sem validar) também somem", () => {
    expect(renderizaModelo("A\uE000B {{tipo}}\uE0010\uE002", V, { linhaUnica: true })).toBe("AB Corte0");
  });

  it("o tamanho do valor não custa tempo (nome de 20.000 caracteres)", () => {
    for (const nome of ["x".repeat(20_000), "ab: ".repeat(5_000), "a ".repeat(10_000), "- ".repeat(10_000)]) {
      const t0 = performance.now();
      const r = renderizaModelo("{{tipo}} - {{nome}} - {{telefone}}", { ...SEM_TEL, nome }, { linhaUnica: true });
      const gasto = performance.now() - t0;
      expect(gasto, `valor de ${nome.length} caracteres`).toBeLessThan(200);
      expect(r.startsWith("Corte - ")).toBe(true);
    }
  });
});

describe("renderizaModelo — descrição (várias linhas)", () => {
  const D = "Serviço: {{tipo}}\nCliente: {{nome}}\nTel: {{telefone}}\n\nTrazer o documento.";

  it("tudo presente", () => {
    expect(renderizaModelo(D, V)).toBe("Serviço: Corte\nCliente: Lucas Almeida\nTel: (11) 90000-1234\n\nTrazer o documento.");
  });
  it("a linha cujo valor está vazio some inteira, com o rótulo; a linha em branco do dono fica", () => {
    expect(renderizaModelo(D, SEM_NOME)).toBe("Serviço: Corte\nTel: (11) 90000-1234\n\nTrazer o documento.");
  });
  it("tudo vazio: sobra só o texto fixo do dono", () => {
    expect(renderizaModelo(D, NADA)).toBe("Trazer o documento.");
  });
  it("quebra de linha do Windows (CRLF) no modelo funciona igual", () => {
    const crlf = D.replace(/\n/g, "\r\n");
    expect(renderizaModelo(crlf, V)).toBe("Serviço: Corte\nCliente: Lucas Almeida\nTel: (11) 90000-1234\n\nTrazer o documento.");
    expect(renderizaModelo(crlf, SEM_NOME)).toBe("Serviço: Corte\nTel: (11) 90000-1234\n\nTrazer o documento.");
    expect(renderizaModelo(crlf, NADA)).toBe("Trazer o documento.");
  });
  it("dois rótulos na mesma linha: o valor presente fica, o rótulo do vazio cai", () => {
    expect(renderizaModelo("Serviço: {{tipo}} Cliente: {{nome}}", SEM_NOME)).toBe("Serviço: Corte");
  });
  it("cliente CHAMADO '{{telefone}}' aparece literal: o valor nunca é interpretado de novo", () => {
    const r = renderizaModelo("Cliente: {{nome}}\nTel: {{telefone}}", { ...V, nome: "{{telefone}}" });
    expect(r).toBe("Cliente: {{telefone}}\nTel: (11) 90000-1234");
  });
  it("cliente com '$&' no nome não vira padrão de substituição", () => {
    expect(renderizaModelo("Cliente: {{nome}}", { ...V, nome: "Ana $& $1 $$" })).toBe("Cliente: Ana $& $1 $$");
  });
  it("o valor de várias linhas num modelo de descrição é mantido como veio (só aparado)", () => {
    expect(renderizaModelo("Obs: {{nome}}", { ...V, nome: "  Ana\nMaria  " })).toBe("Obs: Ana\nMaria");
  });
});

describe("validaModelo — recusa antes de chegar ao banco", () => {
  it("aceita as quatro variáveis, com espaços e maiúsculas", () => {
    expect(validaModelo("{{tipo}} {{ nome }} {{PRIMEIRO_NOME}} {{telefone}}")).toEqual({ ok: true });
  });
  it("texto sem variável é válido (o título fixo)", () => {
    expect(validaModelo("Corte")).toEqual({ ok: true });
  });
  it("variável desconhecida é nomeada, com a lista das válidas", () => {
    const r = validaModelo("{{tipo}} {{cpf}}");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.mensagem).toContain("{{cpf}}");
      expect(r.mensagem).toContain("{{primeiro_nome}}");
    }
  });
  it("nome herdado do objeto ('constructor', '__proto__') é desconhecido, não variável", () => {
    for (const nome of ["constructor", "__proto__"]) {
      const r = validaModelo(`{{tipo}} {{${nome}}}`);
      expect(r.ok, nome).toBe(false);
      if (!r.ok) expect(r.mensagem).toContain(`{{${nome}}}`);
    }
  });
  it("chaves soltas ou desbalanceadas são recusadas", () => {
    for (const ruim of ["{{tipo", "tipo}}", "{{ }}", "{{tipo}} }}"]) {
      expect(validaModelo(ruim).ok, ruim).toBe(false);
    }
  });
  it("título não pode ter quebra de linha; descrição pode", () => {
    expect(validaModelo("Corte\nBarba", { linhaUnica: true }).ok).toBe(false);
    expect(validaModelo("Corte\nBarba").ok).toBe(true);
  });
  it("os marcadores internos não entram por fora", () => {
    for (const interno of ["\uE000", "\uE001", "\uE002"]) {
      expect(validaModelo(`Corte${interno}`).ok, interno.charCodeAt(0).toString(16)).toBe(false);
    }
  });
});

describe("mensagemDaRecusa — a frase de cada recusa mora num lugar só", () => {
  const casos: Array<[string, string, { linhaUnica?: boolean }]> = [
    ["caractere_interno", "Corte", {}],
    ["uma_linha", "Corte\nBarba", { linhaUnica: true }],
    ["variavel_desconhecida", "{{tipo}} {{cpf}} {{rg}}", {}],
    ["chaves_soltas", "{{tipo", {}],
  ];

  it.each(casos)("%s: sem tradutor, a frase é a mesma que validaModelo devolve em `mensagem`", (codigo, texto, opcoes) => {
    const r = validaModelo(texto, opcoes);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.codigo).toBe(codigo);
    expect(mensagemDaRecusa(r)).toBe(r.mensagem);
  });

  it("cada recusa cita só pedaços fixos ao tradutor — o dicionário é literal e não interpola", () => {
    const pedidos = new Set<string>();
    const traduz = (pt: string) => {
      pedidos.add(pt);
      return `«${pt}»`;
    };
    for (const [, texto, opcoes] of casos) {
      const r = validaModelo(texto, opcoes);
      if (!r.ok) mensagemDaRecusa(r, traduz);
    }
    expect([...pedidos].sort()).toEqual(
      [
        ", cada uma entre {{ e }}.",
        "As disponíveis são",
        "O modelo tem chaves soltas. Use as variáveis",
        "O modelo tem um caractere que não pode ser usado.",
        "O título do evento cabe em uma linha só.",
        "Variável desconhecida no modelo:",
      ].sort(),
    );
  });

  it("a variável desconhecida e a lista das válidas continuam na frase traduzida", () => {
    const r = validaModelo("{{tipo}} {{cpf}}");
    if (r.ok) throw new Error("devia recusar");
    const frase = mensagemDaRecusa(r, (pt) => `«${pt}»`);
    expect(frase).toContain("{{cpf}}");
    expect(frase).toContain("{{primeiro_nome}}");
  });
});

describe("dadosDoClienteParaOEvento", () => {
  it("nome, primeiro nome e telefone formatado", () => {
    expect(dadosDoClienteParaOEvento({ name: "Lucas Almeida", display_name: null, phone_number: "5511900001234", is_anonymized: false })).toEqual({
      nome: "Lucas Almeida",
      primeiroNome: "Lucas",
      telefone: expect.stringContaining("90000"),
    });
  });
  it("contato anonimizado não tem nome nem telefone (LGPD)", () => {
    expect(dadosDoClienteParaOEvento({ name: "Cliente Anonimizado #3", display_name: null, phone_number: "5511900001234", is_anonymized: true })).toEqual({
      nome: null, primeiroNome: null, telefone: null,
    });
  });
  it("telefone no lugar do nome não é nome, mas o telefone continua disponível para {{telefone}}", () => {
    const d = dadosDoClienteParaOEvento({ name: "+55 11 90000-1234", display_name: null, phone_number: "5511900001234", is_anonymized: false });
    expect(d.nome).toBeNull();
    expect(d.telefone).not.toBeNull();
  });
  it("sem contato, tudo nulo", () => {
    expect(dadosDoClienteParaOEvento(null)).toEqual({ nome: null, primeiroNome: null, telefone: null });
  });
});

describe("textosDoEvento — quem manda em cada campo", () => {
  const cliente = { nome: "Lucas Almeida", primeiroNome: "Lucas", telefone: "(11) 90000-1234" };
  const semCliente = { nome: null, primeiroNome: null, telefone: null };
  const tipoPadrao = { nome: "Corte", tituloModo: "padrao" as const, tituloModelo: null, descricaoModo: "padrao" as const, descricaoModelo: null };
  const base = { ehPessoa: false, cliente, tipo: tipoPadrao, marcadoPor: "ia" as const };

  describe("título", () => {
    it("sem modelo: o padrão Serviço - Cliente", () => {
      expect(textosDoEvento({ ...base }).titulo).toBe("Corte - Lucas Almeida");
    });
    it("com modelo: o modelo vence o padrão", () => {
      const t = { ...tipoPadrao, tituloModo: "modelo" as const, tituloModelo: "{{tipo}} · {{primeiro_nome}}" };
      expect(textosDoEvento({ ...base, tipo: t }).titulo).toBe("Corte · Lucas");
    });
    it("pessoa que digitou: o digitado (aparado) vence o modelo", () => {
      const t = { ...tipoPadrao, tituloModo: "modelo" as const, tituloModelo: "{{tipo}}" };
      expect(textosDoEvento({ ...base, ehPessoa: true, tipo: t, tituloDoPedido: "  Retorno do João  " }).titulo).toBe("Retorno do João");
    });
    it("pessoa que digitou só espaços: cai no modelo", () => {
      const t = { ...tipoPadrao, tituloModo: "modelo" as const, tituloModelo: "{{tipo}}" };
      expect(textosDoEvento({ ...base, ehPessoa: true, tipo: t, tituloDoPedido: "   " }).titulo).toBe("Corte");
    });
    it("pessoa que digitou um título de 500 caracteres: cortado em 200, sem partir emoji nem deixar espaço", () => {
      const r = textosDoEvento({ ...base, ehPessoa: true, tituloDoPedido: "t".repeat(500) });
      expect(r.titulo).toHaveLength(200);
      const comEmoji = textosDoEvento({ ...base, ehPessoa: true, tituloDoPedido: "t".repeat(199) + "😀😀" }).titulo;
      expect(comEmoji.length).toBeLessThanOrEqual(200);
      expect([...comEmoji].every((c) => c !== "\uFFFD")).toBe(true);
      const comEspaco = textosDoEvento({ ...base, ehPessoa: true, tituloDoPedido: "t".repeat(199) + " fim" }).titulo;
      expect(comEspaco).toBe("t".repeat(199));
    });
    it("título digitado por pessoa também sai numa linha só, sem invisível", () => {
      const quebra = String.fromCharCode(10);
      expect(textosDoEvento({ ...base, ehPessoa: true, tituloDoPedido: `a${quebra}b​` }).titulo).toBe("a b");
    });
    it("nome do cliente com marca de direção (vem do perfil do WhatsApp) não carrega a marca para o título do modelo", () => {
      const t = { ...tipoPadrao, tituloModo: "modelo" as const, tituloModelo: "{{tipo}} - {{nome}}" };
      const r = textosDoEvento({ ...base, tipo: t, cliente: { ...cliente, nome: "Lu‮cas" } });
      expect(r.titulo).toBe("Corte - Lucas");
    });
    it("IA/integração que mandou título fora do modo ia: ignorado (padrão e modelo)", () => {
      const t = { ...tipoPadrao, tituloModo: "modelo" as const, tituloModelo: "{{tipo}}" };
      expect(textosDoEvento({ ...base, tipo: t, tituloDoPedido: "Título do modelo" }).titulo).toBe("Corte");
      expect(textosDoEvento({ ...base, tituloDoPedido: "Título do modelo" }).titulo).toBe("Corte - Lucas Almeida");
    });
    it("padrao com um texto de modelo guardado de antes: o texto não vale", () => {
      const t = { ...tipoPadrao, tituloModelo: "{{tipo}} · {{primeiro_nome}}" };
      const r = textosDoEvento({ ...base, tipo: t });
      expect(r.titulo).toBe("Corte - Lucas Almeida");
      expect(r.avisos).toEqual([]);
    });
    it("texto fixo: um modelo sem variáveis dá o mesmo título para qualquer cliente", () => {
      const t = { ...tipoPadrao, tituloModo: "modelo" as const, tituloModelo: "Corte masculino" };
      expect(textosDoEvento({ ...base, tipo: t }).titulo).toBe("Corte masculino");
      expect(textosDoEvento({ ...base, tipo: t, cliente: semCliente }).titulo).toBe("Corte masculino");
    });

    describe("modo ia: o título é da IA", () => {
      const ia = { ...tipoPadrao, tituloModo: "ia" as const };
      it("o título que a IA escreveu vale, no lugar do padrão", () => {
        const r = textosDoEvento({ ...base, tipo: ia, tituloDoPedido: "Corte - Rian (filho do Kayque)" });
        expect(r.titulo).toBe("Corte - Rian (filho do Kayque)");
        expect(r.avisos).toEqual([]);
      });
      it("aparado, numa linha só e sem espaços repetidos", () => {
        const quebra = String.fromCharCode(10);
        const tabulacao = String.fromCharCode(9);
        const r = textosDoEvento({
          ...base,
          tipo: ia,
          tituloDoPedido: `  Corte ${quebra}  do   Rian${tabulacao} `,
        });
        expect(r.titulo).toBe("Corte do Rian");
      });
      it("o teto de 200 vale, sem partir emoji nem deixar espaço na ponta", () => {
        expect(textosDoEvento({ ...base, tipo: ia, tituloDoPedido: "t".repeat(500) }).titulo).toHaveLength(200);
        const comEmoji = textosDoEvento({ ...base, tipo: ia, tituloDoPedido: "t".repeat(199) + "😀😀" }).titulo;
        expect(comEmoji.length).toBeLessThanOrEqual(200);
        expect([...comEmoji].every((c) => c !== String.fromCharCode(0xfffd))).toBe(true);
        expect(textosDoEvento({ ...base, tipo: ia, tituloDoPedido: "t".repeat(199) + " fim" }).titulo).toBe("t".repeat(199));
      });
      it("sem título da IA (ausente, vazio ou só espaços): vale o padrão e avisa", () => {
        for (const pedido of [undefined, "", `   ${String.fromCharCode(10)} `]) {
          const r = textosDoEvento({ ...base, tipo: ia, ...(pedido === undefined ? {} : { tituloDoPedido: pedido }) });
          expect(r.titulo).toBe("Corte - Lucas Almeida");
          expect(r.avisos).toEqual(["titulo_da_ia_ausente"]);
        }
      });
      it("título só de caractere invisível é título ausente: vale o padrão e avisa (nunca título que ninguém lê)", () => {
        const r = textosDoEvento({ ...base, tipo: ia, tituloDoPedido: "​​﻿⁠" });
        expect(r.titulo).toBe("Corte - Lucas Almeida");
        expect(r.avisos).toEqual(["titulo_da_ia_ausente"]);
      });
      it("controles e marcas de direção saem; o que vem em volta fica", () => {
        const r = textosDoEvento({ ...base, tipo: ia, tituloDoPedido: "Corte\u0000 ‮x⁦y­" });
        expect(r.titulo).toBe("Corte xy");
      });
      it("o U+200D que junta emoji em família NÃO é arrancado (a lista é explícita, e não \\p{Cf})", () => {
        const familia = "\u{1F468}‍\u{1F469}‍\u{1F467}";
        expect(textosDoEvento({ ...base, tipo: ia, tituloDoPedido: `Corte ${familia}` }).titulo).toBe(`Corte ${familia}`);
      });
      it("o texto de modelo guardado não vale no modo ia", () => {
        const t = { ...ia, tituloModelo: "{{tipo}} · {{primeiro_nome}}" };
        expect(textosDoEvento({ ...base, tipo: t }).titulo).toBe("Corte - Lucas Almeida");
        expect(textosDoEvento({ ...base, tipo: t, tituloDoPedido: "Corte do Rian" }).titulo).toBe("Corte do Rian");
      });
      it("pessoa que digitou vence a IA; pessoa que NÃO digitou fica com o padrão, sem aviso", () => {
        expect(textosDoEvento({ ...base, ehPessoa: true, tipo: ia, tituloDoPedido: " Retorno do João " }).titulo).toBe("Retorno do João");
        const r = textosDoEvento({ ...base, ehPessoa: true, tipo: ia });
        expect(r.titulo).toBe("Corte - Lucas Almeida");
        expect(r.avisos).toEqual([]);
      });
    });
    it("modelo que dá vazio cai no padrão e avisa (nunca título vazio)", () => {
      const t = { ...tipoPadrao, tituloModo: "modelo" as const, tituloModelo: "{{nome}}" };
      const r = textosDoEvento({ ...base, tipo: t, cliente: semCliente });
      expect(r.titulo).toBe("Corte");
      expect(r.avisos).toContain("modelo_de_titulo_vazio");
    });
    it("'{{tipo}}: {{nome}}' sem nome é o tipo, e NÃO é aviso de modelo vazio", () => {
      const t = { ...tipoPadrao, tituloModo: "modelo" as const, tituloModelo: "{{tipo}}: {{nome}}" };
      const r = textosDoEvento({ ...base, tipo: t, cliente: semCliente });
      expect(r.titulo).toBe("Corte");
      expect(r.avisos).toEqual([]);
      const longo = { ...t, nome: "Corte masculino com barba" };
      expect(textosDoEvento({ ...base, tipo: longo, cliente: semCliente }).titulo).toBe("Corte masculino com barba");
      expect(textosDoEvento({ ...base, tipo: t }).titulo).toBe("Corte: Lucas Almeida");
    });
    it("modo modelo com o texto em branco ('   ' ou nulo): vale o padrão, e avisa", () => {
      for (const tituloModelo of ["   ", null]) {
        const t = { ...tipoPadrao, tituloModo: "modelo" as const, tituloModelo };
        const r = textosDoEvento({ ...base, tipo: t });
        expect(r.titulo).toBe("Corte - Lucas Almeida");
        expect(r.avisos).toEqual(["modelo_de_titulo_vazio"]);
      }
    });
    it("o teto de 200 vale para o modelo", () => {
      const t = { ...tipoPadrao, tituloModo: "modelo" as const, tituloModelo: "{{nome}}" };
      const r = textosDoEvento({ ...base, tipo: t, cliente: { ...cliente, nome: "n".repeat(500) } });
      expect(r.titulo.length).toBe(200);
    });
  });

  describe("descrição", () => {
    it("padrao + IA mandou description: IGNORADA, vale o bloco do sistema", () => {
      const r = textosDoEvento({ ...base, descricaoDoPedido: "texto livre do modelo" });
      expect(r.descricao).toBe("Serviço: Corte\nMarcado por: atendente de IA");
    });
    it("padrao + pessoa sem texto: nula, como sempre foi", () => {
      expect(textosDoEvento({ ...base, ehPessoa: true }).descricao).toBeNull();
    });
    it("ia + pessoa sem texto: continua nula (pessoa nunca ganha o bloco do sistema)", () => {
      const t = { ...tipoPadrao, descricaoModo: "ia" as const };
      expect(textosDoEvento({ ...base, ehPessoa: true, tipo: t }).descricao).toBeNull();
    });
    it("qualquer modo + pessoa que digitou: o digitado (aparado) vence; vazio vira nulo", () => {
      const t = { ...tipoPadrao, descricaoModo: "modelo" as const, descricaoModelo: "Serviço: {{tipo}}" };
      expect(textosDoEvento({ ...base, ehPessoa: true, tipo: t, descricaoDoPedido: "  trazer foto " }).descricao).toBe("trazer foto");
      expect(textosDoEvento({ ...base, ehPessoa: true, tipo: t, descricaoDoPedido: "   " }).descricao).toBeNull();
    });
    it("pessoa que digitou uma descrição de 5000 caracteres: cortada em 2000", () => {
      expect(textosDoEvento({ ...base, ehPessoa: true, descricaoDoPedido: "d".repeat(5000) }).descricao).toHaveLength(2000);
      const t = { ...tipoPadrao, descricaoModo: "ia" as const };
      expect(textosDoEvento({ ...base, ehPessoa: true, tipo: t, descricaoDoPedido: "d".repeat(5000) }).descricao).toHaveLength(2000);
    });
    it("modelo: renderiza e ignora o que a IA mandou", () => {
      const t = { ...tipoPadrao, descricaoModo: "modelo" as const, descricaoModelo: "Serviço: {{tipo}}\nCliente: {{nome}}" };
      expect(textosDoEvento({ ...base, tipo: t, descricaoDoPedido: "ignorado" }).descricao).toBe("Serviço: Corte\nCliente: Lucas Almeida");
    });
    it("modelo que dá vazio cai no padrão e avisa", () => {
      const t = { ...tipoPadrao, descricaoModo: "modelo" as const, descricaoModelo: "{{nome}}" };
      const r = textosDoEvento({ ...base, tipo: t, cliente: semCliente });
      expect(r.descricao).toBe("Serviço: Corte\nMarcado por: atendente de IA");
      expect(r.avisos).toContain("modelo_de_descricao_vazio");
    });
    it("ia: o resumo da IA (aparado) vale", () => {
      const t = { ...tipoPadrao, descricaoModo: "ia" as const };
      expect(textosDoEvento({ ...base, tipo: t, descricaoDoPedido: "  degradê, primeira vez " }).descricao).toBe("degradê, primeira vez");
    });
    it("ia sem resumo: rede de segurança, o bloco do sistema", () => {
      const t = { ...tipoPadrao, descricaoModo: "ia" as const };
      expect(textosDoEvento({ ...base, tipo: t }).descricao).toBe("Serviço: Corte\nMarcado por: atendente de IA");
      expect(textosDoEvento({ ...base, tipo: t, descricaoDoPedido: "   " }).descricao).toBe("Serviço: Corte\nMarcado por: atendente de IA");
    });
    it("o teto de 2000 vale para o resumo da IA", () => {
      const t = { ...tipoPadrao, descricaoModo: "ia" as const };
      expect(textosDoEvento({ ...base, tipo: t, descricaoDoPedido: "z".repeat(5000) }).descricao).toHaveLength(2000);
    });
    it("o corte no teto do resumo da IA não deixa espaço na ponta", () => {
      const t = { ...tipoPadrao, descricaoModo: "ia" as const };
      // 1999 letras + espaço = o 2000º caractere; o resto já não cabe.
      const r = textosDoEvento({ ...base, tipo: t, descricaoDoPedido: "z".repeat(1999) + " fim do pedido" }).descricao;
      expect(r).toBe("z".repeat(1999));
      expect(r).not.toMatch(/\s$/);
    });

    describe("modo modelo com o modelo ausente: vale o padrão, e avisa", () => {
      const ausentes: Array<[string, string | null]> = [
        ["nulo", null],
        ["vazio", ""],
        ["só espaços e quebras de linha", "  \n \t "],
      ];
      for (const [nome, descricaoModelo] of ausentes) {
        it(`modelo ${nome}: a IA ou a integração recebe o bloco do sistema`, () => {
          const t = { ...tipoPadrao, descricaoModo: "modelo" as const, descricaoModelo };
          const r = textosDoEvento({ ...base, tipo: t });
          expect(r.descricao).toBe("Serviço: Corte\nMarcado por: atendente de IA");
          expect(r.avisos).toEqual(["modelo_de_descricao_vazio"]);
        });
        it(`modelo ${nome}: a pessoa que não digitou fica sem descrição (o padrão dela é nulo)`, () => {
          const t = { ...tipoPadrao, descricaoModo: "modelo" as const, descricaoModelo };
          const r = textosDoEvento({ ...base, ehPessoa: true, tipo: t });
          expect(r.descricao).toBeNull();
          expect(r.avisos).toEqual(["modelo_de_descricao_vazio"]);
        });
      }
    });
  });
});
