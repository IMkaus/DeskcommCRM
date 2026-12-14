import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import type * as Consulta from "@/lib/agenda/consulta";
import type { ResultadoDaConsulta } from "@/lib/agenda/consulta";
import type { Actor, HandlerCtx } from "@/lib/api/handlers/types";
import { LIMITE_DO_TITULO } from "@/lib/agenda/titulo-do-compromisso";

/**
 * O TÍTULO E A DESCRIÇÃO QUE CHEGAM À AGENDA SÃO DO SISTEMA, NÃO DO MODELO.
 *
 * O mesmo atendimento saiu "Corte" num dia e "Corte - Kayque" noutro, porque o título dependia do
 * que o modelo inventasse. Uma PESSOA que digita o título na tela continua mandando; o do modelo
 * nunca. As asserções são sobre a linha que o handler de fato INSERE em `calendar_appointments`
 * (não sobre o retorno), porque é ela que a agenda do barbeiro e o Google leem.
 *
 * A fake de banco é a mesma dos testes de marcação (`agenda-disputa-pelo-mesmo-horario`), com um
 * acréscimo: ela grava o que foi inserido e o que foi LIDO (tabela, colunas, filtros), para provar
 * que a leitura do contato continua presa à organização.
 */
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => true),
}));
vi.mock("@/lib/agenda/consulta", async (original) => {
  const real = await original<typeof Consulta>();
  return { ...real, horariosLivresDaOrg: vi.fn() };
});
// O aviso do modelo vazio sai por `logger.warn`; o teste o espia para provar o que ele leva — e o que NÃO leva.
vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const { horariosLivresDaOrg } = await import("@/lib/agenda/consulta");
const { logger } = await import("@/lib/logger");
const { marcarAgendamentoHandler } = await import("@/app/api/v1/agenda/agendamentos/_handler");

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const USUARIO = "bbbbbbbb-0000-4000-8000-00000000000b";
const TIPO = "cccccccc-0000-4000-8000-00000000000c";
const CONTATO = "dddddddd-0000-4000-8000-00000000000d";
const RUN_DA_IA = "eeeeeeee-0000-4000-8000-00000000000e";
const HORARIO = "2026-09-02T13:00:00.000Z";

type Linha = Record<string, unknown>;
type Leitura = { tabela: string; colunas: string; filtros: Array<[string, unknown]> };

const IA: Actor = { type: "ai_agent", id: RUN_DA_IA, role: "ai_operator" };
const PESSOA: Actor = { type: "user", id: USUARIO, role: "admin" };
const TOKEN: Actor = { type: "api_token", id: "ffffffff-0000-4000-8000-00000000000f", role: "admin" };
const AUTOMACAO: Actor = { type: "webhook_source", id: "automacao-1" };

/** O tipo "de fábrica": os campos do modelo (migrations 0660 e 0661) com o valor que um tipo antigo tem. */
const tipoDeFabrica: Linha = {
  id: TIPO, name: "Corte", is_active: true, duration_minutes: 30,
  default_owner_user_id: USUARIO, requires_confirmation: false,
  location_kind: "in_person", location_details: null,
  event_title_mode: "padrao", event_title_template: null,
  event_description_mode: "padrao", event_description_template: null,
};

let tipo: Linha;
let contato: Linha | null;
let inseridos: Linha[];
let leituras: Leitura[];

function coletaOk(inicioIso: string): ResultadoDaConsulta {
  const inicio = new Date(inicioIso);
  return {
    ok: true,
    slots: [{ inicio, fim: new Date(inicio.getTime() + 30 * 60_000) }],
    fusoDaRegra: "America/Sao_Paulo",
    publicouHorarios: true,
    fusoSuposto: false,
    fontesDefasadas: [],
    agendaExternaNuncaLida: false,
    googleCoberturaParcial: false,
  };
}

function cliente(): SupabaseClient {
  const leitura = (tabela: string, colunas: string) => {
    const registro: Leitura = { tabela, colunas, filtros: [] };
    leituras.push(registro);
    const cadeia: Record<string, unknown> = {};
    for (const m of ["neq", "in", "is", "not", "or", "gte", "lte", "lt", "gt", "order", "limit"]) {
      cadeia[m] = () => cadeia;
    }
    cadeia.eq = (coluna: string, valor: unknown) => {
      registro.filtros.push([coluna, valor]);
      return cadeia;
    };
    const dado = () =>
      tabela === "calendar_event_types" ? tipo : tabela === "contacts" ? contato : null;
    cadeia.maybeSingle = async () => ({ data: dado(), error: null });
    cadeia.single = async () => ({ data: dado(), error: null });
    cadeia.then = (r: (v: unknown) => unknown) =>
      r(tabela === "calendar_appointments" ? { data: [], error: null } : { data: dado(), error: null });
    return cadeia;
  };
  return {
    from: (tabela: string) => ({
      select: (colunas?: string) => leitura(tabela, colunas ?? ""),
      insert: (linha: Linha) => {
        if (tabela === "calendar_appointments") inseridos.push(linha);
        const resposta = {
          data: {
            id: "99999999-0000-4000-8000-000000000099", starts_at: HORARIO,
            ends_at: "2026-09-02T13:30:00.000Z", status: "confirmed",
            time_zone: "America/Sao_Paulo", revision: 1, meeting_state: null, meeting_url: null,
          },
          error: null,
        };
        return {
          select: () => ({ single: async () => resposta, maybeSingle: async () => resposta }),
          then: (r: (v: unknown) => unknown) => r(resposta),
        };
      },
    }),
    rpc: async () => ({ data: null, error: null }),
  } as unknown as SupabaseClient;
}

const ctxDe = (actor: Actor): HandlerCtx => ({ organization_id: ORG, actor, requestId: "req-1" });

/** A única linha que o handler inseriu em `calendar_appointments`. */
function linhaInserida(): Linha {
  expect(inseridos, "o compromisso nem chegou a ser inserido — a sonda está no caminho errado").toHaveLength(1);
  return inseridos[0]!;
}

beforeEach(() => {
  vi.clearAllMocks();
  tipo = tipoDeFabrica;
  contato = null;
  inseridos = [];
  leituras = [];
  vi.mocked(horariosLivresDaOrg).mockImplementation(async (_s, _o, args) =>
    coletaOk((args as { de: Date }).de.toISOString()),
  );
});

describe("o título que a IA manda é ignorado; o do sistema é Serviço - Cliente", () => {
  it("(a) IA com título do modelo e SEM contato: grava o nome do serviço, não o do modelo", async () => {
    await marcarAgendamentoHandler(cliente(), ctxDe(IA), {
      event_type_id: TIPO,
      starts_at: HORARIO,
      title: "Corte do Kayque às 10h (urgente!!)",
    });

    expect(linhaInserida().title).toBe("Corte");
  });

  it("(b) contato chamado Ana: grava 'Corte - Ana', mesmo com título do modelo no input", async () => {
    contato = { id: CONTATO, name: "Ana", display_name: null };

    await marcarAgendamentoHandler(cliente(), ctxDe(IA), {
      event_type_id: TIPO,
      starts_at: HORARIO,
      contact_id: CONTATO,
      title: "Qualquer coisa que o modelo inventou",
    });

    expect(linhaInserida().title).toBe("Corte - Ana");
  });

  it("(b2) sem `name`, o `display_name` (perfil do canal) serve de nome", async () => {
    contato = { id: CONTATO, name: null, display_name: "Ana Maria" };

    await marcarAgendamentoHandler(cliente(), ctxDe(IA), {
      event_type_id: TIPO,
      starts_at: HORARIO,
      contact_id: CONTATO,
    });

    expect(linhaInserida().title).toBe("Corte - Ana Maria");
  });

  for (const [rotulo, ficha] of [
    ["nome e display_name nulos", { id: CONTATO, name: null, display_name: null, phone_number: "+5531999990000" }],
    ["nome só com espaços", { id: CONTATO, name: "   ", display_name: "", phone_number: "+5531999990000" }],
    [
      "identificadores técnicos no lugar do nome",
      { id: CONTATO, name: "Contato 543134@lid", display_name: "5531999990000", phone_number: "+5531999990000" },
    ],
  ] as const) {
    it(`(c) contato SEM nome utilizável (${rotulo}): só o serviço — nunca 'Sem nome' nem telefone`, async () => {
      contato = { ...ficha };

      await marcarAgendamentoHandler(cliente(), ctxDe(IA), {
        event_type_id: TIPO,
        starts_at: HORARIO,
        contact_id: CONTATO,
      });

      const linha = linhaInserida();
      expect(linha.title).toBe("Corte");
      // A mesma régua vale para a descrição: sem nome, a linha do cliente nem aparece.
      expect(String(linha.description)).not.toContain("Cliente:");
      for (const proibido of ["Sem nome", "5531", "lid"]) {
        expect(String(linha.title)).not.toContain(proibido);
        expect(String(linha.description)).not.toContain(proibido);
      }
    });
  }
});

describe("quem NÃO tem nome para a agenda externa", () => {
  it("(c2) contato ANONIMIZADO (LGPD): título só com o serviço, e o rótulo anonimizado não vaza", async () => {
    contato = { id: CONTATO, name: "Cliente Anonimizado #7", display_name: "Ana", is_anonymized: true };

    await marcarAgendamentoHandler(cliente(), ctxDe(IA), {
      event_type_id: TIPO,
      starts_at: HORARIO,
      contact_id: CONTATO,
    });

    const linha = linhaInserida();
    expect(linha.title).toBe("Corte");
    expect(linha.description).toBe("Serviço: Corte\nMarcado por: atendente de IA");
    expect(JSON.stringify([linha.title, linha.description])).not.toMatch(/Anonimizado|Ana/);
  });

  for (const telefone of ["+55 31 99999-0000", "(31) 99999-0000", "55 31 999990000"]) {
    it(`(c3) telefone formatado gravado como nome ("${telefone}"): nunca vai para o título nem para a descrição`, async () => {
      contato = { id: CONTATO, name: telefone, display_name: null };

      await marcarAgendamentoHandler(cliente(), ctxDe(IA), {
        event_type_id: TIPO,
        starts_at: HORARIO,
        contact_id: CONTATO,
      });

      const linha = linhaInserida();
      expect(linha.title).toBe("Corte");
      expect(String(linha.description)).not.toContain("Cliente:");
      expect(JSON.stringify([linha.title, linha.description])).not.toMatch(/\d{4}/);
    });
  }

  it("(c4) telefone no `name` não esconde o `display_name` que é nome de verdade", async () => {
    contato = { id: CONTATO, name: "+55 31 99999-0000", display_name: "Ana" };

    await marcarAgendamentoHandler(cliente(), ctxDe(IA), {
      event_type_id: TIPO,
      starts_at: HORARIO,
      contact_id: CONTATO,
    });

    expect(linhaInserida().title).toBe("Corte - Ana");
  });

  it("(c5) nome gigante: o título gravado respeita o teto de 200 caracteres", async () => {
    contato = { id: CONTATO, name: "Maria ".repeat(80).trim(), display_name: null };

    await marcarAgendamentoHandler(cliente(), ctxDe(IA), {
      event_type_id: TIPO,
      starts_at: HORARIO,
      contact_id: CONTATO,
    });

    const titulo = String(linhaInserida().title);
    expect(titulo.length).toBeLessThanOrEqual(LIMITE_DO_TITULO);
    expect(titulo.startsWith("Corte - Maria")).toBe(true);
  });
});

describe("uma PESSOA que digita o título é respeitada", () => {
  it("(d3) título digitado vem aparado", async () => {
    await marcarAgendamentoHandler(cliente(), ctxDe(PESSOA), {
      event_type_id: TIPO,
      starts_at: HORARIO,
      title: "   Encaixe do dono   ",
    });

    expect(linhaInserida().title).toBe("Encaixe do dono");
  });

  for (const vazio of ["   ", "\t\n"]) {
    it(`(d4) título digitado só com espaços (${JSON.stringify(vazio)}) cai no do sistema, nunca vazio`, async () => {
      contato = { id: CONTATO, name: "Ana", display_name: null };

      await marcarAgendamentoHandler(cliente(), ctxDe(PESSOA), {
        event_type_id: TIPO,
        starts_at: HORARIO,
        contact_id: CONTATO,
        title: vazio,
      });

      expect(linhaInserida().title).toBe("Corte - Ana");
    });
  }

  it("(d) usuário com título digitado: o digitado vence o do sistema, com ou sem contato", async () => {
    contato = { id: CONTATO, name: "Ana", display_name: null };

    await marcarAgendamentoHandler(cliente(), ctxDe(PESSOA), {
      event_type_id: TIPO,
      starts_at: HORARIO,
      contact_id: CONTATO,
      title: "Corte especial da Ana",
    });
    expect(linhaInserida().title).toBe("Corte especial da Ana");

    inseridos = [];
    contato = null;
    await marcarAgendamentoHandler(cliente(), ctxDe(PESSOA), {
      event_type_id: TIPO,
      starts_at: HORARIO,
      title: "Encaixe do dono",
    });
    expect(linhaInserida().title).toBe("Encaixe do dono");
  });

  it("(d2) usuário que NÃO digitou título: o sistema monta 'Serviço - Cliente'", async () => {
    contato = { id: CONTATO, name: "Ana", display_name: null };

    await marcarAgendamentoHandler(cliente(), ctxDe(PESSOA), {
      event_type_id: TIPO,
      starts_at: HORARIO,
      contact_id: CONTATO,
    });

    expect(linhaInserida().title).toBe("Corte - Ana");
  });
});

describe("a descrição", () => {
  it("(e) IA sem `description`: o sistema escreve Serviço e 'Marcado por: atendente de IA', sem repetir o cliente", async () => {
    contato = { id: CONTATO, name: "Ana", display_name: null };

    await marcarAgendamentoHandler(cliente(), ctxDe(IA), {
      event_type_id: TIPO,
      starts_at: HORARIO,
      contact_id: CONTATO,
    });

    const descricao = String(linhaInserida().description);
    expect(descricao.startsWith("Serviço: Corte")).toBe(true);
    expect(descricao.endsWith("Marcado por: atendente de IA")).toBe(true);
    expect(descricao).toBe("Serviço: Corte\nMarcado por: atendente de IA");
    // O nome do cliente fica só no título.
    expect(descricao).not.toContain("Ana");
    expect(linhaInserida().title).toBe("Corte - Ana");
  });

  it("(e2) IA SEM contato: a descrição existe e não tem linha de cliente", async () => {
    await marcarAgendamentoHandler(cliente(), ctxDe(IA), { event_type_id: TIPO, starts_at: HORARIO });

    expect(linhaInserida().description).toBe("Serviço: Corte\nMarcado por: atendente de IA");
  });

  it("(e3) em tipo `padrao` a observação da IA é IGNORADA e vale o bloco do sistema", async () => {
    await marcarAgendamentoHandler(cliente(), ctxDe(IA), {
      event_type_id: TIPO,
      starts_at: HORARIO,
      description: "  Trazer exames  ",
    });

    expect(linhaInserida().description).toBe("Serviço: Corte\nMarcado por: atendente de IA");
  });

  it("(f) usuário sem `description`: continua nula — a pessoa que não escreveu observação não ganha uma", async () => {
    contato = { id: CONTATO, name: "Ana", display_name: null };

    await marcarAgendamentoHandler(cliente(), ctxDe(PESSOA), {
      event_type_id: TIPO,
      starts_at: HORARIO,
      contact_id: CONTATO,
    });

    expect(linhaInserida().description).toBeNull();
  });

  it("(g) token de servidor NÃO é a IA: a descrição diz 'sistema', não 'atendente de IA'", async () => {
    await marcarAgendamentoHandler(cliente(), ctxDe(TOKEN), { event_type_id: TIPO, starts_at: HORARIO });

    expect(linhaInserida().description).toBe("Serviço: Corte\nMarcado por: sistema");
  });

  it("(h) automação (webhook_source): ignora o título do pedido, e a descrição diz 'atendente de IA'", async () => {
    contato = { id: CONTATO, name: "Ana", display_name: null };

    await marcarAgendamentoHandler(cliente(), ctxDe(AUTOMACAO), {
      event_type_id: TIPO,
      starts_at: HORARIO,
      contact_id: CONTATO,
      title: "Título que a automação mandou",
    });

    const linha = linhaInserida();
    expect(linha.title).toBe("Corte - Ana");
    expect(linha.description).toBe("Serviço: Corte\nMarcado por: atendente de IA");
  });

  // Fixa a decisão do dono: o único título que vence é o de uma PESSOA na tela. Integração por
  // token, mesmo digitando, recebe o do sistema — e se um dia isso mudar, que seja de propósito.
  it("(i) token de servidor com título digitado no pedido: o título do sistema vence", async () => {
    contato = { id: CONTATO, name: "Ana", display_name: null };

    await marcarAgendamentoHandler(cliente(), ctxDe(TOKEN), {
      event_type_id: TIPO,
      starts_at: HORARIO,
      contact_id: CONTATO,
      title: "Título digitado pela integração",
    });

    expect(linhaInserida().title).toBe("Corte - Ana");
  });
});

describe("a leitura do contato para o nome continua presa à organização", () => {
  it("UMA leitura de contacts, filtrada por organization_id e pelo id pedido, pedindo os campos de nome", async () => {
    contato = { id: CONTATO, name: "Ana", display_name: null };

    await marcarAgendamentoHandler(cliente(), ctxDe(IA), {
      event_type_id: TIPO,
      starts_at: HORARIO,
      contact_id: CONTATO,
    });

    const doContato = leituras.filter((l) => l.tabela === "contacts");
    expect(doContato, "o nome do contato não pode custar uma segunda consulta").toHaveLength(1);
    expect(doContato[0]!.filtros).toContainEqual(["organization_id", ORG]);
    expect(doContato[0]!.filtros).toContainEqual(["id", CONTATO]);
    expect(doContato[0]!.colunas).toContain("name");
    expect(doContato[0]!.colunas).toContain("display_name");
    // Contato anonimizado (LGPD) não empresta o nome ao título.
    expect(doContato[0]!.colunas).toContain("is_anonymized");
  });

  it("sem `contact_id` nenhuma leitura de contacts acontece", async () => {
    await marcarAgendamentoHandler(cliente(), ctxDe(IA), { event_type_id: TIPO, starts_at: HORARIO });

    expect(leituras.filter((l) => l.tabela === "contacts")).toHaveLength(0);
  });

  it("contato que a organização não enxerga continua sendo 404, sem inserir nada", async () => {
    contato = null;

    await expect(
      marcarAgendamentoHandler(cliente(), ctxDe(IA), {
        event_type_id: TIPO,
        starts_at: HORARIO,
        contact_id: CONTATO,
      }),
    ).rejects.toMatchObject({ status: 404, code: "not_found" });
    expect(inseridos).toHaveLength(0);
  });
});

describe("o modelo do tipo manda no evento (migration 0660)", () => {
  const FONE = "5511900001234";
  const FONE_FORMATADO = "+5511900001234"; // `phoneForDisplay`: sem agrupamento
  const comModelo = (extra: Record<string, unknown>): Linha => ({ ...tipoDeFabrica, ...extra });
  const ana = (extra: Linha = {}): Linha => ({
    id: CONTATO, name: "Ana Souza", display_name: null, phone_number: FONE, ...extra,
  });
  const marcar = (actor: Actor, extra: Record<string, unknown> = {}) =>
    marcarAgendamentoHandler(cliente(), ctxDe(actor), {
      event_type_id: TIPO,
      starts_at: HORARIO,
      contact_id: CONTATO,
      ...extra,
    });
  /** Tudo o que o logger recebeu em `warn`, como texto: é o que o operador lê no servidor. */
  // Só os `warn` da AGENDA: o handler do original também passa por módulos que leem a instalação pela
  // rede (`lib/instalacao/molde-de-ia-servidor.ts`), e sem banco no teste eles avisam "fetch failed".
  // Esse ruído não é o assunto aqui; o que se mede é o que a agenda avisa.
  const avisosDaAgenda = () =>
    vi.mocked(logger.warn).mock.calls.filter(([mensagem]) => String(mensagem).startsWith("[agenda]"));
  const tudoQueFoiAvisado = () => JSON.stringify(avisosDaAgenda());
  /** Os contextos dos `warn` (o 2º argumento): é onde o aviso mora, para quem filtra o log por campo. */
  const contextosAvisados = () => avisosDaAgenda().map(([, contexto]) => contexto);
  /** As mensagens dos `warn` (o 1º argumento): texto fixo, sem o código do aviso nem dado do cliente. */
  const mensagensAvisadas = () => avisosDaAgenda().map(([mensagem]) => mensagem);

  it("(m1) título por modelo: '{{tipo}} · {{primeiro_nome}}'", async () => {
    tipo = comModelo({ event_title_mode: "modelo", event_title_template: "{{tipo}} · {{primeiro_nome}}" });
    contato = ana();

    await marcar(IA);

    expect(linhaInserida().title).toBe("Corte · Ana");
  });

  it("(m2) pessoa que digitou título: o digitado vence o modelo", async () => {
    tipo = comModelo({ event_title_mode: "modelo", event_title_template: "{{tipo}} · {{primeiro_nome}}" });
    contato = ana();

    await marcar(PESSOA, { title: "Retorno do João" });

    expect(linhaInserida().title).toBe("Retorno do João");
  });

  it("(m3) modelo que dá vazio (cliente sem nome) cai no padrão 'Corte' e loga o aviso, sem dado pessoal", async () => {
    tipo = comModelo({ event_title_mode: "modelo", event_title_template: "{{nome}}" });
    contato = ana({ name: null, display_name: null });

    await marcar(IA);

    expect(linhaInserida().title).toBe("Corte");
    const avisado = tudoQueFoiAvisado();
    // O contexto leva SÓ onde (organização e tipo) e o quê (o aviso, como campo): nada do cliente.
    expect(contextosAvisados()).toEqual([{ organization_id: ORG, event_type_id: TIPO, aviso: "modelo_de_titulo_vazio" }]);
    // O código do aviso é um campo, não parte da frase.
    expect(mensagensAvisadas().join(" ")).not.toContain("modelo_de_titulo_vazio");
    // Nem o telefone do cliente, nem o texto do modelo: só ONDE e O QUÊ.
    expect(avisado).not.toContain("5511900001234");
    expect(avisado).not.toContain("{{nome}}");
  });

  it("(m3b) modelo da descrição que dá vazio, com cliente de nome conhecido: o aviso não carrega o nome", async () => {
    tipo = comModelo({ event_description_mode: "modelo", event_description_template: "Tel: {{telefone}}" });
    contato = ana({ phone_number: null });

    await marcar(IA);

    expect(linhaInserida().description).toBe("Serviço: Corte\nMarcado por: atendente de IA");
    const avisado = tudoQueFoiAvisado();
    expect(contextosAvisados()).toEqual([{ organization_id: ORG, event_type_id: TIPO, aviso: "modelo_de_descricao_vazio" }]);
    expect(avisado).not.toContain("Ana");
    expect(avisado).not.toContain("Souza");
    expect(avisado).not.toContain("{{telefone}}");
  });

  it("(m4) contato anonimizado: {{nome}} e {{telefone}} vazios no título e na descrição", async () => {
    tipo = comModelo({
      event_title_mode: "modelo",
      event_title_template: "Corte - {{nome}}",
      event_description_mode: "modelo",
      event_description_template: "Tel: {{telefone}}",
    });
    contato = ana({ name: "Cliente Anonimizado #7", is_anonymized: true });

    await marcar(IA);

    const linha = linhaInserida();
    expect(linha.title).toBe("Corte");
    expect(linha.description).toBe("Serviço: Corte\nMarcado por: atendente de IA");
    expect(JSON.stringify([linha.title, linha.description])).not.toMatch(/Anonimizado|Ana|Souza|5511/);
    expect(contextosAvisados()).toEqual([{ organization_id: ORG, event_type_id: TIPO, aviso: "modelo_de_descricao_vazio" }]);
    expect(tudoQueFoiAvisado()).not.toMatch(/Anonimizado|Ana|Souza|5511/);
  });

  it("(m4b) pessoa que marcou sem digitar descrição, no modo modelo com o modelo vazio: descrição nula, e o aviso não promete um padrão", async () => {
    tipo = comModelo({ event_description_mode: "modelo", event_description_template: "   " });
    contato = ana();

    await marcar(PESSOA);

    expect(linhaInserida().description).toBeNull();
    expect(contextosAvisados()).toEqual([{ organization_id: ORG, event_type_id: TIPO, aviso: "modelo_de_descricao_vazio" }]);
    expect(mensagensAvisadas().join(" ")).not.toMatch(/padr[ãa]o do sistema/);
  });

  it("(m5) {{telefone}} só aparece se o dono o escreveu: o padrão nunca mostra o telefone", async () => {
    contato = ana();
    await marcar(IA);
    const padrao = linhaInserida();
    expect(padrao.title).toBe("Corte - Ana Souza");
    expect(JSON.stringify([padrao.title, padrao.description])).not.toMatch(/\d{4}/);

    inseridos = [];
    tipo = comModelo({ event_title_mode: "modelo", event_title_template: "{{tipo}} {{telefone}}" });
    await marcar(IA);
    expect(linhaInserida().title).toBe(`Corte ${FONE_FORMATADO}`);
  });

  it("(m6) descrição `modelo`: renderizada; a observação que a IA mandou é ignorada", async () => {
    tipo = comModelo({
      event_description_mode: "modelo",
      event_description_template: "Cliente: {{nome}}\nTel: {{telefone}}",
    });
    contato = ana();

    await marcar(IA, { description: "Observação inventada pelo modelo" });

    expect(linhaInserida().description).toBe(`Cliente: Ana Souza\nTel: ${FONE_FORMATADO}`);
  });

  it("(m7) descrição `ia`: o resumo da IA (aparado) vale; sem resumo, o bloco do sistema", async () => {
    tipo = comModelo({ event_description_mode: "ia" });
    contato = ana();

    await marcar(IA, { description: "  Quer retorno em 30 dias  " });
    expect(linhaInserida().description).toBe("Quer retorno em 30 dias");

    inseridos = [];
    await marcar(IA);
    expect(linhaInserida().description).toBe("Serviço: Corte\nMarcado por: atendente de IA");
  });

  it("(m8) pessoa em tipo `padrao` sem texto: descrição continua nula, e o texto dela, se vier, vale", async () => {
    contato = ana();

    await marcar(PESSOA);
    expect(linhaInserida().description).toBeNull();

    inseridos = [];
    await marcar(PESSOA, { description: "  Veio indicada  " });
    expect(linhaInserida().description).toBe("Veio indicada");
  });

  it("(m8b) pessoa em tipo `modelo`: o texto digitado vence; sem texto, vale o modelo", async () => {
    tipo = comModelo({ event_description_mode: "modelo", event_description_template: "Cliente: {{primeiro_nome}}" });
    contato = ana();

    await marcar(PESSOA, { description: "Texto da recepção" });
    expect(linhaInserida().description).toBe("Texto da recepção");

    inseridos = [];
    await marcar(PESSOA);
    expect(linhaInserida().description).toBe("Cliente: Ana");
  });

  it("(m9) a leitura do tipo traz as quatro colunas do modelo e a do contato pede phone_number, sem consulta nova", async () => {
    contato = ana();

    await marcar(IA);

    const doTipo = leituras.filter((l) => l.tabela === "calendar_event_types");
    expect(doTipo).toHaveLength(1);
    for (const coluna of ["event_title_mode", "event_title_template", "event_description_mode", "event_description_template"]) {
      expect(doTipo[0]!.colunas).toContain(coluna);
    }
    expect(doTipo[0]!.filtros).toContainEqual(["organization_id", ORG]);

    const doContato = leituras.filter((l) => l.tabela === "contacts");
    expect(doContato, "o telefone não pode custar uma segunda consulta").toHaveLength(1);
    expect(doContato[0]!.filtros).toContainEqual(["organization_id", ORG]);
    expect(doContato[0]!.filtros).toContainEqual(["id", CONTATO]);
    expect(doContato[0]!.colunas).toContain("phone_number");
  });

  // ── O título tem MODO (migration 0661): padrão, texto do dono ou "a IA escolhe". ──

  it("(t1) texto fixo, sem variável: o título é o mesmo para qualquer cliente", async () => {
    tipo = comModelo({ event_title_mode: "modelo", event_title_template: "Barbearia Seu Jota" });
    contato = ana();

    await marcar(IA);

    expect(linhaInserida().title).toBe("Barbearia Seu Jota");
    expect(contextosAvisados()).toEqual([]);
  });

  it("(t2) modo `ia`: o título que a IA escreveu vale, aparado e em uma linha", async () => {
    tipo = comModelo({ event_title_mode: "ia" });
    contato = ana();

    await marcar(IA, { title: "  Corte - Rian (filho do Kayque)  " });

    expect(linhaInserida().title).toBe("Corte - Rian (filho do Kayque)");
    expect(contextosAvisados()).toEqual([]);
  });

  it("(t3) modo `ia` sem título da IA: vale o padrão do sistema, e o aviso é só ONDE e O QUÊ", async () => {
    tipo = comModelo({ event_title_mode: "ia" });
    contato = ana();

    await marcar(IA);

    expect(linhaInserida().title).toBe("Corte - Ana Souza");
    expect(contextosAvisados()).toEqual([{ organization_id: ORG, event_type_id: TIPO, aviso: "titulo_da_ia_ausente" }]);
    const avisado = tudoQueFoiAvisado();
    expect(avisado).not.toContain("Ana");
    expect(avisado).not.toContain(FONE);
  });

  it("(t4) modo `ia`: o texto guardado do modelo não vale (o dono trocou de modo, o texto ficou)", async () => {
    tipo = comModelo({ event_title_mode: "ia", event_title_template: "Texto antigo" });
    contato = ana();

    await marcar(IA, { title: "Corte - Rian" });

    expect(linhaInserida().title).toBe("Corte - Rian");
  });

  it("(t5) modo `ia`: a pessoa que digitou o título vence a IA do tipo", async () => {
    tipo = comModelo({ event_title_mode: "ia" });
    contato = ana();

    await marcar(PESSOA, { title: "Retorno do João" });

    expect(linhaInserida().title).toBe("Retorno do João");
    expect(contextosAvisados()).toEqual([]);
  });

  it("(t6) o título que a IA manda é IGNORADO fora do modo `ia`: padrão e texto do dono continuam mandando", async () => {
    contato = ana();

    await marcar(IA, { title: "Título inventado pela IA" });
    expect(linhaInserida().title).toBe("Corte - Ana Souza");

    inseridos = [];
    tipo = comModelo({ event_title_mode: "modelo", event_title_template: "{{tipo}} · {{primeiro_nome}}" });
    await marcar(IA, { title: "Título inventado pela IA" });
    expect(linhaInserida().title).toBe("Corte · Ana");
  });

  it("(t7) modo `padrao` com um texto guardado de antes: o texto não vale", async () => {
    tipo = comModelo({ event_title_mode: "padrao", event_title_template: "{{tipo}} · {{primeiro_nome}}" });
    contato = ana();

    await marcar(IA);

    expect(linhaInserida().title).toBe("Corte - Ana Souza");
  });

  it("(t8) token de integração e automação também seguem o modo: título de fora só vale com o modo `ia`", async () => {
    contato = ana();

    for (const ator of [TOKEN, AUTOMACAO]) {
      inseridos = [];
      tipo = comModelo({ event_title_mode: "padrao" });
      await marcar(ator, { title: "Título de fora" });
      expect(linhaInserida().title, `${ator.type} em padrao`).toBe("Corte - Ana Souza");

      inseridos = [];
      tipo = comModelo({ event_title_mode: "ia" });
      await marcar(ator, { title: "Título de fora" });
      expect(linhaInserida().title, `${ator.type} em ia`).toBe("Título de fora");
    }
  });
});
