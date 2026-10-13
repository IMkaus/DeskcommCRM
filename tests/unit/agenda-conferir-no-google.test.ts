import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import { GoogleHttpError } from "@/lib/agenda/google/transport";

/**
 * A CONFERÊNCIA AO VIVO NO GOOGLE: um instante antes de gravar, pergunta se o intervalo está livre.
 *
 * Fecha o ponto cego de até 15 minutos da cópia local (o barbeiro bota "dentista 15h" direto no
 * Google e a sincronização ainda não passou). Falha ABERTA por decisão do dono do produto: se o
 * Google não responde em 2,5 s, a marcação segue. Perder o cliente por um soluço do Google é pior
 * que o risco que a cópia local já cobre.
 *
 * ⚠️ O banco daqui HONRA os filtros e REGISTRA quais foram pedidos. O cliente de produção é
 * service-role e a RLS não vale: o único isolamento entre organizações (e entre donos) é o
 * `.eq(...)` explícito. Um stub que ignora os argumentos deixa apagar qualquer `.eq` com a suíte
 * verde — e é exatamente a lógica que não pode regredir em silêncio.
 */
vi.mock("@/lib/agenda/google/sync-executor", () => ({
  tokenForConnection: vi.fn(async () => "token-de-teste"),
}));

const { conferirIntervaloNoGoogle } = await import("@/lib/agenda/google/livre-no-google");
const { tokenForConnection } = await import("@/lib/agenda/google/sync-executor");

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const OUTRA_ORG = "aaaaaaaa-0000-4000-8000-0000000000ff";
const DONO = "bbbbbbbb-0000-4000-8000-00000000000b";
const OUTRO_DONO = "bbbbbbbb-0000-4000-8000-0000000000ff";
const DE = new Date("2030-01-15T13:00:00.000Z");
const ATE = new Date("2030-01-15T13:30:00.000Z");
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

const CAL_A = "cal-a@group.calendar.google.com";

type Linha = Record<string, unknown>;
type Filtro = [coluna: string, valor: unknown];
type Consulta = { tabela: string; filtros: Filtro[] };

let conexoes: Linha[];
let calendarios: Linha[];
let consultas: Consulta[];
let erroDeLeitura: Record<string, boolean>;

const conexao = (id: string, extras: Linha = {}): Linha => ({
  id, organization_id: ORG, user_id: DONO, status: "healthy", ...extras,
});
const calendario = (externalId: string, extras: Linha = {}): Linha => ({
  connection_id: "conn-1", organization_id: ORG, external_calendar_id: externalId,
  counts_for_conflicts: true, available: true, ...extras,
});

/** Linhas que NÃO podem chegar ao Google: cada uma é barrada por UM filtro específico. */
const conexoesDistratoras = (): Linha[] => [
  conexao("conn-outra-org", { organization_id: OUTRA_ORG }),
  conexao("conn-outro-dono", { user_id: OUTRO_DONO }),
  conexao("conn-quebrada", { status: "needs_reauth" }),
];
const calendariosDistratores = (): Linha[] => [
  calendario("cal-que-nao-conta-como-conflito", { counts_for_conflicts: false }),
  calendario("cal-indisponivel", { available: false }),
  calendario("cal-de-outra-org", { organization_id: OUTRA_ORG }),
  calendario("cal-de-outra-conexao", { connection_id: "conn-outra-conexao" }),
  // Marcado com a ORG certa de propósito: se o filtro de organização das CONEXÕES cair, a conexão
  // alheia volta e este calendário seria perguntado ao Google — cada `.eq` é pego por si só.
  calendario("cal-da-conn-outra-org", { connection_id: "conn-outra-org" }),
  calendario("cal-da-conn-outro-dono", { connection_id: "conn-outro-dono" }),
  calendario("cal-da-conn-quebrada", { connection_id: "conn-quebrada" }),
];

function banco(): SupabaseClient {
  const tabela = (nome: string) => {
    const consulta: Consulta = { tabela: nome, filtros: [] };
    consultas.push(consulta);
    const cadeia: Record<string, unknown> = {};
    cadeia.select = () => cadeia;
    cadeia.eq = (coluna: string, valor: unknown) => {
      consulta.filtros.push([coluna, valor]);
      return cadeia;
    };
    cadeia.then = (r: (v: unknown) => unknown) => {
      if (erroDeLeitura[nome]) return r({ data: null, error: { message: "o banco caiu", code: "57P01" } });
      const origem = nome === "calendar_connections" ? conexoes : calendarios;
      const linhas = origem.filter((l) => consulta.filtros.every(([coluna, valor]) => l[coluna] === valor));
      return r({ data: linhas, error: null });
    };
    return cadeia;
  };
  return { from: tabela } as unknown as SupabaseClient;
}

const filtrosDe = (nomeDaTabela: string): Filtro[][] =>
  consultas
    .filter((c) => c.tabela === nomeDaTabela)
    .map((c) => [...c.filtros].sort((a, b) => a[0].localeCompare(b[0])));

function resposta(corpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });
}

/** O Google respondendo "livre" para QUALQUER calendário que lhe perguntarem. */
const todosLivres = () =>
  vi.fn(async (_url: string, init?: RequestInit) => {
    const { items } = JSON.parse(String(init?.body)) as { items: Array<{ id: string }> };
    return resposta({ calendars: Object.fromEntries(items.map((i) => [i.id, { busy: [] }])) });
  });

const idsPerguntados = (chamada: unknown): string[] => {
  const [, init] = chamada as [string, RequestInit];
  return (JSON.parse(String(init.body)) as { items: Array<{ id: string }> }).items.map((i) => i.id);
};

const args = (transport: typeof fetch) => ({
  admin: banco(), organizationId: ORG, ownerUserId: DONO, de: DE, ate: ATE, transport,
});

beforeEach(() => {
  vi.clearAllMocks();
  conexoes = [conexao("conn-1"), ...conexoesDistratoras()];
  calendarios = [calendario(CAL_A), ...calendariosDistratores()];
  consultas = [];
  erroDeLeitura = {};
});

describe("conferirIntervaloNoGoogle", () => {
  it("o Google devolve ocupado no intervalo: 'ocupado'", async () => {
    const transport = vi.fn(async () =>
      resposta({ calendars: { [CAL_A]: { busy: [{ start: DE.toISOString(), end: ATE.toISOString() }] } } }),
    );
    await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({ resultado: "ocupado" });
  });

  it("pergunta só os calendários que contam como conflito, com a janela exata", async () => {
    const transport = todosLivres();
    await conferirIntervaloNoGoogle(args(transport as never));
    expect(transport).toHaveBeenCalledTimes(1);
    const [url, init] = transport.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://www.googleapis.com/calendar/v3/freeBusy");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      timeMin: DE.toISOString(),
      timeMax: ATE.toISOString(),
      items: [{ id: CAL_A }],
    });
  });

  it("nada ocupado: 'livre'", async () => {
    await expect(conferirIntervaloNoGoogle(args(todosLivres() as never))).resolves.toEqual({ resultado: "livre" });
  });

  it("sem conexão do Google, não há o que conferir: 'livre', e nem pergunta ao Google", async () => {
    conexoes = [];
    const transport = vi.fn();
    await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({ resultado: "livre" });
    expect(transport).not.toHaveBeenCalled();
  });

  it("conexão sem calendário que conte como conflito: 'livre', e nem pergunta ao Google", async () => {
    calendarios = calendariosDistratores();
    const transport = vi.fn();
    await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({ resultado: "livre" });
    expect(transport).not.toHaveBeenCalled();
  });

  // ─── O ISOLAMENTO: service-role não tem RLS, então cada `.eq` é a única cerca ───
  describe("isolamento entre organizações, donos e calendários", () => {
    it("a consulta das conexões filtra organização, dono e saúde — nem mais, nem menos", async () => {
      await conferirIntervaloNoGoogle(args(todosLivres() as never));
      expect(filtrosDe("calendar_connections")).toEqual([
        [["organization_id", ORG], ["status", "healthy"], ["user_id", DONO]],
      ]);
    });

    it("a consulta dos calendários filtra organização, conexão, 'conta como conflito' e 'disponível'", async () => {
      await conferirIntervaloNoGoogle(args(todosLivres() as never));
      expect(filtrosDe("calendar_connection_calendars")).toEqual([
        [["available", true], ["connection_id", "conn-1"], ["counts_for_conflicts", true], ["organization_id", ORG]],
      ]);
    });

    it("nada de outra organização, de outro dono, de conexão quebrada ou de calendário que não conta chega ao Google", async () => {
      const transport = todosLivres();
      await conferirIntervaloNoGoogle(args(transport as never));
      expect(transport).toHaveBeenCalledTimes(1);
      expect(idsPerguntados(transport.mock.calls[0])).toEqual([CAL_A]);
      // E o token só foi pedido para a conexão certa.
      expect(vi.mocked(tokenForConnection).mock.calls.map((c) => c[2])).toEqual(["conn-1"]);
    });

    it("com várias conexões do dono, cada uma é consultada pelo próprio id, sem misturar calendários", async () => {
      conexoes = [conexao("conn-1"), conexao("conn-2"), ...conexoesDistratoras()];
      calendarios = [
        calendario("cal-1", { connection_id: "conn-1" }),
        calendario("cal-2", { connection_id: "conn-2" }),
        ...calendariosDistratores(),
      ];
      const transport = todosLivres();
      await conferirIntervaloNoGoogle(args(transport as never));
      expect(transport.mock.calls.map((c) => idsPerguntados(c))).toEqual([["cal-1"], ["cal-2"]]);
    });
  });

  // ─── A RÉGUA DOS BLOCOS: o Google responde, mas a conta final é nossa ───
  describe("os blocos ocupados que o Google devolve", () => {
    const comBlocos = (busy: unknown[]) =>
      vi.fn(async () => resposta({ calendars: { [CAL_A]: { busy } } }));

    it("blocos que só ENCOSTAM nas pontas (terminam em 'de', começam em 'ate') não ocupam: 'livre'", async () => {
      const transport = comBlocos([
        { start: iso(DE.getTime() - 30 * MIN), end: DE.toISOString() },
        { start: ATE.toISOString(), end: iso(ATE.getTime() + 30 * MIN) },
      ]);
      await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({ resultado: "livre" });
    });

    it("bloco que invade a janela por um lado: 'ocupado'", async () => {
      const transport = comBlocos([{ start: iso(DE.getTime() + 10 * MIN), end: iso(ATE.getTime() + 10 * MIN) }]);
      await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({ resultado: "ocupado" });
    });

    it("bloco que contém a janela inteira: 'ocupado'", async () => {
      const transport = comBlocos([{ start: iso(DE.getTime() - 60 * MIN), end: iso(ATE.getTime() + 60 * MIN) }]);
      await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({ resultado: "ocupado" });
    });

    it("bloco com data inválida é ignorado (não vira 'ocupado' nem derruba a conferência)", async () => {
      const transport = comBlocos([{ start: "ontem de manhã", end: "hoje à tarde" }]);
      await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({ resultado: "livre" });
    });

    it("um bloco inválido ao lado de um válido que ocupa: 'ocupado'", async () => {
      const transport = comBlocos([
        { start: "lixo", end: "lixo" },
        { start: DE.toISOString(), end: ATE.toISOString() },
      ]);
      await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({ resultado: "ocupado" });
    });
  });

  // ─── FALHA ABERTA: cada um destes devolve 'nao_conferido', nunca 'ocupado' e nunca lança ───
  describe("falha aberta", () => {
    it("HTTP 500 do Google: nao_conferido, com o status no motivo", async () => {
      const transport = vi.fn(async () => resposta({ error: { code: 500 } }, 500));
      await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({
        resultado: "nao_conferido",
        motivo: "google_http_500",
      });
    });

    it("HTTP 429 do Google: o motivo carrega o status real, não 'Error'", async () => {
      const transport = vi.fn(async () => resposta({ error: { code: 429 } }, 429));
      await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({
        resultado: "nao_conferido",
        motivo: "google_http_429",
      });
    });

    it("GoogleHttpError lançado pelo transporte: usa o status do campo, não o texto nem o corpo", async () => {
      const transport = vi.fn(async () => {
        throw new GoogleHttpError(403, null, { error: { message: "detalhe com dados de pessoa" } });
      });
      const r = await conferirIntervaloNoGoogle(args(transport as never));
      expect(r).toEqual({ resultado: "nao_conferido", motivo: "google_http_403" });
    });

    it("o Google não responde dentro do prazo: nao_conferido por 'prazo_estourado'", async () => {
      const transport = vi.fn(async (_url: string, init?: RequestInit) =>
        new Promise<Response>((_res, rej) => {
          init?.signal?.addEventListener("abort", () => rej(new DOMException("timeout", "TimeoutError")));
        }),
      );
      const r = await conferirIntervaloNoGoogle({ ...args(transport as never), prazoMs: 20 });
      expect(r).toEqual({ resultado: "nao_conferido", motivo: "prazo_estourado" });
    });

    it("pedido abortado (AbortError): também 'prazo_estourado'", async () => {
      const transport = vi.fn(async () => {
        throw new DOMException("abortado", "AbortError");
      });
      await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({
        resultado: "nao_conferido",
        motivo: "prazo_estourado",
      });
    });

    it("token morto (a conexão pede reconexão): nao_conferido, sem chamar o Google", async () => {
      vi.mocked(tokenForConnection).mockRejectedValueOnce(new Error("Reconecte a conta Google para continuar."));
      const transport = vi.fn();
      const r = await conferirIntervaloNoGoogle(args(transport as never));
      expect(r).toEqual({ resultado: "nao_conferido", motivo: "Error" });
      expect(transport).not.toHaveBeenCalled();
    });

    it("o motivo nunca carrega a mensagem do erro (pode ter token, e-mail, trecho de corpo)", async () => {
      vi.mocked(tokenForConnection).mockRejectedValueOnce(new Error("ya29.token-secreto do fulano@exemplo.com"));
      const r = await conferirIntervaloNoGoogle(args(vi.fn() as never));
      expect(r.resultado).toBe("nao_conferido");
      expect(JSON.stringify(r)).not.toMatch(/ya29|secreto|fulano/);
    });

    it("valor solto lançado (que não é Error): nao_conferido genérico, sem lançar e sem vazar o texto", async () => {
      vi.mocked(tokenForConnection).mockRejectedValueOnce("texto solto com ya29.segredo");
      const r = await conferirIntervaloNoGoogle(args(vi.fn() as never));
      expect(r).toEqual({ resultado: "nao_conferido", motivo: "erro" });
    });

    it("resposta malformada: nao_conferido", async () => {
      const transport = vi.fn(async () => resposta({ calendars: "isto não é um objeto" }));
      await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toMatchObject({ resultado: "nao_conferido" });
    });

    it("o Google acusa erro NO calendário (ex.: notFound) e não traz ocupação: nao_conferido, não 'livre'", async () => {
      const transport = vi.fn(async () =>
        resposta({ calendars: { [CAL_A]: { busy: [], errors: [{ reason: "notFound" }] } } }),
      );
      await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({
        resultado: "nao_conferido",
        motivo: "calendario_sem_resposta",
      });
    });

    it("o Google não devolve o calendário que se perguntou: nao_conferido, não 'livre'", async () => {
      const transport = vi.fn(async () => resposta({ calendars: {} }));
      await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toMatchObject({
        resultado: "nao_conferido",
      });
    });

    it("um calendário ocupado vence um que falhou: 'ocupado'", async () => {
      calendarios = [calendario("a"), calendario("b"), ...calendariosDistratores()];
      const transport = vi.fn(async () =>
        resposta({
          calendars: {
            a: { busy: [], errors: [{ reason: "notFound" }] },
            b: { busy: [{ start: DE.toISOString(), end: ATE.toISOString() }] },
          },
        }),
      );
      await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({ resultado: "ocupado" });
    });

    it("falha do banco ao ler as conexões: nao_conferido por 'leitura_do_banco', e não 'livre' mudo", async () => {
      erroDeLeitura.calendar_connections = true;
      const transport = vi.fn();
      await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({
        resultado: "nao_conferido",
        motivo: "leitura_do_banco",
      });
      expect(transport).not.toHaveBeenCalled();
    });

    it("falha do banco ao ler os calendários: nao_conferido por 'leitura_do_banco', e não 'livre' mudo", async () => {
      erroDeLeitura.calendar_connection_calendars = true;
      const transport = vi.fn();
      await expect(conferirIntervaloNoGoogle(args(transport as never))).resolves.toEqual({
        resultado: "nao_conferido",
        motivo: "leitura_do_banco",
      });
      expect(transport).not.toHaveBeenCalled();
    });
  });
});
