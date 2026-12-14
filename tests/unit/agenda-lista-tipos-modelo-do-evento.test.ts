import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { listaTiposDeAtendimento } from "@/lib/agenda/consulta";
import type * as Modelo from "@/lib/agenda/modelo-do-evento";

/**
 * O COLETOR LÊ AS TRÊS COLUNAS DO MODELO DO EVENTO (migration 0660) E NUNCA DEVOLVE LIXO.
 *
 * `listaTiposDeAtendimento` alimenta a rota de tipos (a lista que a tela de Configurações lê) e a
 * ferramenta da IA `crm_list_event_types`. O handler que marca NÃO passa por ele: lê a linha do tipo
 * por conta própria. Se o coletor passasse adiante um modo que o vocabulário não conhece, a prévia da
 * tela (`textosDoEvento`) e o `a_ia_resume_o_pedido` da ferramenta cairiam no ramo errado em silêncio;
 * se perdesse um `null`, a tela mostraria "undefined" num campo de texto.
 * O CHECK do banco torna o modo estranho impossível — a leitura continua sem confiar nisso.
 *
 * O vocabulário é o da constante `MODOS_DA_DESCRICAO_DO_EVENTO`, não uma lista copiada no coletor:
 * por isso este arquivo ACRESCENTA um modo à constante (o mock abaixo) e confere que o coletor o
 * aceita. Se alguém voltar a comparar com literais, o modo novo cai em `padrao` e o teste vermelha.
 */
vi.mock("@/lib/agenda/modelo-do-evento", async (original) => {
  const real = await original<typeof Modelo>();
  return { ...real, MODOS_DA_DESCRICAO_DO_EVENTO: [...real.MODOS_DA_DESCRICAO_DO_EVENTO, "modo_do_futuro"] as const };
});

type Linha = Record<string, unknown>;

/** Uma linha de `calendar_event_types` como o PostgREST a entrega: as colunas antigas mais as três da 0660. */
function linhaDoBanco(extra: Linha = {}): Linha {
  return {
    id: "11111111-0000-4000-8000-000000000001",
    name: "Corte",
    slug: "corte",
    description: null,
    category: "procedimento",
    duration_minutes: 30,
    location_kind: "in_person",
    location_details: null,
    requires_confirmation: false,
    is_active: true,
    default_owner_user_id: null,
    buffer_before_minutes: 0,
    buffer_after_minutes: 0,
    minimum_notice_minutes: 0,
    booking_window_days: 60,
    reminder_enabled: false,
    reminder_minutes_before: 1440,
    reminder_extra_offsets_minutes: [],
    reminder_body: null,
    reminder_bodies: {},
    default_price_cents: null,
    event_title_mode: "padrao",
    event_title_template: null,
    event_description_mode: "padrao",
    event_description_template: null,
    ...extra,
  };
}

/** Um client de mentira: a cadeia `from().select().eq().order()` que resolve para as linhas dadas. */
function clienteComLinhas(linhas: Linha[]): { client: SupabaseClient; colunasPedidas: () => string } {
  let colunas = "";
  let tabela = "";
  const consulta = {
    // ACUMULA: a leitura do original faz mais de um `select` (os profissionais do tipo vêm depois),
    // e guardar só o último mediria a consulta errada.
    select(c: string) {
      // Só a leitura dos TIPOS interessa aqui (a dos vínculos de prestador também passa por este client).
      if (tabela === "calendar_event_types") colunas += ` | ${c}`;
      return consulta;
    },
    eq: () => consulta,
    order: () => consulta,
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve({ data: linhas, error: null }).then(resolve, reject),
  };
  const client = {
    from: (t: string) => {
      tabela = t;
      return consulta;
    },
  } as unknown as SupabaseClient;
  return { client, colunasPedidas: () => colunas };
}

async function leTipo(extra: Linha) {
  const { client } = clienteComLinhas([linhaDoBanco(extra)]);
  const r = await listaTiposDeAtendimento(client, "org-1");
  if (!r.ok) throw new Error(`a leitura falhou: ${r.motivoParaOperador}`);
  const tipo = r.tipos[0];
  if (!tipo) throw new Error("nenhum tipo devolvido");
  return tipo;
}

describe("listaTiposDeAtendimento — as colunas do modelo do evento", () => {
  it("pede as colunas das migrations 0660 e 0661 ao banco", async () => {
    const { client, colunasPedidas } = clienteComLinhas([]);
    await listaTiposDeAtendimento(client, "org-1");
    for (const coluna of ["event_title_mode", "event_title_template", "event_description_mode", "event_description_template"]) {
      expect(colunasPedidas(), `a coluna ${coluna} não é lida`).toContain(coluna);
    }
  });

  it("devolve o que o dono escolheu: modelo de título, modo e modelo de descrição", async () => {
    const tipo = await leTipo({
      event_title_mode: "modelo",
      event_title_template: "{{tipo}} - {{primeiro_nome}}",
      event_description_mode: "modelo",
      event_description_template: "Serviço: {{tipo}}",
    });
    expect(tipo.tituloModo).toBe("modelo");
    expect(tipo.tituloModelo).toBe("{{tipo}} - {{primeiro_nome}}");
    expect(tipo.descricaoModo).toBe("modelo");
    expect(tipo.descricaoModelo).toBe("Serviço: {{tipo}}");
  });

  it("colunas nulas ou ausentes: modelos nulos e modo padrao (o tipo que nunca foi configurado)", async () => {
    const nulas = await leTipo({
      event_title_mode: null,
      event_title_template: null,
      event_description_mode: null,
      event_description_template: null,
    });
    expect([nulas.tituloModo, nulas.tituloModelo, nulas.descricaoModo, nulas.descricaoModelo]).toEqual([
      "padrao",
      null,
      "padrao",
      null,
    ]);

    const antiga: Linha = linhaDoBanco();
    delete antiga.event_title_mode;
    delete antiga.event_title_template;
    delete antiga.event_description_mode;
    delete antiga.event_description_template;
    const { client } = clienteComLinhas([antiga]);
    const r = await listaTiposDeAtendimento(client, "org-1");
    if (!r.ok) throw new Error("a leitura falhou");
    expect([
      r.tipos[0]?.tituloModo,
      r.tipos[0]?.tituloModelo,
      r.tipos[0]?.descricaoModo,
      r.tipos[0]?.descricaoModelo,
    ]).toEqual(["padrao", null, "padrao", null]);
  });

  it.each([
    ["texto que o vocabulário não conhece", "robo"],
    ["maiúscula (o vocabulário é exato)", "MODELO"],
    ["número", 1],
    ["string vazia", ""],
  ])("modo fora do vocabulário vira padrao e não lança: %s", async (_nome, modo) => {
    const tipo = await leTipo({ event_description_mode: modo });
    expect(tipo.descricaoModo).toBe("padrao");
  });

  it.each([
    ["texto que o vocabulário não conhece", "robo"],
    ["maiúscula (o vocabulário é exato)", "IA"],
    ["número", 1],
    ["string vazia", ""],
  ])("modo do TÍTULO fora do vocabulário vira padrao e não lança: %s", async (_nome, modo) => {
    const tipo = await leTipo({ event_title_mode: modo });
    expect(tipo.tituloModo).toBe("padrao");
  });

  it.each(["padrao", "modelo", "ia"] as const)("modo do título `%s` chega como está", async (modo) => {
    const tipo = await leTipo({ event_title_mode: modo });
    expect(tipo.tituloModo).toBe(modo);
  });

  it.each(["padrao", "modelo", "ia"])("modo do vocabulário passa como veio: %s", async (modo) => {
    expect((await leTipo({ event_description_mode: modo })).descricaoModo).toBe(modo);
  });

  it("o vocabulário é o da constante, não uma lista copiada: um modo acrescentado a ela é aceito", async () => {
    expect((await leTipo({ event_description_mode: "modo_do_futuro" })).descricaoModo).toBe("modo_do_futuro");
  });
});
