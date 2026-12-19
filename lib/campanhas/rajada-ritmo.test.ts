/**
 * F3.1 — o RITMO da campanha: janela deslizante, e não lotes fechados.
 *
 * Relógio de mentira do Vitest (`vi.useFakeTimers`): `esperar` e a duração de
 * cada envio são `setTimeout` de verdade sobre o relógio falso, então envios
 * em voo ao mesmo tempo são simulados como concorrentes — o que o relógio
 * somado em série de `rajada.test.ts` não mede.
 */
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RAJADA, criarPorta, criarSemaforo, ritmoAoCriar, rodarEmRajada, type DesfechoDeUm } from "./rajada";

const dormir = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});
afterEach(() => {
  vi.useRealTimers();
});

function cenario(opts: {
  pendentes: number;
  duracaoMs: number;
  emAndamentoAte?: number;
  emVoo?: { agora: number; maximo: number };
  prefixo?: string;
}) {
  const fila = Array.from({ length: opts.pendentes }, (_, i) => `${opts.prefixo ?? ""}${i}`);
  const inicios: number[] = [];
  const enviados: string[] = [];
  const emVoo = opts.emVoo ?? { agora: 0, maximo: 0 };
  let perguntas = 0;
  let concluiu = 0;
  return {
    inicios,
    enviados,
    emVoo,
    get concluiu() {
      return concluiu;
    },
    dep: {
      // Como o banco: a reserva tira da fila de `pending` quando o envio COMEÇA.
      buscarLote: async (n: number) => fila.slice(0, n),
      enviarUm: async (id: string): Promise<DesfechoDeUm> => {
        const i = fila.indexOf(id);
        if (i < 0) return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "ja_reservado" };
        fila.splice(i, 1);
        inicios.push(Date.now());
        emVoo.agora += 1;
        emVoo.maximo = Math.max(emVoo.maximo, emVoo.agora);
        await dormir(opts.duracaoMs);
        emVoo.agora -= 1;
        enviados.push(id);
        return { enviadas: 1, pulados: 0, concluidas: 0, detalhe: "enviado:sent:principal" };
      },
      aindaEmAndamento: async () => ++perguntas <= (opts.emAndamentoAte ?? Infinity),
      concluirSeAcabou: async () => {
        concluiu += 1;
        return { enviadas: 0, pulados: 0, concluidas: 1, detalhe: "concluida" };
      },
      agora: () => Date.now(),
      esperar: dormir,
    },
  };
}

/** O maior número de inícios em qualquer janela móvel de 60 s. */
function maiorJanelaDe60s(inicios: number[]): number {
  let maior = 0;
  for (let i = 0; i < inicios.length; i++) {
    let n = 0;
    for (let j = i; j < inicios.length && inicios[j]! - inicios[i]! < 60_000; j++) n++;
    maior = Math.max(maior, n);
  }
  return maior;
}

async function rodar<T>(p: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return p;
}

const config = (ritmoPorMinuto: number, extra: Partial<Parameters<typeof rodarEmRajada>[1]> = {}) => ({
  intervaloEntreIniciosMs: 60_000 / ritmoPorMinuto,
  tamanhoDoLote: 24,
  prazoAte: 53_000,
  emVoo: criarSemaforo(24),
  ...extra,
});

describe("rodarEmRajada — janela deslizante (F3.1)", () => {
  it("⭐ a 600/min, com envio lento, começa um envio a cada 100 ms sem esperar o lote", async () => {
    const c = cenario({ pendentes: 2_000, duracaoMs: 2_000 });
    const r = await rodar(rodarEmRajada(c.dep, config(600)));
    // 53 s a 10 por segundo: perto de 530 inícios. Em lotes fechados de 24 com
    // envio de 2 s, sairiam ~24 a cada 2,4 s — menos da metade.
    expect(r.enviadas).toBeGreaterThanOrEqual(520);
    for (let i = 1; i < c.inicios.length; i++) {
      expect(c.inicios[i]! - c.inicios[i - 1]!).toBeGreaterThanOrEqual(100);
      expect(c.inicios[i]! - c.inicios[i - 1]!).toBeLessThanOrEqual(150);
    }
    expect(new Set(c.enviados).size).toBe(c.enviados.length); // ninguém duas vezes
    expect(r.detalhe).toMatch(/:prazo$/);
  });

  it("⭐ a 20/min, nenhuma janela móvel de 60 s passa de 20", async () => {
    const c = cenario({ pendentes: 500, duracaoMs: 300 });
    await rodar(rodarEmRajada(c.dep, config(20, { prazoAte: 600_000 })));
    expect(c.inicios.length).toBeGreaterThan(100);
    expect(maiorJanelaDe60s(c.inicios)).toBeLessThanOrEqual(20);
  });

  it("⭐ entre rodadas, o primeiro início espera o último da campanha + 60/ritmo", async () => {
    const c = cenario({ pendentes: 10, duracaoMs: 100 });
    // A rodada anterior começou um envio 1 s atrás; a 20/min o próximo só daqui a 2 s.
    vi.setSystemTime(10_000);
    await rodar(
      rodarEmRajada(
        { ...c.dep, ultimoInicioAnterior: async () => 9_000 },
        config(20, { prazoAte: 120_000 }),
      ),
    );
    expect(c.inicios[0]).toBeGreaterThanOrEqual(12_000);
  });

  it("⭐ o semáforo é um só: duas rajadas juntas nunca passam de 24 envios em voo", async () => {
    const emVoo = { agora: 0, maximo: 0 };
    const semaforo = criarSemaforo(24);
    const a = cenario({ pendentes: 1_000, duracaoMs: 10_000, emVoo, prefixo: "a" });
    const b = cenario({ pendentes: 1_000, duracaoMs: 10_000, emVoo, prefixo: "b" });
    const [ra, rb] = await rodar(
      Promise.all([
        rodarEmRajada(a.dep, config(600, { emVoo: semaforo })),
        rodarEmRajada(b.dep, config(600, { emVoo: semaforo })),
      ]),
    );
    expect(emVoo.maximo).toBe(24);
    // As duas andaram: nenhuma ficou com o semáforo inteiro.
    expect(ra.enviadas).toBeGreaterThan(20);
    expect(rb.enviadas).toBeGreaterThan(20);
  });

  it("⭐ semáforo lotado por outra campanha não faz a lenta passar do ritmo dela", async () => {
    const semaforo = criarSemaforo(24);
    // A rápida enche as 24 vagas com envios de duração variada (Graph lenta).
    const rapida = cenario({ pendentes: 5_000, duracaoMs: 0, prefixo: "r" });
    let n = 0;
    const enviarRapido = rapida.dep.enviarUm;
    rapida.dep.enviarUm = async (id: string) => {
      n += 1;
      await dormir(1_000 + ((n * 7_919) % 9_000));
      return enviarRapido(id);
    };
    const lenta = cenario({ pendentes: 500, duracaoMs: 200, prefixo: "l" });
    await rodar(
      Promise.all([
        rodarEmRajada(rapida.dep, config(600, { emVoo: semaforo, prazoAte: 300_000 })),
        rodarEmRajada(lenta.dep, config(20, { emVoo: semaforo, prazoAte: 300_000 })),
      ]),
    );
    expect(lenta.inicios.length).toBeGreaterThan(40);
    expect(maiorJanelaDe60s(lenta.inicios)).toBeLessThanOrEqual(20);
  });

  it("⭐ porta compartilhada (teto do parceiro): duas rajadas somadas respeitam o espaçamento dela", async () => {
    const porta = criarPorta(167);
    const a = cenario({ pendentes: 1_000, duracaoMs: 50, prefixo: "a" });
    const b = cenario({ pendentes: 1_000, duracaoMs: 50, prefixo: "b" });
    await rodar(
      Promise.all([
        rodarEmRajada(a.dep, config(600, { portas: [porta] })),
        rodarEmRajada(b.dep, config(600, { portas: [porta] })),
      ]),
    );
    const todos = [...a.inicios, ...b.inicios].sort((x, y) => x - y);
    for (let i = 1; i < todos.length; i++) expect(todos[i]! - todos[i - 1]!).toBeGreaterThanOrEqual(167);
    expect(maiorJanelaDe60s(todos)).toBeLessThanOrEqual(360);
  });

  it("⭐ pausar pela tela: sai no máximo um envio depois que a pausa é vista", async () => {
    const c = cenario({ pendentes: 100, duracaoMs: 300, emAndamentoAte: 3 });
    const r = await rodar(rodarEmRajada(c.dep, config(20, { prazoAte: 600_000 })));
    expect(c.inicios.length).toBeLessThanOrEqual(3);
    expect(r.detalhe).toMatch(/fora_de_andamento$/);
  });

  it("acabou a fila: espera os em voo e só então conclui, uma vez", async () => {
    const c = cenario({ pendentes: 30, duracaoMs: 5_000 });
    const r = await rodar(rodarEmRajada(c.dep, config(600)));
    expect(r.enviadas).toBe(30);
    expect(c.concluiu).toBe(1);
    expect(r.detalhe).toMatch(/:sem_pendentes$/);
  });

  it("o prazo é absoluto: começou atrasada, para no mesmo instante", async () => {
    vi.setSystemTime(50_000);
    const c = cenario({ pendentes: 1_000, duracaoMs: 0 });
    const r = await rodar(rodarEmRajada(c.dep, config(600)));
    // De 50 s a 53 s, a 10 por segundo: ~30, nunca 530.
    expect(r.enviadas).toBeLessThanOrEqual(31);
  });
});

describe("o ritmo com que a campanha nasce (F3.1)", () => {
  it("rápida sem pedido nasce com 20 por minuto", () => {
    expect(ritmoAoCriar("rapida", undefined)).toBe(20);
    expect(ritmoAoCriar("rapida", null)).toBe(20);
  });
  it("o pedido vence o padrão", () => {
    expect(ritmoAoCriar("rapida", 540)).toBe(540);
  });
  it("gradual e broadcast não ganham ritmo de rajada", () => {
    expect(ritmoAoCriar("gradual", undefined)).toBeNull();
    expect(ritmoAoCriar("transmissao", undefined)).toBeNull();
  });
});

describe("o agendador espera a rodada da rajada (F3.1)", () => {
  it("o -m do campaign-worker passa do prazo da rodada, com folga, e fica abaixo do minuto", () => {
    const entrypoint = readFileSync("docker/scheduler/entrypoint.sh", "utf8");
    const job = entrypoint.match(/^[^#\n]*\|(\d+)\|api\/v1\/cron\/campaign-worker$/m);
    expect(job).not.toBeNull();
    const ms = Number(job![1]) * 1000;
    // Folga para devolver a trava e gravar o último desfecho depois do prazo.
    expect(ms).toBeGreaterThanOrEqual(RAJADA.prazoDaRodadaMs + 5_000);
    expect(ms).toBeLessThan(60_000);
  });
});

describe("envio que não responde (F3.1)", () => {
  it("⭐ devolve a vaga em 15 s, sem desfecho, e a rajada termina em vez de ficar presa", async () => {
    const c = cenario({ pendentes: 3, duracaoMs: 200 });
    let travados = 0;
    const enviarDeVerdade = c.dep.enviarUm;
    const dep = {
      ...c.dep,
      // Reservado, o preso sai de `pending` como no banco: a busca não o devolve.
      buscarLote: async (n: number) =>
        (await c.dep.buscarLote(n + 1)).filter((id) => id !== "0" || travados === 0).slice(0, n),
      // O primeiro envio fica preso para sempre (a Graph não responde).
      enviarUm: (id: string) =>
        id === "0" ? (travados++, new Promise<DesfechoDeUm>(() => {})) : enviarDeVerdade(id),
    };
    const semaforo = criarSemaforo(2);
    const r = await rodar(rodarEmRajada(dep, config(600, { emVoo: semaforo })));

    expect(travados).toBe(1);
    expect(c.enviados.sort()).toEqual(["1", "2"]);
    expect(r.detalhe).toContain("sem_desfecho×1");
    expect(r.detalhe).toMatch(/:sem_desfecho$/);
    expect(r.enviadas).toBe(2);
    // A vaga voltou: um semáforo de 2 aceita 2 de novo na hora.
    await semaforo.tomar();
    await semaforo.tomar();
  });
});

describe("Meta fora do ar (F3.1)", () => {
  it("⭐ o primeiro envio sem resposta para a rajada: nada novo começa depois dele", async () => {
    const c = cenario({ pendentes: 50, duracaoMs: 200 });
    const presos: number[] = [];
    const dep = {
      ...c.dep,
      buscarLote: async (n: number) => (await c.dep.buscarLote(n + 50)).filter((id) => !presos.includes(Number(id))).slice(0, n),
      // Toda chamada fica presa: a Graph caiu.
      enviarUm: (id: string) => {
        presos.push(Number(id));
        c.inicios.push(Date.now());
        return new Promise<DesfechoDeUm>(() => {});
      },
    };
    const r = await rodar(rodarEmRajada(dep, config(600, { emVoo: criarSemaforo(24) })));

    // Só o que começou antes do primeiro prazo de 15 s: nenhum início depois dele.
    expect(c.inicios.every((t) => t < RAJADA.prazoDeUmEnvioMs)).toBe(true);
    // Nada saiu: o desfecho volta cru, e cru ele ocupa o número (a mensagem pode ter saído).
    expect(r.detalhe).toBe("sem_desfecho");
    expect(r.enviadas).toBe(0);
  });
});

describe("rodarEmRajada — falhas seguidas", () => {
  const falha: DesfechoDeUm = { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "enviado:failed:principal" };

  it("⭐ para na 5ª falha seguida e diz por quê", async () => {
    const c = cenario({ pendentes: 100, duracaoMs: 10 });
    let n = 0;
    const r = await rodar(rodarEmRajada({ ...c.dep, enviarUm: async (id) => (n++, await c.dep.enviarUm(id), falha) }, config(60)));
    expect(n).toBe(5);
    expect(r.falhasSeguidas).toBe(true);
  });

  it("controle: um envio bom no meio zera a conta", async () => {
    const c = cenario({ pendentes: 20, duracaoMs: 10 });
    let n = 0;
    const r = await rodar(
      rodarEmRajada(
        {
          ...c.dep,
          enviarUm: async (id) => {
            const bom = await c.dep.enviarUm(id);
            return ++n % 4 === 0 ? bom : falha;
          },
        },
        config(60),
      ),
    );
    expect(n).toBe(20);
    expect(r.falhasSeguidas).toBe(false);
  });

  it("⭐ plataforma muda: os em voo sem desfecho também contam", async () => {
    const c = cenario({ pendentes: 100, duracaoMs: 10 });
    const r = await rodar(rodarEmRajada({ ...c.dep, enviarUm: () => new Promise<DesfechoDeUm>(() => {}) }, config(60)));
    expect(r.detalhe).toContain("sem_desfecho");
    expect(r.falhasSeguidas).toBe(true);
  });
});
