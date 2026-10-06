/**
 * "DIGITANDO…" ENQUANTO O AGENTE PENSA — e não só na pausa humana.
 *
 * ─── O defeito ──────────────────────────────────────────────────────────────
 *
 * `esperarComoHumano` (atraso-humano.ts) só acende o indicador quando AINDA falta
 * espera: `ms = max(0, alvo − processamentoMs)`, e com `ms === 0` ela devolve sem
 * sinalizar ("o cliente já esperou o alvo"). Um turno leva 8–30s de modelo, o alvo
 * de uma resposta curta é 1,2–7,5s, então `ms` dá 0 em quase toda resposta: o
 * cliente via silêncio e, de repente, a mensagem. O "digitando…" existia no código
 * e quase nunca aparecia — dono do produto, 2026-10-02.
 *
 * ─── O que isto faz ─────────────────────────────────────────────────────────
 *
 * Acende na hora e RENOVA enquanto o turno processa. A renovação existe porque o
 * sinal de "digitando" do WhatsApp expira sozinho em ~25s e some quando a
 * mensagem chega — um único disparo cobriria só o começo de um turno longo.
 *
 * ─── Por que cada limite ────────────────────────────────────────────────────
 *
 *  • INTERVALO (10s, piso 8s): renova antes dos ~25s de expiração e nunca vira
 *    laço apertado contra o canal. O `POST /presence` não é mensagem — não passa
 *    pelo pacing —, mas cada chamada custa uma ida ao banco e uma ao transporte.
 *  • TETO (90s): se quem chama esquecer o `parar()` (ou o processo travar no
 *    meio), o laço morre sozinho. Um indicador que pisca para sempre numa conversa
 *    que ninguém vai responder é pior que não ter indicador.
 *  • SEM SOBREPOSIÇÃO: chamada ainda pendente pula a renovação — um canal lento não
 *    acumula requisições.
 *
 * ─── Falha macia ────────────────────────────────────────────────────────────
 *
 * Presença é decoração; a mensagem é o produto (mesma regra de
 * `esperarComoHumano`). Toda falha — rejeição, exceção síncrona, rejeição que
 * chega depois do `parar()` — vira UMA linha de aviso com o NOME do erro e nada
 * mais: `lib/logger.ts` proíbe conteúdo de conversa no log, e a resposta do canal
 * pode carregá-lo. Nada escapa como promise rejeitada solta.
 *
 * Quem decide SE deve sinalizar (turno ao vivo, contato não bloqueado, canal que
 * implementa presença) é o chamador — este módulo só sabe repetir e parar.
 */
import type { Logger } from '../obs/logger';

/** Renova antes dos ~25s em que o WhatsApp apaga o "digitando" sozinho. */
export const DIGITANDO_INTERVALO_PADRAO_MS = 10_000;

/** Piso do intervalo — abaixo disso viraria laço apertado contra o canal. */
export const DIGITANDO_INTERVALO_MINIMO_MS = 8_000;

/** Duração máxima do laço, com ou sem `parar()`. */
export const DIGITANDO_TETO_PADRAO_MS = 90_000;

export interface DigitandoDoTurno {
  /** Cancela a renovação. Idempotente — pode ser chamado em todo caminho de saída. */
  parar(): void;
}

export interface IniciarDigitandoArgs {
  /** Acende o "digitando…" no aparelho do cliente (uma chamada = um sinal). */
  sinalizar: () => Promise<void>;
  log: Logger;
  /** Default 10s; nunca abaixo de 8s. */
  intervaloMs?: number;
  /** Default 90s. */
  tetoMs?: number;
}

/**
 * Sinaliza agora e renova a cada `intervaloMs` até `parar()` ou o teto.
 * Nunca lança e nunca deixa promise rejeitada solta.
 */
export function iniciarDigitando(args: IniciarDigitandoArgs): DigitandoDoTurno {
  const intervaloMs = Math.max(
    DIGITANDO_INTERVALO_MINIMO_MS,
    args.intervaloMs ?? DIGITANDO_INTERVALO_PADRAO_MS,
  );
  const tetoMs = args.tetoMs ?? DIGITANDO_TETO_PADRAO_MS;

  // O teto é contado em BATIDAS do relógio (k × intervalo), e não em chamadas:
  // com o canal travado a chamada pendente é pulada, e contar chamadas deixaria
  // o laço vivo para sempre justamente quando o canal está doente.
  let batidas = 0;
  let emVoo = false;
  let parado = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  const parar = (): void => {
    parado = true;
    if (timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };

  const sinalizarMacio = (): void => {
    if (parado || emVoo) return;
    emVoo = true;
    let pendente: Promise<void>;
    try {
      pendente = Promise.resolve(args.sinalizar());
    } catch (err) {
      pendente = Promise.reject(err);
    }
    pendente
      .catch((err: unknown) => {
        args.log.warn('não consegui sinalizar "digitando" durante o turno (segue o turno)', {
          error: err instanceof Error ? err.name : 'unknown',
        });
      })
      .finally(() => {
        emVoo = false;
      });
  };

  sinalizarMacio();

  timer = setInterval(() => {
    if (parado) return;
    batidas += 1;
    // A batida que cai no teto (ou depois dele) já é o fim: 0, 10, …, 80s com o
    // padrão — a de 90s não sinaliza.
    if (batidas * intervaloMs >= tetoMs) {
      parar();
      return;
    }
    sinalizarMacio();
  }, intervaloMs);
  // O worker é um processo longo, mas o laço nunca pode ser o que o segura vivo.
  if (typeof timer === 'object' && typeof timer.unref === 'function') timer.unref();

  return { parar };
}
