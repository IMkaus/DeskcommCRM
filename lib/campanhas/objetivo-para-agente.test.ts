/** F4.2 — o objetivo para o agente no esquema de criação e de edição (até 500, aparado). */
import { describe, expect, it } from "vitest";

import { criarCampanhaSchema, editarCampanhaSchema } from "./schemas";

const BASE = {
  name: "Dezembro",
  channel_session_id: "11111111-1111-4111-8111-111111111111",
  message_body: "Olá!",
  base_legal: "consent" as const,
};

describe("objetivo_para_agente nos esquemas (F4.2)", () => {
  it("criação: aceita, aparado; ausente fica ausente", () => {
    const r = criarCampanhaSchema.safeParse({ ...BASE, objetivo_para_agente: "  Agendar  " });
    expect(r.success && r.data.objetivo_para_agente).toBe("Agendar");
    const sem = criarCampanhaSchema.safeParse(BASE);
    expect(sem.success && sem.data.objetivo_para_agente).toBeUndefined();
  });

  it("criação e edição: 500 passa, 501 não; null passa", () => {
    for (const schema of [criarCampanhaSchema, editarCampanhaSchema]) {
      expect(schema.safeParse({ ...BASE, objetivo_para_agente: "a".repeat(500) }).success).toBe(true);
      expect(schema.safeParse({ ...BASE, objetivo_para_agente: "a".repeat(501) }).success).toBe(false);
      expect(schema.safeParse({ ...BASE, objetivo_para_agente: null }).success).toBe(true);
    }
  });
});
