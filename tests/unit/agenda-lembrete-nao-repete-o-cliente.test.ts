import { beforeEach, describe, expect, it, vi } from "vitest";

import type { NextRequest } from "next/server";

/**
 * O LEMBRETE DE WHATSAPP FALA DO SERVIÇO; NÃO REPETE O NOME DO CLIENTE.
 *
 * Desde que o título do compromisso passou a ser `Serviço - Cliente` (montado pelo sistema), a
 * frase padrão do lembrete virava "Oi, Ana! Passando pra lembrar do seu compromisso: Corte - Ana,
 * quinta-feira, 03/09 às 10:00." — e `{{titulo}}` num molde próprio, igual. A mensagem sai para o
 * telefone do cliente e não se desfaz.
 *
 * Os testes de `app/api/v1/cron/agenda-reminder/route.test.ts` passam um `titulo` FIXO a
 * `montarLembrete`, então não enxergam isto: o defeito está em quem MONTA o `titulo` na rota. Por
 * isso aqui a rota roda inteira, com o banco e o envio trocados por dublês, e a asserção é sobre
 * o corpo que `sendMessageHandler` recebeu — o texto que o cliente leria.
 */
const h = vi.hoisted(() => ({
  linha: null as Record<string, unknown> | null,
  contato: null as Record<string, unknown> | null,
  enviadas: [] as Array<{ body: string; conversation_id: string }>,
  colunasDoContato: [] as string[],
  colunasDoCompromisso: [] as string[],
}));

vi.mock("@/lib/auth/cron-auth", () => ({ autorizaCron: () => true }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/automation/start-conversation", () => ({ ensureConversation: vi.fn(async () => "conv-1") }));
vi.mock("@/lib/automation/janela-do-canal", () => ({ adiarAteAJanelaAbrir: vi.fn(async () => null) }));
vi.mock("@/lib/automation/throttle", () => ({ espacarEnvio: vi.fn(async () => undefined) }));
vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: vi.fn(async (_admin: unknown, _ctx: unknown, entrada: { body: string; conversation_id: string }) => {
    h.enviadas.push(entrada);
    return {};
  }),
}));
// O cron do original escolhe o remetente e mantém um aviso de remetente antes de enviar; aqui eles
// não são o assunto (mesmo molde de `lembrete-link-por-degrau.test.ts`).
vi.mock("@/lib/agenda/aviso-de-remetente", () => ({ atualizarAvisoDeRemetente: async () => {} }));
vi.mock("@/lib/agenda/remetente-do-lembrete", () => ({
  resolverRemetenteDoLembrete: async () => ({ canal: { id: "canal-1" }, motivo: null }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const cadeia = (lista: () => unknown, unico: () => unknown) => {
      const c: Record<string, unknown> = {};
      for (const m of ["eq", "not", "gt", "lte", "order", "limit", "or", "select", "is", "in"]) c[m] = () => c;
      c.maybeSingle = async () => ({ data: unico(), error: null });
      c.then = (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) =>
        Promise.resolve({ data: lista(), error: null }).then(ok, ko);
      return c;
    };
    const unicoDe = (tabela: string): unknown =>
      tabela === "contacts"
        ? h.contato
        : tabela === "channel_sessions"
          ? { id: "canal-1" }
          : tabela === "organizations"
            ? { timezone: "America/Sao_Paulo", locale: "pt-BR" }
            : null;
    return {
      rpc: async () => ({ data: 0, error: null }),
      from: (tabela: string) => ({
        select: (colunas?: string) => {
          if (tabela === "contacts") h.colunasDoContato.push(colunas ?? "");
          if (tabela === "calendar_appointments") h.colunasDoCompromisso.push(colunas ?? "");
          return cadeia(() => (tabela === "calendar_appointments" ? [h.linha] : []), () => unicoDe(tabela));
        },
        update: () => cadeia(() => null, () => null),
      }),
    };
  },
}));

const { GET } = await import("@/app/api/v1/cron/agenda-reminder/route");

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const CONTATO = "dddddddd-0000-4000-8000-00000000000d";

const tipo = (extra: Record<string, unknown> = {}) => ({
  name: "Corte",
  reminder_enabled: true,
  reminder_minutes_before: 60,
  reminder_extra_offsets_minutes: null,
  reminder_template_name: null,
  reminder_body: null,
  reminder_bodies: null,
  location_details: null,
  // Migrations 0660 e 0661: `padrao` = o título é o do sistema (o texto guardado, se houver, não vale).
  event_title_mode: "padrao",
  event_title_template: null,
  ...extra,
});

function compromisso(titulo: string, tipoExtra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "ffffffff-0000-4000-8000-00000000000f",
    organization_id: ORG,
    contact_id: CONTATO,
    title: titulo,
    // Daqui a 30 min, com lembrete de 60: está na hora de avisar.
    starts_at: new Date(Date.now() + 30 * 60_000).toISOString(),
    location_details: null,
    reminder_sent_offsets_minutes: null,
    reminder_sent_at: null,
    created_at: null,
    starts_at_marked_at: null,
    location_kind: "in_person",
    service_space_id: null,
    meeting_state: null,
    meeting_url: null,
    authority: "local",
    external_connection_id: null,
    calendar_resources: null,
    organizations: { status: "active" },
    calendar_event_types: tipo(tipoExtra),
  };
}

const ana = (extra: Record<string, unknown> = {}) => ({
  id: CONTATO,
  name: "Ana",
  display_name: null,
  phone_number: "+5531999990000",
  is_blocked: false,
  is_anonymized: false,
  ...extra,
});

async function rodaOCron(): Promise<string> {
  const resposta = await GET({} as NextRequest);
  const corpo = (await resposta.json()) as { data: { enviados: number; motivos: Record<string, number> } };
  expect(corpo.data.enviados, `o lembrete nem saiu (motivos: ${JSON.stringify(corpo.data.motivos)})`).toBe(1);
  expect(h.enviadas).toHaveLength(1);
  return h.enviadas[0]!.body;
}

beforeEach(() => {
  h.linha = null;
  h.contato = null;
  h.enviadas = [];
  h.colunasDoContato = [];
  h.colunasDoCompromisso = [];
});

describe("o lembrete não repete o cliente", () => {
  it("frase padrão: 'Corte' no lugar de 'Corte - Ana', e o nome aparece só na saudação", async () => {
    h.linha = compromisso("Corte - Ana");
    h.contato = ana();

    const texto = await rodaOCron();

    expect(texto).toMatch(/^Oi, Ana! Passando pra lembrar do seu compromisso: Corte, .+ às \d{2}:\d{2}\.$/);
    expect(texto).not.toContain("Corte - Ana");
    expect(texto.match(/Ana/g)).toHaveLength(1);
  });

  it("molde próprio: {{titulo}} também sai sem o cliente, e {{tipo}} segue sendo o nome do tipo", async () => {
    h.linha = compromisso("Corte - Ana", { reminder_body: "Oi {{primeiro_nome}}! {{titulo}} ({{tipo}}) às {{hora}}." });
    h.contato = ana({ name: "Ana Maria" });
    h.linha = { ...h.linha, title: "Corte - Ana Maria" };

    const texto = await rodaOCron();

    expect(texto).toMatch(/^Oi Ana! Corte \(Corte\) às \d{2}:\d{2}\.$/);
    expect(texto).not.toContain("Ana Maria");
  });

  it("título que uma PESSOA digitou não é mexido, mesmo contendo o nome", async () => {
    h.linha = compromisso("Corte especial da Ana");
    h.contato = ana();

    const texto = await rodaOCron();

    expect(texto).toContain("seu compromisso: Corte especial da Ana, ");
  });

  it("o nome tirado do título é o MESMO que o montou: telefone no `name` não impede de tirar o 'Ana'", async () => {
    // O handler gravou "Corte - Ana" (o telefone no `name` foi descartado, o `display_name` serviu).
    h.linha = compromisso("Corte - Ana");
    h.contato = ana({ name: "+55 31 99999-0000", display_name: "Ana" });

    const texto = await rodaOCron();

    expect(texto).toContain("seu compromisso: Corte, ");
    expect(texto).not.toContain("Corte - Ana");
  });

  it("a rota pede `is_anonymized` na mesma leitura do contato (a regra do nome precisa dele)", async () => {
    h.linha = compromisso("Corte - Ana");
    h.contato = ana();

    await rodaOCron();

    expect(h.colunasDoContato).toHaveLength(1);
    expect(h.colunasDoContato[0]).toContain("is_anonymized");
  });

  it("título de contato que não tinha nome utilizável (só o serviço) segue igual", async () => {
    h.linha = compromisso("Corte");
    h.contato = ana({ name: null });

    const texto = await rodaOCron();

    expect(texto).toMatch(/^Oi! Passando pra lembrar do seu compromisso: Corte, /);
  });
});

describe("o lembrete de um tipo com MODELO de título próprio (migration 0660)", () => {
  // O dono escreveu `{{tipo}} {{nome}} ({{telefone}})` de propósito, para o Google. O título gravado
  // tem o nome E o telefone do cliente, e nenhum deles pode ir parar numa mensagem que JÁ cumprimenta o
  // cliente. O telefone é fictício.
  const MODELO = "{{tipo}} {{nome}} ({{telefone}})";
  const TITULO_GRAVADO = "Corte Ana (11 90000-1234)";
  const comTelefone = () => ana({ phone_number: "+5511900001234" });

  it("fala o nome do TIPO, sem nome nem telefone do cliente no trecho do título", async () => {
    h.linha = compromisso(TITULO_GRAVADO, { event_title_mode: "modelo", event_title_template: MODELO });
    h.contato = comTelefone();

    const texto = await rodaOCron();

    expect(texto).toMatch(/^Oi, Ana! Passando pra lembrar do seu compromisso: Corte, .+ às \d{2}:\d{2}\.$/);
    // A saudação é o ÚNICO "Ana" da mensagem, e o telefone não aparece em lugar nenhum.
    expect(texto.match(/Ana/g)).toHaveLength(1);
    expect(texto).not.toContain("90000");
    expect(texto).not.toContain(TITULO_GRAVADO);
  });

  it("molde próprio: {{titulo}} também vira o nome do tipo", async () => {
    h.linha = compromisso(TITULO_GRAVADO, {
      event_title_mode: "modelo",
      event_title_template: MODELO,
      reminder_body: "Oi {{primeiro_nome}}! {{titulo}} às {{hora}}.",
    });
    h.contato = comTelefone();

    const texto = await rodaOCron();

    expect(texto).toMatch(/^Oi Ana! Corte às \d{2}:\d{2}\.$/);
    expect(texto).not.toContain("90000");
  });

  it("usa o nome do tipo mesmo quando o modelo o escreve de outro jeito", async () => {
    // O título do evento pode nem começar pelo serviço. O lembrete não tenta "limpar" o título: o
    // tipo tem nome, e é dele que a mensagem fala.
    h.linha = compromisso("Ana - 11 90000-1234 - Corte masculino", {
      name: "Corte masculino",
      event_title_mode: "modelo",
      event_title_template: "{{nome}} - {{telefone}} - {{tipo}}",
    });
    h.contato = comTelefone();

    const texto = await rodaOCron();

    expect(texto).toContain("seu compromisso: Corte masculino, ");
    expect(texto).not.toContain("90000");
    expect(texto.match(/Ana/g)).toHaveLength(1);
  });

  it("modelo só com espaços NÃO conta como modelo: segue tirando o sufixo do cliente, como antes", async () => {
    // O nome do tipo ("Barba") difere do título de propósito: se `   ` contasse como modelo, o lembrete
    // diria "Barba"; sem modelo ele parte do TÍTULO gravado e tira só o sufixo do sistema.
    h.linha = compromisso("Corte - Ana", {
      name: "Barba",
      event_title_mode: "modelo",
      event_title_template: "   ",
    });
    h.contato = ana();

    const texto = await rodaOCron();

    expect(texto).toContain("seu compromisso: Corte, ");
    expect(texto).not.toContain("Barba");
    expect(texto).not.toContain("Corte - Ana");
  });

  it("tipo SEM modelo (null): comportamento de antes — só o sufixo do sistema sai", async () => {
    h.linha = compromisso("Corte - Ana", { event_title_template: null });
    h.contato = ana();

    const texto = await rodaOCron();

    expect(texto).toMatch(/^Oi, Ana! Passando pra lembrar do seu compromisso: Corte, .+ às \d{2}:\d{2}\.$/);
    expect(texto.match(/Ana/g)).toHaveLength(1);
  });

  it("a rota pede o modo e o texto do título na leitura do tipo (sem a coluna no select, o PostgREST não a entrega)", async () => {
    h.linha = compromisso("Corte - Ana");
    h.contato = ana();

    await rodaOCron();

    expect(h.colunasDoCompromisso).toHaveLength(1);
    // Amarradas ao EMBED do tipo: a coluna citada em outro lugar do select (ou do compromisso) não vale,
    // porque o PostgREST só a entrega dentro de `calendar_event_types!inner(...)`.
    expect(h.colunasDoCompromisso[0]).toMatch(/calendar_event_types!inner\([^)]*event_title_template/);
    expect(h.colunasDoCompromisso[0]).toMatch(/calendar_event_types!inner\([^)]*event_title_mode/);
  });
});

describe("o lembrete de um tipo com o título na mão da IA (migration 0661)", () => {
  // A IA escreveu "Corte - Rian (filho do Kayque)" para o Google. O lembrete vai para o telefone de
  // quem MARCOU (o pai) e fala do serviço: o nome do filho não tem por que ir na mensagem do pai, e
  // tirar o sufixo "- Cliente" de um título que o sistema não montou cortaria o que a IA escreveu.
  it("fala o nome do TIPO, e não o que a IA escreveu", async () => {
    h.linha = compromisso("Corte - Rian (filho do Kayque)", { event_title_mode: "ia" });
    h.contato = ana({ name: "Kayque", display_name: null });

    const texto = await rodaOCron();

    expect(texto).toMatch(/^Oi, Kayque! Passando pra lembrar do seu compromisso: Corte, .+ às \d{2}:\d{2}\.$/);
    expect(texto).not.toContain("Rian");
    expect(texto).not.toContain("filho");
  });

  it("modo `ia` sem título da IA (o handler gravou o padrão): o lembrete sai igual", async () => {
    h.linha = compromisso("Corte - Ana", { event_title_mode: "ia" });
    h.contato = ana();

    const texto = await rodaOCron();

    expect(texto).toMatch(/^Oi, Ana! Passando pra lembrar do seu compromisso: Corte, .+ às \d{2}:\d{2}\.$/);
    expect(texto.match(/Ana/g)).toHaveLength(1);
  });

  it("modo `padrao` com um texto guardado de antes: o texto não vale, só o sufixo do sistema sai", async () => {
    h.linha = compromisso("Corte - Ana", { name: "Barba", event_title_mode: "padrao", event_title_template: "{{tipo}}" });
    h.contato = ana();

    const texto = await rodaOCron();

    expect(texto).toContain("seu compromisso: Corte, ");
    expect(texto).not.toContain("Barba");
  });
});
