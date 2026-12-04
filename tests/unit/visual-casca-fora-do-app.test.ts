/**
 * Tela fora de /app e /admin também leva o visual novo — menos o caminho de
 * ENTRADA (login, cadastro e convite), que continua como está.
 *
 * Tela nova que nasça fora das duas árvores reprova aqui até alguém decidir de
 * que lado ela fica.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..", "..");
const leia = (rel: string) => readFileSync(join(RAIZ, rel), "utf8");

const telas = (readdirSync(join(RAIZ, "app"), { recursive: true }) as string[])
  .map((p) => `app/${p.replaceAll("\\", "/")}`)
  .filter((p) => p.endsWith("/page.tsx"));

/** Fora do visual novo, cada uma com o motivo. */
const INTOCADAS = [
  /^app\/\(public\)\//, // entrada
  /^app\/team\/accept-invite\//, // quem a vê ainda não entrou e segue para o cadastro
  /^app\/design\//, // vitrine com tokens próprios
  /^app\/page\.tsx$/, // só redireciona
];
/** Já cobertas pelos próprios layouts (vigiado em visual-grafite.test.ts). */
const COBERTAS = [/^app\/app\//, /^app\/admin\/\(protected\)\//];

const temCasca = (rel: string) => /<CascaDaCasa[\s>]/.test(leia(rel));

/** A própria tela ou um layout acima dela (o layout raiz não conta: é o do login). */
function coberta(tela: string): boolean {
  if (temCasca(tela)) return true;
  for (let dir = dirname(tela); dir !== "app"; dir = dirname(dir)) {
    const layout = `${dir.replaceAll("\\", "/")}/layout.tsx`;
    if (existsSync(join(RAIZ, layout)) && temCasca(layout)) return true;
  }
  return false;
}

const fora = telas.filter((t) => ![...INTOCADAS, ...COBERTAS].some((re) => re.test(t)));

describe("o visual novo alcança as telas fora de /app e /admin", () => {
  it("a sonda enxerga as telas (controle)", () => {
    expect(fora).toContain("app/403/page.tsx");
    expect(fora).toContain("app/onboarding/welcome/page.tsx");
  });

  it.each([...fora, "app/not-found.tsx", "app/error.tsx"])("%s", (tela) => {
    expect(coberta(tela)).toBe(true);
  });

  it("o caminho de entrada não conhece a casca", () => {
    const entrada = telas.filter((t) => INTOCADAS.slice(0, 2).some((re) => re.test(t)));
    expect(entrada.length).toBeGreaterThan(3);
    for (const t of [...entrada, "app/(public)/layout.tsx", "app/layout.tsx"]) {
      expect(leia(t), t).not.toMatch(/CascaDaCasa|data-visual/);
    }
  });

  it("a casca importa a folha e põe o marcador", () => {
    const casca = leia("components/branding/CascaDaCasa.tsx");
    expect(casca).toMatch(/visual-grafite\.css/);
    expect(casca).toMatch(/data-visual="grafite"/);
  });
});
