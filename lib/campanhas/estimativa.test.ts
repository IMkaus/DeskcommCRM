import { describe, expect, it } from "vitest";
import { estimarTermino, ritmoPorMinutoEfetivo, type EntradaDaEstimativa } from "./estimativa";

const FUSO = "America/Sao_Paulo";
// 17/12/2026 10:00 em São Paulo (UTC-3).
const AGORA = new Date("2026-12-17T13:00:00Z");

function entrada(parcial: Partial<EntradaDaEstimativa>): EntradaDaEstimativa {
  return {
    restantes: 100,
    porMinuto: 20,
    agora: AGORA,
    fuso: FUSO,
    janela: null,
    tetoDiario: null,
    enviadasHoje: 0,
    tetoHorario: null,
    limiteMeta24h: null,
    usadosMeta24h: 0,
    ...parcial,
  };
}

describe("estimarTermino", () => {
  it("lista vazia não tem o que estimar", () => {
    expect(estimarTermino(entrada({ restantes: 0 }))).toEqual({ tipo: "nada" });
  });

  it("ritmo fixo: 100 a 20/min levam 5 minutos", () => {
    const e = estimarTermino(entrada({}));
    expect(e).toMatchObject({ tipo: "estimado", minutos: 5, esbarraNoLimiteMeta: false });
    if (e.tipo === "estimado") expect(e.terminaEm.toISOString()).toBe("2026-12-17T13:05:00.000Z");
  });

  it("sem ritmo conhecido não inventa prazo", () => {
    expect(estimarTermino(entrada({ porMinuto: 0 }))).toEqual({ tipo: "sem_previsao" });
  });

  it("fora da janela soma a espera até a próxima abertura", () => {
    // 10h local, janela 14h-18h: abre às 14h (17:00Z) e 100 a 20/min levam 5 min.
    const e = estimarTermino(entrada({ janela: { inicioHora: 14, fimHora: 18 } }));
    expect(e).toMatchObject({ tipo: "estimado", foraDaJanelaAgora: true });
    if (e.tipo === "estimado") expect(e.terminaEm.toISOString()).toBe("2026-12-17T17:05:00.000Z");
  });

  it("a janela fecha no meio e o resto sai no dia seguinte", () => {
    // 17:30 local, janela 8h-18h, 20/min: 30 min dão 600; os 400 restantes saem amanhã das 8h às 8h20.
    const e = estimarTermino(
      entrada({ restantes: 1000, agora: new Date("2026-12-17T20:30:00Z"), janela: { inicioHora: 8, fimHora: 18 } }),
    );
    if (e.tipo !== "estimado") throw new Error(e.tipo);
    expect(e.terminaEm.toISOString()).toBe("2026-12-18T11:20:00.000Z");
  });

  it("teto diário: o que passa do teto sai depois da meia-noite local", () => {
    // 22h local, teto 50 com 30 já enviados: 20 hoje, os outros 40 a partir de 00h (2 min).
    const e = estimarTermino(
      entrada({ restantes: 60, agora: new Date("2026-12-18T01:00:00Z"), tetoDiario: 50, enviadasHoje: 30 }),
    );
    if (e.tipo !== "estimado") throw new Error(e.tipo);
    expect(e.terminaEm.toISOString()).toBe("2026-12-18T03:02:00.000Z");
  });

  it("teto por hora limita o ritmo dentro da hora", () => {
    // 20/min, mas teto de 40 por hora: 40 às 10h (2 min), 40 às 11h (2 min).
    const e = estimarTermino(entrada({ restantes: 80, tetoHorario: 40 }));
    if (e.tipo !== "estimado") throw new Error(e.tipo);
    expect(e.terminaEm.toISOString()).toBe("2026-12-17T14:02:00.000Z");
  });

  it("limite da Meta já alcançado: aguardando o limite", () => {
    expect(estimarTermino(entrada({ limiteMeta24h: 250, usadosMeta24h: 250 }))).toEqual({
      tipo: "aguardando_limite",
    });
  });

  it("limite da Meta no meio do caminho: avisa e empurra o resto para 24 h depois", () => {
    // Limite 250, 200 usados: 50 saem agora; os outros 50 depois que a janela de 24 h libera.
    const e = estimarTermino(entrada({ limiteMeta24h: 250, usadosMeta24h: 200 }));
    if (e.tipo !== "estimado") throw new Error(e.tipo);
    expect(e.esbarraNoLimiteMeta).toBe(true);
    expect(e.terminaEm.getTime()).toBeGreaterThanOrEqual(AGORA.getTime() + 24 * 3600_000);
  });

  it("horizonte longo demais vira sem previsão, nunca laço infinito", () => {
    expect(estimarTermino(entrada({ restantes: 1_000_000, porMinuto: 1, tetoDiario: 1 }))).toEqual({
      tipo: "sem_previsao",
    });
  });
});

describe("ritmoPorMinutoEfetivo", () => {
  it("usa o medido quando houve ao menos 20 envios nos últimos 10 min", () => {
    expect(ritmoPorMinutoEfetivo({ configuradoPorMinuto: 20, enviadosUltimos10Min: 150 })).toBe(15);
  });

  it("com pouco medido, usa o configurado", () => {
    expect(ritmoPorMinutoEfetivo({ configuradoPorMinuto: 20, enviadosUltimos10Min: 5 })).toBe(20);
  });

  it("sem ritmo por minuto, deriva do intervalo; faixa aleatória usa a média", () => {
    expect(ritmoPorMinutoEfetivo({ intervaloSegundos: 120, intervaloMaxSegundos: 300 })).toBeCloseTo(60 / 210);
    expect(ritmoPorMinutoEfetivo({ intervaloSegundos: 30 })).toBe(2);
  });

  it("sem nada, zero", () => {
    expect(ritmoPorMinutoEfetivo({})).toBe(0);
  });
});
