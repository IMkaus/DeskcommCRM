import { describe, expect, it } from "vitest";

import {
  descricaoDoCompromisso,
  LIMITE_DO_TITULO,
  nomeDoClienteParaOTitulo,
  tituloDoCompromisso,
  tituloSemOCliente,
} from "@/lib/agenda/titulo-do-compromisso";

/**
 * O TÍTULO DO EVENTO É DO SISTEMA, NÃO DO MODELO.
 *
 * O mesmo atendimento saiu "Corte" num dia e "Corte - Kayque" noutro, porque o título dependia
 * do que o modelo escolhesse. O que vai para a agenda do barbeiro (e para o Google) é montado
 * por uma função só.
 */
describe("tituloDoCompromisso", () => {
  it("Serviço - Cliente", () => {
    expect(tituloDoCompromisso({ servico: "Corte", cliente: "Kayque" })).toBe("Corte - Kayque");
  });

  it("com profissional, ele vem entre parênteses (fase 2)", () => {
    expect(tituloDoCompromisso({ servico: "Corte", cliente: "Kayque", profissional: "João" })).toBe("Corte - Kayque (João)");
  });

  it("contato SEM nome utilizável: só o serviço, nunca 'Sem nome' nem telefone", () => {
    expect(tituloDoCompromisso({ servico: "Corte", cliente: null })).toBe("Corte");
    expect(tituloDoCompromisso({ servico: "Corte", cliente: "   " })).toBe("Corte");
  });

  it("apara espaços do nome", () => {
    expect(tituloDoCompromisso({ servico: "Corte + Barba", cliente: "  Ana  " })).toBe("Corte + Barba - Ana");
  });
});

describe("descricaoDoCompromisso", () => {
  it("lista serviço e quem marcou; o nome do cliente fica só no título", () => {
    expect(descricaoDoCompromisso({ servico: "Corte", cliente: "Kayque", marcadoPor: "ia" })).toBe(
      "Serviço: Corte\nMarcado por: atendente de IA",
    );
  });

  it("com ou sem cliente nomeado a descrição é a mesma: ele nunca entra nela", () => {
    const sem = descricaoDoCompromisso({ servico: "Corte", cliente: null, marcadoPor: "equipe" });
    const com = descricaoDoCompromisso({ servico: "Corte", cliente: "Kayque", marcadoPor: "equipe" });
    expect(sem).toBe("Serviço: Corte\nMarcado por: equipe");
    expect(com).toBe(sem);
  });

  it("o profissional continua na descrição", () => {
    expect(
      descricaoDoCompromisso({ servico: "Corte", cliente: "Kayque", profissional: "João", marcadoPor: "ia" }),
    ).toBe("Serviço: Corte\nProfissional: João\nMarcado por: atendente de IA");
  });
});

/**
 * O TÍTULO TEM TETO, porque o limite do campo é 200 e o Google não pode receber um título maior.
 * A parte que cede é a do CLIENTE: o serviço é o que identifica o atendimento.
 */
describe("tituloDoCompromisso: o teto de 200 caracteres", () => {
  it("nome enorme: o título inteiro cabe no teto, o serviço fica inteiro e o corte é marcado", () => {
    const nomeEnorme = "Maria ".repeat(80).trim(); // ~480 caracteres
    const titulo = tituloDoCompromisso({ servico: "Corte", cliente: nomeEnorme });

    expect(titulo.length).toBeLessThanOrEqual(LIMITE_DO_TITULO);
    expect(titulo.startsWith("Corte - Maria Maria")).toBe(true);
    expect(titulo.endsWith("…")).toBe(true);
  });

  it("com profissional, o parêntese do profissional sobrevive ao corte", () => {
    const titulo = tituloDoCompromisso({ servico: "Corte", cliente: "X".repeat(400), profissional: "João" });

    expect(titulo.length).toBeLessThanOrEqual(LIMITE_DO_TITULO);
    expect(titulo.endsWith("…")).toBe(false);
    expect(titulo.endsWith(" (João)")).toBe(true);
  });

  it("nome que cabe no teto não é tocado, nem no limite exato", () => {
    const cabe = LIMITE_DO_TITULO - "Corte - ".length;
    const exato = tituloDoCompromisso({ servico: "Corte", cliente: "A".repeat(cabe) });
    expect(exato.length).toBe(LIMITE_DO_TITULO);
    expect(exato.endsWith("…")).toBe(false);

    const umAMais = tituloDoCompromisso({ servico: "Corte", cliente: "A".repeat(cabe + 1) });
    expect(umAMais.length).toBeLessThanOrEqual(LIMITE_DO_TITULO);
    expect(umAMais.endsWith("…")).toBe(true);
  });

  it("não parte um emoji ao meio ao cortar", () => {
    const titulo = tituloDoCompromisso({ servico: "Corte", cliente: "😀".repeat(200) });

    expect(titulo.length).toBeLessThanOrEqual(LIMITE_DO_TITULO);
    // Um par substituto partido apareceria como unidade solta de 0xD800–0xDFFF.
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(titulo)).toBe(false);
  });

  it("serviço sozinho já maior que o teto: o teto vale mesmo assim", () => {
    expect(tituloDoCompromisso({ servico: "S".repeat(300), cliente: "Ana" }).length).toBeLessThanOrEqual(
      LIMITE_DO_TITULO,
    );
  });
});

/**
 * QUEM É "SEM NOME" PARA O TÍTULO. O título viaja para uma agenda externa e para o WhatsApp do
 * cliente: nunca telefone, nunca identificador, nunca o rótulo de um contato anonimizado.
 */
describe("nomeDoClienteParaOTitulo", () => {
  it("nome de gente passa; `name` vem antes de `display_name`", () => {
    expect(nomeDoClienteParaOTitulo({ name: "Ana", display_name: "Aninha WhatsApp" })).toBe("Ana");
    expect(nomeDoClienteParaOTitulo({ name: null, display_name: "Aninha" })).toBe("Aninha");
  });

  it("contato nulo ou sem nada: sem nome", () => {
    expect(nomeDoClienteParaOTitulo(null)).toBeNull();
    expect(nomeDoClienteParaOTitulo(undefined)).toBeNull();
    expect(nomeDoClienteParaOTitulo({ name: null, display_name: null })).toBeNull();
  });

  it("contato ANONIMIZADO não tem nome, mesmo com o rótulo 'Cliente Anonimizado #N' gravado", () => {
    expect(
      nomeDoClienteParaOTitulo({ name: "Cliente Anonimizado #7", display_name: "Ana", is_anonymized: true }),
    ).toBeNull();
    // controle: o mesmo contato, não anonimizado, tem nome.
    expect(
      nomeDoClienteParaOTitulo({ name: "Cliente Anonimizado #7", display_name: "Ana", is_anonymized: false }),
    ).toBe("Cliente Anonimizado #7");
  });

  for (const telefone of [
    "+55 31 99999-0000",
    "(31) 99999-0000",
    "55 31 999990000",
    "+5531999990000",
    "31 9999-0000",
    "031.99999.0000",
  ]) {
    it(`telefone formatado gravado como nome ("${telefone}") não é nome`, () => {
      expect(nomeDoClienteParaOTitulo({ name: telefone, display_name: null })).toBeNull();
      expect(nomeDoClienteParaOTitulo({ name: null, display_name: telefone })).toBeNull();
    });
  }

  it("telefone no `name` não esconde um `display_name` que é nome de verdade", () => {
    expect(nomeDoClienteParaOTitulo({ name: "+55 31 99999-0000", display_name: "Ana" })).toBe("Ana");
  });

  it("nome com poucos dígitos não é confundido com telefone", () => {
    expect(nomeDoClienteParaOTitulo({ name: "Sala 2", display_name: null })).toBe("Sala 2");
    expect(nomeDoClienteParaOTitulo({ name: "Ana 2º andar", display_name: null })).toBe("Ana 2º andar");
    expect(nomeDoClienteParaOTitulo({ name: "João 12-34", display_name: null })).toBe("João 12-34");
  });

  it("identificador técnico continua sendo recusado", () => {
    expect(nomeDoClienteParaOTitulo({ name: "Contato 543134@lid", display_name: null })).toBeNull();
  });
});

/**
 * O LEMBRETE FALA DO SERVIÇO, NÃO REPETE O CLIENTE. A mensagem já começa com "Oi, Ana!"; com o
 * título "Corte - Ana" ela diria "...seu compromisso: Corte - Ana, quinta-feira...". Tira só o
 * sufixo que o SISTEMA pôs; título digitado por uma pessoa não é mexido.
 */
describe("tituloSemOCliente", () => {
  it("tira o sufixo ' - <cliente>' que o sistema pôs", () => {
    expect(tituloSemOCliente("Corte - Ana", "Ana")).toBe("Corte");
    expect(tituloSemOCliente("Corte + Barba - Ana Maria", "Ana Maria")).toBe("Corte + Barba");
  });

  it("é o inverso de tituloDoCompromisso", () => {
    for (const servico of ["Corte", "Corte - Barba", "Limpeza de pele (retorno)"]) {
      for (const cliente of ["Ana", "Ana - Silva", "João D'Ávila"]) {
        expect(tituloSemOCliente(tituloDoCompromisso({ servico, cliente }), cliente)).toBe(servico);
      }
    }
  });

  it("título digitado por uma pessoa fica como está", () => {
    expect(tituloSemOCliente("Corte especial da Ana", "Ana")).toBe("Corte especial da Ana");
    expect(tituloSemOCliente("Aniversário da Ana", "Ana")).toBe("Aniversário da Ana");
    expect(tituloSemOCliente("Corte - sem o nome", "Ana")).toBe("Corte - sem o nome");
  });

  it("não corta um nome MAIOR que termina igual ('Ana Maria' não perde 'Maria')", () => {
    expect(tituloSemOCliente("Corte - Ana Maria", "Maria")).toBe("Corte - Ana Maria");
  });

  it("sem nome do contato, o título volta como veio", () => {
    expect(tituloSemOCliente("Corte - Ana", null)).toBe("Corte - Ana");
    expect(tituloSemOCliente("Corte - Ana", undefined)).toBe("Corte - Ana");
    expect(tituloSemOCliente("Corte - Ana", "   ")).toBe("Corte - Ana");
  });

  it("não diferencia maiúsculas nem espaços nas pontas", () => {
    expect(tituloSemOCliente("Corte - ANA", "ana")).toBe("Corte");
    expect(tituloSemOCliente("Corte - Ana  ", "  Ana ")).toBe("Corte");
  });

  it("nome com caracteres de regex é comparado como TEXTO, não como padrão", () => {
    expect(tituloSemOCliente("Corte - Ana (VIP) [1] .*+?", "Ana (VIP) [1] .*+?")).toBe("Corte");
    // Se o nome virasse padrão, ".*" casaria com qualquer coisa: este título NÃO termina com o nome.
    expect(tituloSemOCliente("Corte - Qualquer coisa", ".*")).toBe("Corte - Qualquer coisa");
    expect(tituloSemOCliente("Corte - Ana", "(")).toBe("Corte - Ana");
  });

  it("título que é só o sufixo não vira título vazio", () => {
    expect(tituloSemOCliente(" - Ana", "Ana")).toBe(" - Ana");
    expect(tituloSemOCliente("Ana", "Ana")).toBe("Ana");
  });

  it("título cortado pelo teto (nome enorme) também perde o pedaço do cliente", () => {
    const cliente = "Maria ".repeat(80).trim();
    const titulo = tituloDoCompromisso({ servico: "Corte", cliente });

    expect(titulo.endsWith("…")).toBe(true);
    expect(tituloSemOCliente(titulo, cliente)).toBe("Corte");
  });
});
