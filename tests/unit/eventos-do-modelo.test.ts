import { beforeEach, describe, expect, it, vi } from "vitest";

import { motivoLegivel } from "@/lib/channels/meta/aviso-do-modelo";
import { aplicarEventoDoModelo, MODELO_REENTREGAR } from "@/lib/channels/meta/eventos-do-modelo";
import { logger } from "@/lib/logger";
import { parseMetaWebhook, type TemplateEvent } from "@/lib/channels/meta/webhook";

/**
 * Os três eventos de MODELO que a Meta manda: situação, categoria e qualidade.
 * O banco é um dublê que aplica os filtros de verdade (`eq`, `in`, `neq`, `or` do
 * carimbo), porque é no filtro que moram os três defeitos possíveis aqui: evento
 * velho reescrevendo o novo, modelo homônimo de outra empresa, e aviso errado fechado.
 */

type Linha = Record<string, unknown>;

function banco(tabelas: Record<string, Linha[]>, opcoes: { falhar?: string } = {}) {
  const from = (tabela: string) => {
    const filtros: ((l: Linha) => boolean)[] = [];
    let patch: Linha | null = null;
    let novo: Linha | null = null;
    // O PostgREST não interpreta `in.(...)` com aspas dentro do valor: devolve erro.
    let filtroQuebrado = false;
    const executar = () => {
      if (opcoes.falhar === tabela) return { data: null, error: { message: "banco fora" } };
      if (filtroQuebrado) return { data: null, error: { message: "failed to parse filter (in)" } };
      const linhas = (tabelas[tabela] ??= []);
      if (novo) {
        linhas.push({ status: "open", ...novo });
        return { data: [novo], error: null };
      }
      const achadas = linhas.filter((l) => filtros.every((f) => f(l)));
      if (patch) for (const l of achadas) Object.assign(l, patch);
      return { data: achadas, error: null };
    };
    const q: Record<string, unknown> = {};
    Object.assign(q, {
      select: () => q,
      limit: () => q,
      update: (p: Linha) => ((patch = p), q),
      insert: (p: Linha) => ((novo = p), q),
      eq: (c: string, v: unknown) => (filtros.push((l) => l[c] === v), q),
      in: (c: string, v: unknown[]) => {
        if (v.some((x) => typeof x === "string" && x.includes('"'))) filtroQuebrado = true;
        filtros.push((l) => v.includes(l[c]));
        return q;
      },
      is: (c: string, v: unknown) => (filtros.push((l) => (l[c] ?? null) === v), q),
      or: (expressao: string) => {
        const [, iso] = /^status_event_at\.is\.null,status_event_at\.lte\.(.+)$/.exec(expressao) ?? [];
        if (!iso) throw new Error(`filtro inesperado: ${expressao}`);
        filtros.push((l) => l.status_event_at == null || String(l.status_event_at) <= iso);
        return q;
      },
      maybeSingle: async () => {
        const r = executar();
        return { data: r.data?.[0] ?? null, error: r.error };
      },
      then: (ok: (r: unknown) => unknown) => ok(executar()),
    });
    return q;
  };
  return { from } as never;
}

const ALVO = { organizationId: "org-1", wabaId: "WABA", channelSessionId: "sess-1" };

function modelo(extra: Linha = {}): Linha {
  return {
    id: "m1",
    organization_id: "org-1",
    waba_id: "WABA",
    name: "lembrete",
    language: "pt_BR",
    status: "PENDING",
    category: "UTILITY",
    status_event_at: null,
    quality_score: null,
    ...extra,
  };
}

/** Passa pelo parser de produção: o teste prova o fio, não um evento inventado. */
function evento(field: string, value: Linha, time?: number): TemplateEvent {
  const [e] = parseMetaWebhook({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA",
        ...(time === undefined ? {} : { time }),
        changes: [
          {
            field,
            value: { message_template_name: "lembrete", message_template_language: "pt_BR", ...value },
          },
        ],
      },
    ],
  });
  return e as TemplateEvent;
}

const T1 = 1_766_000_000;
let tabelas: Record<string, Linha[]>;
beforeEach(() => {
  tabelas = { meta_templates: [modelo()], agent_inbox_items: [] };
});
const linha = () => tabelas.meta_templates![0]!;
const avisos = () => tabelas.agent_inbox_items!;

describe("situação do modelo", () => {
  it("grava a hora do evento e ignora o que chega atrasado", async () => {
    await aplicarEventoDoModelo(
      banco(tabelas), ALVO, evento("message_template_status_update", { event: "PAUSED" }, T1),
    );
    expect(linha()).toMatchObject({ status: "PAUSED", status_event_at: new Date(T1 * 1000).toISOString() });

    const r = await aplicarEventoDoModelo(
      banco(tabelas), ALVO, evento("message_template_status_update", { event: "APPROVED" }, T1 - 60),
    );
    expect(linha().status).toBe("PAUSED");
    expect(r).toBe("modelo_nao_atualizado");
    expect(avisos()).toHaveLength(1);
  });

  it("evento sem hora aplica e não mexe no carimbo", async () => {
    linha().status_event_at = "2026-01-01T00:00:00.000Z";
    await aplicarEventoDoModelo(
      banco(tabelas), ALVO, evento("message_template_status_update", { event: "APPROVED" }),
    );
    expect(linha()).toMatchObject({ status: "APPROVED", status_event_at: "2026-01-01T00:00:00.000Z" });
  });

  it("homônimo de outra organização e de outra conta não é tocado", async () => {
    tabelas.meta_templates!.push(modelo({ id: "m2", organization_id: "org-2" }), modelo({ id: "m3", waba_id: "W2" }));
    await aplicarEventoDoModelo(
      banco(tabelas), ALVO, evento("message_template_status_update", { event: "APPROVED" }, T1),
    );
    expect(tabelas.meta_templates!.map((m) => m.status)).toEqual(["APPROVED", "PENDING", "PENDING"]);
  });

  it("aprovado fecha os avisos abertos DESTE modelo, e só dele", async () => {
    const aberto = (title: string, extra: Linha = {}): Linha => ({
      organization_id: "org-1", kind: "channel_template_review_direct", ref_kind: "channel_session",
      ref_id: "sess-1", status: "open", title, ...extra,
    });
    tabelas.agent_inbox_items = [
      aberto('Modelo "lembrete" (pt_BR): rejeitado'),
      aberto('Modelo "outro" (pt_BR): rejeitado'),
      aberto('Modelo "lembrete" (pt_BR): rejeitado', { ref_id: "sess-2" }),
    ];
    await aplicarEventoDoModelo(
      banco(tabelas), ALVO, evento("message_template_status_update", { event: "APPROVED" }, T1),
    );
    expect(avisos().map((a) => [a.title, a.ref_id, a.status])).toEqual([
      ['Modelo "lembrete" (pt_BR): rejeitado', "sess-1", "resolved"],
      ['Modelo "outro" (pt_BR): rejeitado', "sess-1", "open"],
      ['Modelo "lembrete" (pt_BR): rejeitado', "sess-2", "open"],
      ['Modelo "lembrete" (pt_BR): aprovado', "sess-1", "open"],
    ]);
  });

  it("aprovado em OUTRA categoria (a Meta faz isso) troca a categoria e avisa", async () => {
    await aplicarEventoDoModelo(
      banco(tabelas), ALVO,
      evento("message_template_status_update", { event: "APPROVED", message_template_category: "MARKETING" }, T1),
    );
    expect(linha()).toMatchObject({ status: "APPROVED", category: "MARKETING", previous_category: "UTILITY" });
    expect(avisos().map((a) => a.title)).toContain('Modelo "lembrete" (pt_BR): categoria mudou para Marketing');
  });

  it("a recomendação da recusa vai para o espelho junto do código", async () => {
    await aplicarEventoDoModelo(
      banco(tabelas), ALVO,
      evento("message_template_status_update", {
        event: "REJECTED",
        reason: "INVALID_FORMAT",
        rejection_info: { reason: "Placeholder at the end", recommendation: "Add text after it" },
      }, T1),
    );
    expect(linha().rejected_reason).toBe("INVALID_FORMAT: Placeholder at the end. Add text after it");
    // Na Central, só português: o código antes dos dois-pontos continua sendo traduzido.
    expect(avisos()[0]!.body).toContain("O formato não segue");
    expect(avisos()[0]!.body).not.toContain("Placeholder");
  });

  it("segunda recusa com outro motivo atualiza o aviso aberto, sem abrir outro", async () => {
    await aplicarEventoDoModelo(
      banco(tabelas), ALVO, evento("message_template_status_update", { event: "REJECTED", reason: "INVALID_FORMAT" }, T1),
    );
    await aplicarEventoDoModelo(
      banco(tabelas), ALVO,
      evento("message_template_status_update", { event: "REJECTED", reason: "INCORRECT_CATEGORY" }, T1 + 60),
    );
    expect(avisos()).toHaveLength(1);
    expect(avisos()[0]!.body).toContain(motivoLegivel("INCORRECT_CATEGORY")!);
    expect(avisos()[0]!.body).not.toContain(motivoLegivel("INVALID_FORMAT")!);
  });

  it("sinalizado avisa sem tirar o modelo do ar; desarquivado volta a valer", async () => {
    linha().status = "APPROVED";
    await aplicarEventoDoModelo(
      banco(tabelas), ALVO, evento("message_template_status_update", { event: "FLAGGED" }, T1),
    );
    expect(linha().status).toBe("APPROVED");
    expect(avisos()[0]).toMatchObject({ severity: "warn" });

    linha().status = "ARCHIVED";
    await aplicarEventoDoModelo(
      banco(tabelas), ALVO, evento("message_template_status_update", { event: "UNARCHIVED" }, T1 + 1),
    );
    expect(linha().status).toBe("APPROVED");
  });
});

describe("categoria", () => {
  it("mudança feita troca a categoria, guarda a anterior e avisa", async () => {
    await aplicarEventoDoModelo(
      banco(tabelas), ALVO,
      evento("template_category_update", { previous_category: "UTILITY", new_category: "MARKETING" }, T1),
    );
    expect(linha()).toMatchObject({ category: "MARKETING", previous_category: "UTILITY" });
    expect(linha().category_changed_at).toBeTruthy();
    expect(avisos()[0]!.body).toContain("de Utilidade para Marketing");
  });

  it("aviso prévio NÃO troca a categoria — só avisa que vai mudar", async () => {
    await aplicarEventoDoModelo(
      banco(tabelas), ALVO,
      evento("template_category_update", { correct_category: "MARKETING", new_category: "UTILITY" }, T1),
    );
    expect(linha().category).toBe("UTILITY");
    expect(linha()).not.toHaveProperty("previous_category");
    expect(avisos()[0]!.title).toContain("categoria vai mudar para Marketing");
  });

  it("reentrega da mesma mudança não repete aviso nem apaga a categoria anterior", async () => {
    const e = evento("template_category_update", { previous_category: "UTILITY", new_category: "MARKETING" }, T1);
    await aplicarEventoDoModelo(banco(tabelas), ALVO, e);
    await aplicarEventoDoModelo(banco(tabelas), ALVO, e);
    expect(linha().previous_category).toBe("UTILITY");
    expect(avisos()).toHaveLength(1);
  });
});

describe("qualidade", () => {
  it("grava a nota nova, sem aviso", async () => {
    const r = await aplicarEventoDoModelo(
      banco(tabelas), ALVO,
      evento("message_template_quality_update", { previous_quality_score: "GREEN", new_quality_score: "RED" }, T1),
    );
    expect(linha().quality_score).toBe("RED");
    expect(avisos()).toHaveLength(0);
    expect(r).toBe("modelo:qualidade");
  });
});

it("banco fora pede reentrega em vez de 'tudo certo'", async () => {
  for (const e of [
    evento("message_template_status_update", { event: "APPROVED" }, T1),
    evento("template_category_update", { previous_category: "UTILITY", new_category: "MARKETING" }, T1),
    evento("message_template_quality_update", { new_quality_score: "RED" }, T1),
  ]) {
    const r = await aplicarEventoDoModelo(banco(tabelas, { falhar: "meta_templates" }), ALVO, e);
    expect(r).toBe(MODELO_REENTREGAR);
  }
});

describe("modelo fora do espelho", () => {
  it("situação de modelo que o espelho não tem deixa rastro e não avisa", async () => {
    const aviso = vi.spyOn(logger, "warn");
    tabelas.meta_templates = [];
    const r = await aplicarEventoDoModelo(
      banco(tabelas), ALVO, evento("message_template_status_update", { event: "REJECTED" }, T1),
    );
    expect(r).toBe("modelo_fora_do_espelho");
    expect(avisos()).toHaveLength(0);
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("fora do espelho"), expect.anything());
    aviso.mockRestore();
  });

  it("aviso prévio de categoria de modelo que o espelho não tem não abre aviso", async () => {
    tabelas.meta_templates = [];
    const r = await aplicarEventoDoModelo(
      banco(tabelas), ALVO,
      evento("template_category_update", { correct_category: "MARKETING", new_category: "UTILITY" }, T1),
    );
    expect(r).toBe("modelo_fora_do_espelho");
    expect(avisos()).toHaveLength(0);
  });

  it("linha de outro canal (parceiro) com o mesmo nome não é tocada", async () => {
    linha().channel_session_id = "sessao-de-parceiro";
    const r = await aplicarEventoDoModelo(
      banco(tabelas), ALVO, evento("message_template_status_update", { event: "APPROVED" }, T1),
    );
    expect(linha().status).toBe("PENDING");
    expect(r).toBe("modelo_fora_do_espelho");
  });
});

describe("situação que o produto não conhece", () => {
  it("não vai crua para a coluna, e deixa rastro", async () => {
    const erro = vi.spyOn(logger, "warn");
    const r = await aplicarEventoDoModelo(
      banco(tabelas), ALVO, evento("message_template_status_update", { event: "SOMETHING_NEW" }, T1),
    );
    expect(linha().status).toBe("PENDING");
    expect(erro).toHaveBeenCalledWith(expect.stringContaining("situação desconhecida"), expect.anything());
    expect(r).not.toBe(MODELO_REENTREGAR);
    erro.mockRestore();
  });

  it("evento sem situação não grava UNKNOWN", async () => {
    await aplicarEventoDoModelo(banco(tabelas), ALVO, evento("message_template_status_update", {}, T1));
    expect(linha().status).toBe("PENDING");
  });

  it("restabelecido volta a valer", async () => {
    linha().status = "DISABLED";
    await aplicarEventoDoModelo(
      banco(tabelas), ALVO, evento("message_template_status_update", { event: "REINSTATED" }, T1),
    );
    expect(linha().status).toBe("APPROVED");
  });
});
