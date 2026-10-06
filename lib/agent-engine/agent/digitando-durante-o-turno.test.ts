// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Logger } from '../obs/logger';
import {
  DIGITANDO_INTERVALO_MINIMO_MS,
  DIGITANDO_INTERVALO_PADRAO_MS,
  DIGITANDO_TETO_PADRAO_MS,
  iniciarDigitando,
} from './digitando-durante-o-turno';

function logDeTeste(): Logger & { linhas: Array<{ nivel: string; msg: string; campos?: unknown }> } {
  const linhas: Array<{ nivel: string; msg: string; campos?: unknown }> = [];
  return {
    linhas,
    info: (msg, campos) => linhas.push({ nivel: 'info', msg, campos }),
    warn: (msg, campos) => linhas.push({ nivel: 'warn', msg, campos }),
    error: (msg, campos) => linhas.push({ nivel: 'error', msg, campos }),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('iniciarDigitando — "digitando…" durante o processamento do turno', () => {
  it('acende NA HORA, sem esperar o primeiro intervalo', () => {
    const sinalizar = vi.fn(async () => undefined);
    const d = iniciarDigitando({ sinalizar, log: logDeTeste() });
    // Síncrono: o cliente vê o indicador no instante em que o turno começa a
    // pensar — esperar 10s para a primeira chamada reproduziria o defeito.
    expect(sinalizar).toHaveBeenCalledTimes(1);
    d.parar();
  });

  it('renova a cada intervalo, porque o sinal do WhatsApp expira sozinho', async () => {
    const sinalizar = vi.fn(async () => undefined);
    const d = iniciarDigitando({ sinalizar, log: logDeTeste() });

    await vi.advanceTimersByTimeAsync(DIGITANDO_INTERVALO_PADRAO_MS - 1);
    expect(sinalizar).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sinalizar).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(DIGITANDO_INTERVALO_PADRAO_MS);
    expect(sinalizar).toHaveBeenCalledTimes(3);
    d.parar();
  });

  it('o padrão renova ANTES de os ~25s do WhatsApp expirarem', () => {
    expect(DIGITANDO_INTERVALO_PADRAO_MS).toBeLessThan(25_000);
    expect(DIGITANDO_INTERVALO_PADRAO_MS).toBeGreaterThanOrEqual(DIGITANDO_INTERVALO_MINIMO_MS);
  });

  it('parar() cancela o laço: nenhuma chamada depois dele', async () => {
    const sinalizar = vi.fn(async () => undefined);
    const d = iniciarDigitando({ sinalizar, log: logDeTeste() });
    await vi.advanceTimersByTimeAsync(DIGITANDO_INTERVALO_PADRAO_MS);
    expect(sinalizar).toHaveBeenCalledTimes(2);

    d.parar();
    await vi.advanceTimersByTimeAsync(10 * DIGITANDO_INTERVALO_PADRAO_MS);

    // Renovar depois de a mensagem sair faria o "digitando…" reaparecer
    // DEPOIS da resposta — pior que não ter o indicador.
    expect(sinalizar).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('parar() é idempotente', async () => {
    const sinalizar = vi.fn(async () => undefined);
    const d = iniciarDigitando({ sinalizar, log: logDeTeste() });
    d.parar();
    expect(() => {
      d.parar();
      d.parar();
    }).not.toThrow();
    await vi.advanceTimersByTimeAsync(5 * DIGITANDO_INTERVALO_PADRAO_MS);
    expect(sinalizar).toHaveBeenCalledTimes(1);
  });

  it('o TETO encerra o laço sozinho: nunca fica piscando para sempre', async () => {
    const sinalizar = vi.fn(async () => undefined);
    iniciarDigitando({ sinalizar, log: logDeTeste() });

    await vi.advanceTimersByTimeAsync(60 * 60_000); // uma hora

    // 0, 10, …, 80s — a chamada que cairia em 90s já é o teto.
    expect(sinalizar).toHaveBeenCalledTimes(DIGITANDO_TETO_PADRAO_MS / DIGITANDO_INTERVALO_PADRAO_MS);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('teto e intervalo configuráveis', async () => {
    const sinalizar = vi.fn(async () => undefined);
    iniciarDigitando({ sinalizar, log: logDeTeste(), intervaloMs: 8_000, tetoMs: 24_000 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sinalizar).toHaveBeenCalledTimes(3); // 0, 8, 16
  });

  it('o intervalo tem PISO de 8s: não vira laço apertado contra o canal', async () => {
    const sinalizar = vi.fn(async () => undefined);
    const d = iniciarDigitando({ sinalizar, log: logDeTeste(), intervaloMs: 50 });

    await vi.advanceTimersByTimeAsync(DIGITANDO_INTERVALO_MINIMO_MS - 1);
    expect(sinalizar).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sinalizar).toHaveBeenCalledTimes(2);
    d.parar();
  });

  it('falha do canal é engolida e logada SEM conteúdo; o laço segue renovando', async () => {
    const sinalizar = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new TypeError('texto da conversa: oi, tudo bem?'))
      .mockResolvedValue(undefined);
    const log = logDeTeste();
    const d = iniciarDigitando({ sinalizar, log });

    await vi.advanceTimersByTimeAsync(DIGITANDO_INTERVALO_PADRAO_MS);

    expect(sinalizar).toHaveBeenCalledTimes(2);
    const avisos = log.linhas.filter((l) => l.nivel === 'warn');
    expect(avisos).toHaveLength(1);
    // `lib/logger.ts` proíbe conteúdo de conversa: só o NOME do erro sai.
    expect(JSON.stringify(avisos[0])).not.toContain('oi, tudo bem');
    expect(avisos[0]?.campos).toEqual({ error: 'TypeError' });
    d.parar();
  });

  it('exceção SÍNCRONA do sinalizar também é engolida', async () => {
    const sinalizar = vi.fn(() => {
      throw new Error('boom');
    });
    const log = logDeTeste();
    expect(() => iniciarDigitando({ sinalizar, log }).parar()).not.toThrow();
    await vi.advanceTimersByTimeAsync(0); // o aviso sai na microtask do catch
    expect(log.linhas.some((l) => l.nivel === 'warn')).toBe(true);
  });

  it('não sobrepõe chamadas: sinalizar ainda pendente pula a renovação', async () => {
    const sinalizar = vi.fn(() => new Promise<void>(() => undefined)); // nunca resolve
    const d = iniciarDigitando({ sinalizar, log: logDeTeste() });
    await vi.advanceTimersByTimeAsync(5 * DIGITANDO_INTERVALO_PADRAO_MS);
    expect(sinalizar).toHaveBeenCalledTimes(1);
    d.parar();
  });

  it('o teto vale mesmo com o canal TRAVADO (chamada pendente não deixa o laço vivo)', async () => {
    const sinalizar = vi.fn(() => new Promise<void>(() => undefined)); // nunca resolve
    iniciarDigitando({ sinalizar, log: logDeTeste() });
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(sinalizar).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejeição que chega DEPOIS de parar() não vira promise rejeitada solta', async () => {
    let rejeitar: (e: Error) => void = () => undefined;
    const sinalizar = vi.fn(
      () =>
        new Promise<void>((_, rej) => {
          rejeitar = rej;
        }),
    );
    const d = iniciarDigitando({ sinalizar, log: logDeTeste() });
    d.parar();
    rejeitar(new Error('canal_500'));
    // Se escapasse, o vitest reprovaria a suíte com "Unhandled Rejection".
    await vi.advanceTimersByTimeAsync(0);
  });
});
