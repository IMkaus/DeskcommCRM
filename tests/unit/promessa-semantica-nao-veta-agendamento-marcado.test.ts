/**
 * O classificador semântico de promessa NÃO pode tratar "seu corte está confirmado para quarta
 * às 16:00" como compromisso novo da empresa.
 *
 * Medido em turno real (06/10/2026): a ferramenta tinha marcado o horário, e o gate
 * `semantic_promise` vetou três vezes seguidas a mensagem que o informava. Sem poder confirmar,
 * o agente perguntou ao cliente se confirmava algo que já estava marcado.
 *
 * É uma CERCA sobre o texto da instrução, não uma prova do modelo: o que ela garante é que a
 * exceção continue declarada do lado certo da instrução (em "NÃO é promessa"), onde sumir sem
 * aviso devolveria o veto.
 */
import { describe, expect, it } from "vitest";

import { PROMISE_SEMANTIC_INSTRUCTION } from "@/lib/agent-engine/guardrails/promise/semantic";

describe("classificador semântico de promessa", () => {
  const [lado_promessa, lado_inocente] = PROMISE_SEMANTIC_INSTRUCTION.split("NÃO é promessa (isPromise=false):");
  const inocente = (lado_inocente ?? "").split("Responda SOMENTE")[0] ?? "";

  it("a instrução continua dividida em 'é promessa' e 'não é promessa'", () => {
    expect(lado_promessa).toContain("É PROMESSA (isPromise=true)");
    expect(inocente.length).toBeGreaterThan(0);
  });

  it("informar horário já marcado/reservado está do lado de 'NÃO é promessa'", () => {
    expect(inocente).toMatch(/confirma[çc][ãa]o de um hor[áa]rio/i);
    expect(inocente).toMatch(/j[áa] est[áa] marcado\/reservado/i);
  });

  it("o exemplo de confirmação NÃO aparece do lado das promessas", () => {
    expect(lado_promessa).not.toMatch(/est[áa] confirmado para/i);
  });

  it("promessa de verdade continua listada (cortesia, brinde, prazo)", () => {
    expect(lado_promessa).toMatch(/de gra[çc]a|cortesia/i);
    expect(lado_promessa).toMatch(/brinde/i);
    expect(lado_promessa).toMatch(/prazo/i);
  });
});
