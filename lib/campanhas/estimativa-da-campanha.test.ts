import { describe, expect, it } from "vitest";

import { entradaDaCampanha, type CampanhaParaEstimar } from "./estimativa-da-campanha";

const FUSO = "America/Sao_Paulo";
// 17/12/2026 10:00 em São Paulo (UTC-3).
const AGORA = new Date("2026-12-17T13:00:00Z");

function campanha(parcial: Partial<CampanhaParaEstimar> = {}): CampanhaParaEstimar {
  return {
    velocidade: "gradual",
    ritmo_por_minuto: null,
    intervalo_segundos: 60,
    intervalo_max_segundos: null,
    janela_inicio_hora: null,
    janela_fim_hora: null,
    teto_diario: null,
    teto_horario: null,
    ...parcial,
  };
}

const base = { restantes: 100, enviadasHoje: 0, enviadosUltimos10Min: 0, agora: AGORA, fuso: FUSO, limiteMeta: null };

describe("entradaDaCampanha", () => {
  it("rápida usa o ritmo da campanha", () => {
    const e = entradaDaCampanha({ ...base, campanha: campanha({ velocidade: "rapida", ritmo_por_minuto: 20 }) });
    expect(e.porMinuto).toBe(20);
  });

  it("rápida sem ritmo gravado usa o padrão do despacho (360/min)", () => {
    const e = entradaDaCampanha({ ...base, campanha: campanha({ velocidade: "rapida", ritmo_por_minuto: null }) });
    expect(e.porMinuto).toBe(360);
  });

  it("gradual com faixa aleatória usa a média do intervalo", () => {
    const e = entradaDaCampanha({
      ...base,
      campanha: campanha({ intervalo_segundos: 120, intervalo_max_segundos: 300 }),
    });
    expect(e.porMinuto).toBeCloseTo(60 / 210);
  });

  it("com 20 ou mais envios nos últimos 10 min, vale o ritmo medido", () => {
    const e = entradaDaCampanha({ ...base, enviadosUltimos10Min: 30, campanha: campanha() });
    expect(e.porMinuto).toBe(3);
  });

  it("enviadas hoje segue para o teto diário", () => {
    expect(entradaDaCampanha({ ...base, enviadasHoje: 7, campanha: campanha() }).enviadasHoje).toBe(7);
  });

  it("janela e tetos vêm da campanha; janela pela metade não vale", () => {
    const e = entradaDaCampanha({
      ...base,
      campanha: campanha({ janela_inicio_hora: 9, janela_fim_hora: 18, teto_diario: 200, teto_horario: 50 }),
    });
    expect(e.janela).toEqual({ inicioHora: 9, fimHora: 18 });
    expect(e.tetoDiario).toBe(200);
    expect(e.tetoHorario).toBe(50);
    expect(entradaDaCampanha({ ...base, campanha: campanha({ janela_inicio_hora: 9 }) }).janela).toBeNull();
  });

  it("limite da Meta entra quando há", () => {
    const e = entradaDaCampanha({ ...base, campanha: campanha(), limiteMeta: { limite: 250, usados: 40 } });
    expect(e.limiteMeta24h).toBe(250);
    expect(e.usadosMeta24h).toBe(40);
    const sem = entradaDaCampanha({ ...base, campanha: campanha() });
    expect(sem.limiteMeta24h).toBeNull();
    expect(sem.usadosMeta24h).toBe(0);
  });

  it("broadcast não tem ritmo para estimar", () => {
    const e = entradaDaCampanha({ ...base, campanha: campanha({ velocidade: "transmissao" }) });
    expect(e.porMinuto).toBe(0);
  });
});
