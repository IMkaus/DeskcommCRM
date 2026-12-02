import { describe, expect, it } from "vitest";

import {
  ehRecusaDeSobreposicao,
  gravaOuRecusaPorSobreposicao,
} from "@/lib/agenda/recusa-de-sobreposicao";

describe("ehRecusaDeSobreposicao", () => {
  it("exclusion_violation (23P01) é sobreposição", () => {
    expect(ehRecusaDeSobreposicao({ code: "23P01", message: "conflicting key value violates exclusion constraint" })).toBe(true);
  });

  it("unique_violation do índice de mesmo início é sobreposição", () => {
    expect(
      ehRecusaDeSobreposicao({
        code: "23505",
        message: 'duplicate key value violates unique constraint "calendar_appointments_sem_duplicata_idx"',
      }),
    ).toBe(true);
  });

  it("unique_violation de OUTRO índice NÃO é sobreposição (ex.: identidade do evento do Google)", () => {
    expect(
      ehRecusaDeSobreposicao({
        code: "23505",
        message: 'duplicate key value violates unique constraint "calendar_appointments_google_evento_key"',
      }),
    ).toBe(false);
  });

  it("23505 sem mensagem não é tratado como sobreposição: sem prova, não vira 'horário ocupado'", () => {
    expect(ehRecusaDeSobreposicao({ code: "23505" })).toBe(false);
  });

  it("outros códigos e valores estranhos são falsos", () => {
    expect(ehRecusaDeSobreposicao({ code: "40001" })).toBe(false);
    expect(ehRecusaDeSobreposicao(null)).toBe(false);
    expect(ehRecusaDeSobreposicao("23P01")).toBe(false);
    expect(ehRecusaDeSobreposicao(undefined)).toBe(false);
  });
});

describe("gravaOuRecusaPorSobreposicao", () => {
  it("devolve o valor quando a gravação passa", async () => {
    await expect(gravaOuRecusaPorSobreposicao(async () => 42)).resolves.toEqual({ ok: true, valor: 42 });
  });

  it("devolve ok:false quando o banco recusou por sobreposição", async () => {
    const recusa = Object.assign(new Error("x"), { code: "23P01" });
    await expect(
      gravaOuRecusaPorSobreposicao(async () => {
        throw recusa;
      }),
    ).resolves.toEqual({ ok: false });
  });

  it("RELANÇA qualquer outro erro", async () => {
    const outro = Object.assign(new Error("boom"), { code: "40001" });
    await expect(
      gravaOuRecusaPorSobreposicao(async () => {
        throw outro;
      }),
    ).rejects.toBe(outro);
  });
});
