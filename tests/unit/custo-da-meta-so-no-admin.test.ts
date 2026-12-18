import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * F3.6 — o cliente nunca vê dinheiro da Meta (decisão D4 do dono).
 *
 * O custo mora em `/admin/meta/custos` (super-admin) e a gravação do `pricing`
 * mora no webhook da Meta. Nenhuma tela do cliente, componente compartilhado,
 * módulo de campanha ou rota da API de tenant pode citar o preço, a tabela de
 * preços, a função de custo nem as colunas de cobrança das mensagens.
 *
 * Os nomes são os EXATOS, não o prefixo `pricing_`: `pricing_status` é coluna
 * legítima das propostas comerciais e não tem nada a ver com a Meta.
 */
const PROIBIDO = /preco_micros|platform_meta_precos|fn_custo_meta_por_dia|custo-da-meta|pricing_type|pricing_category/;

const RAIZES = ["app/app", "components", "lib/campanhas", "app/api/v1"];
const PERMITIDOS = ["app/api/v1/admin/", "app/api/v1/webhooks/meta/"];

function arquivos(dir: string): string[] {
  return readdirSync(dir).flatMap((nome) => {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) return arquivos(caminho);
    return /\.(ts|tsx)$/.test(nome) ? [caminho] : [];
  });
}

describe("custo da Meta só no admin (F3.6)", () => {
  it("nenhum arquivo de cliente cita preço, tabela, função ou coluna de cobrança da Meta", () => {
    const achados = RAIZES.flatMap(arquivos)
      .map((c) => relative(process.cwd(), c).split(sep).join("/"))
      .filter((c) => !PERMITIDOS.some((p) => c.startsWith(p)))
      .filter((c) => PROIBIDO.test(readFileSync(c, "utf8")));
    expect(achados).toEqual([]);
  });

  it("a varredura enxerga o que deve: o webhook da Meta cita pricing_type", () => {
    // Controle: sem isto, uma régua cega (raiz errada, regex quebrada) passaria verde.
    expect(PROIBIDO.test(readFileSync("app/api/v1/webhooks/meta/[token]/route.ts", "utf8"))).toBe(true);
  });

  it("GET /api/v1/messages lista colunas e nenhuma é de cobrança", () => {
    const fonte = readFileSync("app/api/v1/messages/_handler.ts", "utf8");
    const colunas = /const MSG_COLS =\s*"([^"]+)"/.exec(fonte)?.[1];
    expect(colunas, "MSG_COLS mudou de forma; ajuste a sonda").toBeTruthy();
    expect(colunas).not.toMatch(/pricing|\*/);
  });

  it("a tela do custo só pede colunas que existem em organizations", () => {
    // A página usa o admin client sem tipos: pedir `name` (é `display_name`)
    // compilava e só falhava com a primeira mensagem cobrada.
    const tipos = readFileSync("lib/database.types.ts", "utf8");
    const linha = /\n {6}organizations: \{\s+Row: \{([^}]+)\}/.exec(tipos)?.[1];
    const existentes = [...(linha ?? "").matchAll(/^\s+(\w+):/gm)].map((m) => m[1]);
    expect(existentes, "o tipo de organizations mudou de forma; ajuste a sonda").toContain("id");
    const tela = readFileSync("app/admin/(protected)/meta/custos/page.tsx", "utf8");
    const pedidas = /from\("organizations"\)\s*\.select\("([^"]+)"\)/.exec(tela)?.[1]?.split(/,\s*/);
    expect(pedidas, "a consulta de empresas mudou de forma; ajuste a sonda").toBeTruthy();
    expect(pedidas!.filter((c) => !existentes.includes(c))).toEqual([]);
  });
});
