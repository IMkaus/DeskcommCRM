/**
 * O visual monocromático de /app e /admin (`app/visual-grafite.css`).
 *
 * Três coisas que quebram sem aviso nenhum na tela de quem programa:
 *  - uma regra sem o marcador vazaria para o login, que não pode mudar;
 *  - uma variável que o `globals.css` calcula no <html> e a folha esqueça de
 *    redeclarar no <body> continua pintando a cor antiga;
 *  - um par de cores ilegível só aparece no tema e no estado que ninguém abriu.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { razaoDeContraste } from "@/lib/branding/contraste";
import { compor } from "@/lib/branding/rampa";

const RAIZ = join(__dirname, "..", "..");
const leia = (rel: string) => readFileSync(join(RAIZ, rel), "utf8");
const semComentario = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");

const FOLHA = "app/visual-grafite.css";
const css = existsSync(join(RAIZ, FOLHA)) ? semComentario(leia(FOLHA)) : "";
const regras = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  seletor: m[1]!.trim().replace(/\s+/g, " "),
  corpo: m[2]!,
}));

const CLARO = 'body:where(:has([data-visual="grafite"]))';
const ESCURO = ':where([data-theme="dark"]) body:where(:has([data-visual="grafite"]))';

function declaracoes(corpo: string): Record<string, string> {
  return Object.fromEntries(
    [...corpo.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]),
  );
}
const bloco = (seletor: string) => declaracoes(regras.find((r) => r.seletor === seletor)?.corpo ?? "");
const claro = bloco(CLARO);
const escuro = { ...claro, ...bloco(ESCURO) };

/** Segue `var(--x)` dentro do próprio tema até chegar ao hex. */
function cor(tema: Record<string, string>, nome: string): string {
  const v = tema[nome];
  if (!v) throw new Error(`token ausente: ${nome}`);
  const ref = /^var\((--[a-z0-9-]+)\)$/.exec(v)?.[1];
  return ref ? cor(tema, ref) : v;
}

describe("alcance: nada pinta fora de /app e /admin", () => {
  it("a folha existe e toda regra depende do marcador", () => {
    expect(regras.length).toBeGreaterThan(5);
    for (const { seletor } of regras) {
      for (const parte of seletor.split(/,(?![^(]*\))/)) {
        expect(parte, `regra sem o marcador: ${parte}`).toContain('[data-visual="grafite"]');
      }
    }
  });

  it("não usa @layer (perderia para as utilidades) nem !important", () => {
    expect(css).not.toBe("");
    expect(css).not.toMatch(/@layer|!important/);
  });

  it("os blocos de tema ficam abaixo da cor da ORGANIZAÇÃO e o escuro vem depois do claro", () => {
    const i = regras.findIndex((r) => r.seletor === CLARO);
    const j = regras.findIndex((r) => r.seletor === ESCURO);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(j).toBeGreaterThan(i);
  });

  it("os dois layouts importam a folha e põem o marcador; o login não conhece nenhum dos dois", () => {
    expect(leia("app/app/layout.tsx")).toMatch(/visual-grafite\.css/);
    expect(leia("app/app/layout.tsx")).toMatch(/data-visual="grafite"/);
    expect(leia("app/admin/(protected)/layout.tsx")).toMatch(/visual-grafite\.css/);
    expect(leia("components/admin/AdminShell.tsx")).toMatch(/data-visual="grafite"/);
    expect(leia("app/(public)/layout.tsx")).not.toMatch(/visual-grafite|data-visual/);
    expect(leia("app/layout.tsx")).not.toMatch(/visual-grafite|data-visual/);
  });
});

describe("nenhuma variável fica presa à cor antiga", () => {
  it("toda ponte do globals.css para um token trocado é redeclarada no body", () => {
    const globals = semComentario(leia("app/globals.css"));
    const blocoDe = (inicio: RegExp) => {
      const i = globals.search(inicio);
      return globals.slice(i, globals.indexOf("\n}", i));
    };
    const pontes = [blocoDe(/^:root \{/m), blocoDe(/^@theme inline \{/m)]
      .flatMap((b) => [...b.matchAll(/(--[a-z0-9-]+)\s*:\s*var\((--[a-z0-9-]+)\)\s*;/g)])
      .filter((m) => m[1] !== m[2] && claro[m[2]!] !== undefined)
      .map((m) => m[1]!);

    expect(pontes, "a sonda não achou ponte nenhuma").toContain("--primary");
    expect(pontes).toContain("--color-primary");
    expect(pontes.filter((nome) => claro[nome] === undefined)).toEqual([]);
  });
});

describe.each([
  ["claro", claro],
  ["escuro", escuro],
])("legibilidade no tema %s", (_nome, tema) => {
  const texto: [string, string][] = [
    ["--color-text", "--color-bg"],
    ["--color-text", "--color-surface"],
    ["--color-text", "--color-surface-elevated"],
    ["--color-text-muted", "--color-surface-elevated"],
    ["--color-text-subtle", "--color-bg"],
    ["--color-text-subtle", "--color-surface-elevated"],
    ["--color-accent-fg", "--color-accent"],
    ["--color-accent-fg", "--color-accent-hover"],
    ["--menu-texto", "--menu-fundo"],
    ["--menu-suave", "--menu-fundo"],
    ["--menu-ativo-texto", "--menu-ativo-fundo"],
    ["--conversa-texto", "--conversa-entrada"],
    ["--conversa-texto", "--conversa-saida"],
    ["--conversa-meta", "--conversa-entrada"],
    ["--conversa-meta", "--conversa-saida"],
    ["--conversa-erro", "--conversa-saida"],
  ];
  it.each(texto)("%s sobre %s passa em 4,5", (frente, fundo) => {
    expect(razaoDeContraste(cor(tema, frente), cor(tema, fundo))).toBeGreaterThanOrEqual(4.5);
  });

  it("o tique de lida (ícone) passa em 3", () => {
    expect(razaoDeContraste(cor(tema, "--conversa-lido"), cor(tema, "--conversa-saida"))).toBeGreaterThanOrEqual(3);
  });
});

describe("fundo dos diálogos", () => {
  it.each([
    ["claro", claro],
    ["escuro", escuro],
  ])("no tema %s não é o marrom do visual antigo", (_nome, tema) => {
    expect(tema["--color-overlay"]).toMatch(/^rgb\((14 16 19|0 0 0) \//);
  });
});

describe("estado selecionado não vira tinta sobre tinta", () => {
  // Com o destaque quase preto (ou quase branco), `bg-accent` sem o par de
  // texto é ilegível nos dois temas.
  it.each([
    ["components/inbox/ConversationListItem.tsx", /isSelected && "bg-accent-50/],
    ["app/admin/(protected)/inbox/_components/InboxList.tsx", /isSelected && "bg-accent\/60"/],
    ["components/admin/audit/AuditFiltersAdmin.tsx", /"bg-accent font-medium"/],
    ["components/inbox/InboxFilters.tsx", /border-accent bg-accent text-accent-foreground/],
  ])("%s deixou o padrão antigo", (arquivo, padraoAntigo) => {
    expect(leia(arquivo)).not.toMatch(padraoAntigo);
  });
});

describe("desenho da conversa", () => {
  it.each(["claro", "escuro"])("public/conversa/%s.svg existe e a folha o usa", (tema) => {
    expect(existsSync(join(RAIZ, `public/conversa/${tema}.svg`))).toBe(true);
    expect(css).toContain(`/conversa/${tema}.svg`);
  });

  it("a licença dos ícones vai junto", () => {
    expect(leia("public/conversa/LICENCA.txt")).toMatch(/MIT License/);
  });
});

const regra = (trecho: string) => regras.find((r) => r.seletor.includes(trecho))?.corpo ?? "";

describe("custo: o navegador não reavalia a tela inteira a cada mudança", () => {
  // Medido em 04/12/2026 na conversa: `body:has(…) .algo` custava 1.700 ms em
  // 600 mudanças de tela, contra 40 ms sem. Com o <body> como ALVO, o :has() é barato.
  it("`:has()` só aparece nos dois blocos de tema", () => {
    expect(regras.filter((r) => r.seletor.includes(":has(")).map((r) => r.seletor)).toEqual([CLARO, ESCURO]);
  });

  it("o menu do celular, que abre solto no body ao lado do marcador, é alcançado", () => {
    expect(regra('[data-visual="grafite"] ~ [data-casca="menu"]')).toContain("background-color: var(--menu-fundo)");
  });

  // `UsoDasCapacidades` usa `data-sinal="<valor>"` com outro sentido: o seletor
  // sem valor pintava a lista inteira de vermelho.
  it("a cor de sinal só pega o atributo vazio", () => {
    const doSinal = regras.filter((r) => r.seletor.includes("[data-sinal"));
    expect(doSinal.map((r) => r.seletor.endsWith('[data-sinal=""]'))).toEqual([true]);
  });

  it("caixas de marcar e botões de opção saem na tinta do tema", () => {
    expect(regras.find((r) => r.seletor === CLARO)?.corpo).toContain("accent-color: var(--color-accent);");
  });
});

describe.each([
  ["claro", claro],
  ["escuro", escuro],
])("texto esmaecido dentro do balão, tema %s", (_nome, tema) => {
  const opacidade = Number(/opacity:\s*([\d.]+)/.exec(regra(".opacity-60, .opacity-70"))?.[1]);
  const tinta = () => cor(tema, "--conversa-texto");

  it.each(["--conversa-entrada", "--conversa-saida"])("mensagem apagada sobre %s", (fundo) => {
    const base = cor(tema, fundo);
    expect(razaoDeContraste(compor(tinta(), opacidade, base), base)).toBeGreaterThanOrEqual(4.5);
  });

  it("citação dentro do balão que sai (fundo com 10% da tinta)", () => {
    const base = compor(tinta(), 0.1, cor(tema, "--conversa-saida"));
    expect(razaoDeContraste(compor(tinta(), opacidade, base), base)).toBeGreaterThanOrEqual(4.5);
  });

  // O vermelho do item destrutivo é o `--color-error-fg` do globals.css.
  it("item destrutivo sob o cursor continua legível", () => {
    const erro = _nome === "claro" ? "#8a3a2e" : "#d99182";
    expect(razaoDeContraste(erro, cor(tema, "--color-surface-elevated"))).toBeGreaterThanOrEqual(4.5);
  });
});

describe("estados que a primeira revisão pegou", () => {
  it("figurinha sem balão ganha etiqueta na hora, senão a hora some no fundo", () => {
    const corpo = regra('[data-testid="message-bubble"]:not([data-bolha]) [data-meta]');
    expect(corpo).toContain("background-color: var(--conversa-entrada)");
    expect(corpo).toContain("color: var(--conversa-meta)");
  });

  it("item destrutivo de menu continua vermelho sob o cursor", () => {
    const destrutivo = String.raw`.focus\:text-destructive:focus`;
    expect(regra(destrutivo)).toContain("color: var(--color-error-fg)");
    expect(regra(".text-error-fg:focus")).toContain("color: var(--color-error-fg)");
    const generica = regras.findIndex((r) => r.seletor.includes(String.raw`.focus\:bg-accent:focus`));
    expect(regras.findIndex((r) => r.seletor.includes(destrutivo))).toBeGreaterThan(generica);
  });

  it("o texto do sinal escolhe preto ou branco pela claridade da cor da marca", () => {
    expect(claro["--sinal-texto"]).toContain("oklch(from var(--sinal) ");
  });

  it("selecionado e ligado se distinguem do simples cursor em cima", () => {
    expect(leia("app/admin/(protected)/inbox/_components/InboxList.tsx")).toMatch(/isSelected && "bg-surface-elevated shadow-/);
    expect(leia("components/inbox/InboxFilters.tsx")).toMatch(/border-text-muted bg-surface-elevated font-semibold text-text/);
  });
});
